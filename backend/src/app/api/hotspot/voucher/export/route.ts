import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { generateExcelBuffer, formatCurrencyExport, formatDateExport, generateVoucherCardsPDF } from '@/lib/utils/export';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { resolveVoucherFilters, voucherStatuses, voucherRows, voucherSummary } from '@/server/services/voucher-list-filters';
import { currentPrintStock } from '@/server/services/voucher-print-stock';
import { formatWIB } from '@/lib/timezone';

const exportLimit = 10_000;

export async function GET(req: NextRequest) {
  // Any signed-in admin could export before; now the same permission as the list.
  const auth = await requirePermission('vouchers.view');
  if (!auth.authorized) {
    return auth.response;
  }

  const { searchParams } = new URL(req.url);
  const format = searchParams.get('format') || 'excel';
  const profileId = searchParams.get('profileId');
  const routerId = searchParams.get('routerId');
  const agentId = searchParams.get('agentId');
  const createdOn = searchParams.get('createdOn') ?? undefined;
  const batchCode = searchParams.get('batchCode');
  const status = ['1', 'true'].includes(searchParams.get('disabled') || '') ? 'DISABLED' : searchParams.get('status');
  const search = searchParams.get('search')?.trim();
  const expectedTotal = searchParams.get('expectedTotal');
  const snapshot = searchParams.get('snapshot');
  if (searchParams.getAll('createdOn').length > 1 || !['excel', 'pdf', 'voucher-cards'].includes(format) ||
      (status && !['all', ...voucherStatuses, 'DISABLED', 'PAUSED'].includes(status)) ||
      (expectedTotal !== null && !/^\d+$/.test(expectedTotal))) {
    return NextResponse.json({ error: 'صيغة التصدير أو مرشّحات التقرير غير صالحة' }, { status: 400 });
  }
  const voucherIds = searchParams.get('ids'); // comma-separated IDs for selected vouchers

  try {
    const operatorScope = await resolveSessionOperatorScope(auth.session);
    const selection = resolveVoucherFilters({ operatorScope, routerId, profileId, agentId, batchCode, search, status, createdOn });
    if (!selection) {
      return NextResponse.json({ error: 'ليس لديك صلاحية تصدير كروت هذه الشبكة' }, { status: 403 });
    }
    const vouchers = await prisma.$transaction(async tx => {
      // Legacy clients can still request a one-shot export without a list revision.
      if (snapshot !== null) {
        const summary = await voucherSummary(tx, selection);
        if (summary.snapshot !== snapshot) return 'changed';
        if (!voucherIds && summary.total > exportLimit) return 'too-many';
      }
      return voucherRows(tx, selection, exportLimit + 1, 0, voucherIds ? voucherIds.split(',') : undefined);
    }, { isolationLevel: 'RepeatableRead', timeout: 30_000 });

    if (vouchers === 'too-many' || (Array.isArray(vouchers) && vouchers.length > exportLimit)) {
      return NextResponse.json({ error: 'حدّد نطاقًا أصغر. أقصى عدد للتصدير 10000 كرت.' }, { status: 413 });
    }
    if (vouchers === 'changed' || (expectedTotal !== null && Number(expectedTotal) !== vouchers.length)) {
      return NextResponse.json({ error: 'تغيّرت قائمة الكروت. أعد تحميلها ثم صدّر من جديد.' }, { status: 409 });
    }
    // voucherRows exposes snapshot_selling_price as profile.sellingPrice, never the current tariff.
    const stats = {
      sold: vouchers.filter(v => v.status === 'SOLD').length,
      matchedValue: vouchers.reduce((sum, v) => sum + (v.profile.sellingPrice ?? 0), 0),
      unestablished: vouchers.filter(v => v.profile.sellingPrice === null).length,
      total: vouchers.length,
      waiting: vouchers.filter(v => v.status === 'WAITING').length,
      active: vouchers.filter(v => v.status === 'ACTIVE').length,
      expired: vouchers.filter(v => v.status === 'EXPIRED').length,
      totalValue: vouchers.filter(v => v.status === 'WAITING').reduce((sum, v) => sum + (v.profile.sellingPrice ?? 0), 0)
    };

    const generatedAt = formatWIB(new Date(), 'yyyy-MM-dd HH:mm');
    const statuses: Record<string, string> = {
      WAITING: 'قيد الانتظار', ACTIVE: 'نشط', EXPIRED: 'منتهي الصلاحية', SOLD: 'مباع', DISABLED: 'معطّل', PAUSED: 'معلّق أو موقوف',
    };
    const statusLabel = (v: (typeof vouchers)[number]) => {
      const access = v.pausedAt ? (v.pauseFreeze ? 'معلّق · ' : 'موقوف · ') : selection.isDisabledFilter ? 'معطّل · ' : '';
      return access + (statuses[v.status] ?? v.status);
    };
    const selected = (id?: string | null, label?: string) =>
      id && id !== 'all' ? (label ? `${label} (${id})` : id) : 'الكل';
    const summary = [
      { label: 'وقت التصدير', value: generatedAt },
      { label: 'الراوتر', value: selected(routerId, vouchers[0]?.router?.name) },
      { label: 'الوكيل', value: selected(agentId, vouchers[0]?.agent?.name) },
      { label: 'الباقة', value: selected(profileId, vouchers[0]?.profile.name) },
      { label: 'الدفعة', value: selected(batchCode) },
      ...(createdOn ? [{ label: 'تاريخ الإنشاء بتوقيت عدن', value: createdOn }] : []),
      { label: 'الحالة', value: selected(status, statuses[status || '']) },
      { label: 'البحث', value: search || 'بدون بحث' },
      { label: 'إجمالي الكروت', value: stats.total },
      { label: 'قيد الانتظار', value: stats.waiting },
      { label: 'نشط', value: stats.active },
      { label: 'منتهي الصلاحية', value: stats.expired },
      { label: 'مباع', value: stats.sold },
      { label: 'قيمة النتائج المثبتة (ر.ي)', value: stats.matchedValue },
      { label: 'سعر غير مثبت', value: stats.unestablished },
      { label: 'قيمة الكروت المنتظرة المثبتة (ر.ي)', value: stats.totalValue },
    ];

    if (format === 'pdf') {
      // Generate PDF data for client-side rendering
      const headers = ['م', 'الكرت', 'الباقة', 'السعر', 'الحالة', 'الراوتر', 'الوكيل', 'الدفعة'];
      const rows = vouchers.map((v, idx) => [
        idx + 1,
        v.code,
        v.profile.name,
        v.profile.sellingPrice === null ? 'غير مثبت' : formatCurrencyExport(v.profile.sellingPrice),
        statusLabel(v),
        v.router?.name || 'جميع الشبكات',
        v.agent?.name || '-',
        v.batchCode || '-'
      ]);

      return NextResponse.json({
        pdfData: {
          title: 'قائمة كروت حضرموت راديوس',
          headers,
          rows,
          summary,
          generatedAt
        }
      }, { headers: { 'Cache-Control': 'private, no-store' } });
    }

    // Voucher cards PDF for printing
    if (format === 'voucher-cards') {
      const company = await prisma.company.findFirst();
      
      const codes = vouchers.filter(v => v.status === 'WAITING').map(v => v.code);
      const current = await currentPrintStock(operatorScope, routerId, codes);
      const vouchersForPrint = current.map(v => ({
        code: v.code,
        password: ['username_only','username-only'].includes(v.voucherType) ? '' : v.voucherType === 'different' ? v.password ?? '' : v.code,
        profileName: v.profile.name,
        price: v.snapshotSellingPrice,
        validity: `${v.profile.validityValue} ${v.profile.validityUnit.toLowerCase()}`,
        batchCode: v.batchCode || undefined
      }));

      if (vouchersForPrint.length === 0) {
        return NextResponse.json({ error: 'لا توجد كروت بانتظار الطباعة' }, { status: 400 });
      }

      const pdfBuffer = generateVoucherCardsPDF(vouchersForPrint, company?.name || 'Hadramout RADIUS');

      return new NextResponse(Buffer.from(pdfBuffer), {
        headers: {
          'Cache-Control': 'private, no-store',
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="Voucher-Cards-${new Date().toISOString().split('T')[0]}.pdf"`
        }
      });
    }

    // Excel export
    const columns = [
      { key: 'no', header: 'م', width: 6 },
      { key: 'code', header: 'الكرت', width: 15 },
      { key: 'password', header: 'كلمة المرور', width: 15 },
      { key: 'profile', header: 'الباقة', width: 20 },
      { key: 'price', header: 'السعر', width: 15 },
      { key: 'validity', header: 'مدة الصلاحية', width: 15 },
      { key: 'status', header: 'الحالة', width: 28 },
      { key: 'frozenSeconds', header: 'المتبقي المجمّد بالثواني', width: 24 },
      { key: 'router', header: 'الراوتر', width: 15 },
      { key: 'agent', header: 'الوكيل', width: 15 },
      { key: 'batch', header: 'الدفعة', width: 18 },
      { key: 'firstLogin', header: 'أول استخدام', width: 18 },
      { key: 'expiresAt', header: 'الانتهاء', width: 18 },
      { key: 'createdAt', header: 'الإصدار', width: 15 }
    ];

    const data = vouchers.map((v, idx) => ({
      no: idx + 1,
      code: v.code,
      password: ['username_only','username-only'].includes(v.voucherType) ? '' : v.voucherType === 'different' ? v.password ?? '' : v.code,
      profile: v.profile.name,
      price: v.profile.sellingPrice ?? 'غير مثبت',
      validity: `${v.profile.validityValue} ${v.profile.validityUnit.toLowerCase()}`,
      status: statusLabel(v),
      frozenSeconds: v.frozenMs === null ? '' : Math.floor(v.frozenMs / 1000),
      router: v.router?.name || 'جميع الشبكات',
      agent: v.agent?.name || '',
      batch: v.batchCode || '',
      firstLogin: v.firstLoginAt ? formatDateExport(v.firstLoginAt) : '',
      expiresAt: v.expiresAt ? formatDateExport(v.expiresAt) : '',
      createdAt: formatDateExport(v.createdAt)
    }));

    const excelBuffer = await generateExcelBuffer(data, columns, 'الكروت', summary);

    const filename = `Vouchers-${new Date().toISOString().split('T')[0]}.xlsx`;
    
    return new NextResponse(Buffer.from(excelBuffer), {
      headers: {
        'Cache-Control': 'private, no-store',
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${filename}"`
      }
    });

  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'VALIDATION') {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (error instanceof Error && 'code' in error && error.code === 'CONFLICT') {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    console.error('Export error:', error);
    return NextResponse.json({ error: 'Export failed' }, { status: 500 });
  }
}
