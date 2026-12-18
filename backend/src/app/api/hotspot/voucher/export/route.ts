import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { generateExcelBuffer, formatCurrencyExport, formatDateExport, generateVoucherCardsPDF } from '@/lib/utils/export';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { intersectRouterScope } from '@/server/auth/tenant-scope';
import { resolveVoucherPricing } from '@/server/finance/historical-pricing';
import { formatWIB } from '@/lib/timezone';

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
  const batchCode = searchParams.get('batchCode');
  const status = searchParams.get('status');
  const voucherIds = searchParams.get('ids'); // comma-separated IDs for selected vouchers

  try {
    const operatorScope = await resolveSessionOperatorScope(auth.session);
    const scopeCheck = intersectRouterScope(operatorScope, routerId, 'routerId');
    if (!scopeCheck.allowed) {
      return NextResponse.json({ error: 'ليس لديك صلاحية تصدير كروت هذه الشبكة' }, { status: 403 });
    }

    const where: any = { ...(scopeCheck.where as Record<string, unknown>) };
    
    if (voucherIds) {
      where.id = { in: voucherIds.split(',') };
    } else {
      if (profileId && profileId !== 'all') {
        where.profileId = profileId;
      }
      if (agentId && agentId !== 'all') {
        where.agentId = agentId;
      }
      if (batchCode && batchCode !== 'all') {
        where.batchCode = batchCode;
      }
      if (status && status !== 'all') {
        where.status = status;
      }
    }

    const vouchers = await prisma.hotspotVoucher.findMany({
      where,
      include: {
        profile: {
          select: { name: true, sellingPrice: true, validityValue: true, validityUnit: true }
        },
        router: {
          select: { id: true, name: true, shortname: true }
        },
        agent: {
          select: { id: true, name: true, phone: true }
        }
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 10001,
    });

    if (vouchers.length > 10000) return NextResponse.json({ error: 'حدّد نطاقًا أصغر. أقصى عدد للتصدير 10000 كرت.' }, { status: 413 });
    const stats = {
      unestablished: vouchers.filter(v => v.snapshotSellingPrice === null).length,
      total: vouchers.length,
      waiting: vouchers.filter(v => v.status === 'WAITING').length,
      active: vouchers.filter(v => v.status === 'ACTIVE').length,
      expired: vouchers.filter(v => v.status === 'EXPIRED').length,
      totalValue: vouchers.filter(v => v.status === 'WAITING').reduce((sum, v) => sum + (resolveVoucherPricing(v).sellingPrice ?? 0), 0)
    };

    if (format === 'pdf') {
      // Generate PDF data for client-side rendering
      const headers = ['م', 'الكرت', 'الباقة', 'السعر', 'الحالة', 'الراوتر', 'الوكيل', 'الدفعة'];
      const rows = vouchers.map((v, idx) => [
        idx + 1,
        v.code,
        v.profile.name,
        v.snapshotSellingPrice === null ? 'غير مثبت' : formatCurrencyExport(v.snapshotSellingPrice),
        v.status === 'WAITING' ? 'قيد الانتظار' : v.status === 'ACTIVE' ? 'نشط' : 'منتهي الصلاحية',
        v.router?.name || 'جميع الشبكات',
        v.agent?.name || '-',
        v.batchCode || '-'
      ]);

      const summary = [
        { label: 'سعر غير مثبت', value: String(stats.unestablished) },
        { label: 'إجمالي الكروت', value: stats.total.toString() },
        { label: 'قيد الانتظار', value: stats.waiting.toString() },
        { label: 'نشط', value: stats.active.toString() },
        { label: 'منتهي الصلاحية', value: stats.expired.toString() },
        { label: 'قيمة المخزون المثبتة', value: formatCurrencyExport(stats.totalValue) }
      ];

      return NextResponse.json({
        pdfData: {
          title: 'قائمة كروت حضرموت راديوس',
          headers,
          rows,
          summary,
          generatedAt: formatWIB(new Date())
        }
      });
    }

    // Voucher cards PDF for printing
    if (format === 'voucher-cards') {
      const company = await prisma.company.findFirst();
      
      const vouchersForPrint = vouchers
        .filter(v => v.status === 'WAITING') // Only print unused vouchers
        .map(v => ({
          code: v.code,
          password: ['username_only','username-only'].includes(v.voucherType) ? '' : v.voucherType === 'different' ? v.password ?? '' : v.code,
          profileName: v.profile.name,
          price: resolveVoucherPricing(v).sellingPrice,
          validity: `${v.profile.validityValue} ${v.profile.validityUnit.toLowerCase()}`,
          batchCode: v.batchCode || undefined
        }));

      if (vouchersForPrint.length === 0) {
        return NextResponse.json({ error: 'لا توجد كروت بانتظار الطباعة' }, { status: 400 });
      }

      const pdfBuffer = generateVoucherCardsPDF(vouchersForPrint, company?.name || 'Hadramout RADIUS');

      return new NextResponse(Buffer.from(pdfBuffer), {
        headers: {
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
      { key: 'status', header: 'الحالة', width: 12 },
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
      price: resolveVoucherPricing(v).sellingPrice,
      validity: `${v.profile.validityValue} ${v.profile.validityUnit.toLowerCase()}`,
      status: v.status === 'WAITING' ? 'قيد الانتظار' : v.status === 'ACTIVE' ? 'نشط' : 'منتهي الصلاحية',
      router: v.router?.name || 'جميع الشبكات',
      agent: v.agent?.name || '',
      batch: v.batchCode || '',
      firstLogin: v.firstLoginAt ? formatDateExport(v.firstLoginAt) : '',
      expiresAt: v.expiresAt ? formatDateExport(v.expiresAt) : '',
      createdAt: formatDateExport(v.createdAt)
    }));

    const excelBuffer = await generateExcelBuffer(data, columns, 'الكروت');

    const filename = `Vouchers-${new Date().toISOString().split('T')[0]}.xlsx`;
    
    return new NextResponse(Buffer.from(excelBuffer), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${filename}"`
      }
    });

  } catch (error) {
    console.error('Export error:', error);
    return NextResponse.json({ error: 'Export failed' }, { status: 500 });
  }
}
