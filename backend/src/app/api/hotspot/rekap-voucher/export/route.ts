import { readVoucherRecap } from '@/server/finance/voucher-recap';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';

import { workloadGuard } from '@/server/runtime/workload-guard';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { requirePermission } from '@/server/middleware/api-auth';
import { formatWIB } from '@/lib/timezone';
import ExcelJS from 'exceljs';

export async function GET(req: NextRequest) {
  const authCheck = await requirePermission('reports.export');
  if (!authCheck.authorized) return authCheck.response;
  const operatorScope = await resolveSessionOperatorScope(authCheck.session);
  const exportSlot = workloadGuard.acquire('report_export', operatorScope.userId || 'export');
  if (!exportSlot.acquired) {
    return NextResponse.json(
      { error: exportSlot.messageAr },
      { status: 429, headers: { 'Retry-After': String(exportSlot.retryAfterSeconds ?? 4) } },
    );
  }
  try {

    const { searchParams } = new URL(req.url);
    const report = await readVoucherRecap(prisma, operatorScope, searchParams);
    if ('error' in report) return NextResponse.json({error:report.error}, {status:report.status});
    const rekapData = report.rekap.map(r => ({
      ...r, agentName:r.agent?.name ?? 'الإدارة', agentPhone:r.agent?.phone ?? '-',
      agentId:r.agent?.id, profileName:r.profile.name, routerName:r.router?.name ?? '-',
    }));

    // ── Build workbook ──
    const workbook = new ExcelJS.Workbook();
    const ws = workbook.addWorksheet('ملخص الكروت', { views: [{ rightToLeft: true }] });
    ws.columns = [
      { header: 'م', key: 'no', width: 5 },
      { header: 'رمز الدفعة', key: 'batch', width: 16 },
      { header: 'التاريخ', key: 'date', width: 20 },
      { header: 'الوكيل/الشريك', key: 'agent', width: 22 },
      { header: 'الهاتف', key: 'phone', width: 15 },
      { header: 'الباقة', key: 'profile', width: 15 },
      { header: 'الراوتر', key: 'router', width: 15 },
      { header: 'العدد', key: 'qty', width: 8 },
      { header: 'المخزون', key: 'stock', width: 8 },
      { header: 'المباع', key: 'sold', width: 8 },
      { header: 'نشط', key: 'active', width: 8 },
      { header: 'منتهي الصلاحية', key: 'expired', width: 8 },
      { header: 'بيانات سعر ناقصة', key: 'missing', width: 18 },
      { header: 'سعر الكرت', key: 'price', width: 15 },
      { header: 'الإيرادات', key: 'revenue', width: 18 },
      { header: 'عمولة الوكيل', key: 'agentProfit', width: 18 },
    ];

    ws.getRow(1).font = { bold: true };
    ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF800020' } };
    ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };

    rekapData.forEach((item, index) => {
      const d = new Date(item.createdAt);
      const formattedDate = formatWIB(d, 'dd/MM/yyyy HH:mm');
      ws.addRow({
        no: index + 1,
        batch: item.batchCode,
        date: formattedDate,
        agent: item.agentName,
        phone: item.agentPhone,
        profile: item.profileName,
        router: item.routerName,
        qty: item.totalQty,
        stock: item.stock,
        sold: item.sold,
        active: item.active,
        expired: item.expired,
        missing: item.unestablishedCount,
        price: item.sellingPrice ?? (item.unestablishedCount ? 'غير مثبت' : 'متعدد'),
        revenue: item.totalRevenue,
        agentProfit: item.agentProfit,
      });
    });

    const totalRow = ws.addRow({
      no: '', batch: '', date: '', agent: 'الإجمالي', phone: '', profile: '', router: '',
      qty: rekapData.reduce((s, i) => s + i.totalQty, 0),
      stock: rekapData.reduce((s, i) => s + i.stock, 0),
      sold: rekapData.reduce((s, i) => s + i.sold, 0),
      active: rekapData.reduce((s, i) => s + i.active, 0),
      expired: rekapData.reduce((s, i) => s + i.expired, 0),
      missing: report.unestablishedCount, price: '',
      revenue: Number(rekapData.reduce((s, i) => s + i.totalRevenue, 0)),
      agentProfit: Number(rekapData.reduce((s, i) => s + i.agentProfit, 0)),
    });
    totalRow.font = { bold: true };

    // Sheet 2 — Per-agent summary
    const agentMap = new Map<string, { name: string; batches: number; sold: number; profit: number }>();
    rekapData.forEach(item => {
      if (!item.agentId) return;
      const prev = agentMap.get(item.agentId) ?? { name: item.agentName, batches: 0, sold: 0, profit: 0 };
      agentMap.set(item.agentId, { name: prev.name, batches: prev.batches + 1, sold: prev.sold + item.sold, profit: prev.profit + item.agentProfit });
    });

    if (agentMap.size > 0) {
      const ws2 = workbook.addWorksheet('ملخص الوكلاء', { views: [{ rightToLeft: true }] });
      ws2.columns = [
        { header: 'م', key: 'no', width: 5 },
        { header: 'اسم الوكيل', key: 'name', width: 25 },
        { header: 'عدد الدفعات', key: 'batches', width: 14 },
        { header: 'إجمالي المباع', key: 'sold', width: 14 },
        { header: 'عمولة الوكيل', key: 'profit', width: 20 },
      ];
      ws2.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
      ws2.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF800020' } };

      let i = 1;
      agentMap.forEach(a => {
        ws2.addRow({ no: i++, name: a.name, batches: a.batches, sold: a.sold, profit: Number(a.profit) });
      });

      const totalRow2 = ws2.addRow({
        no: '', name: 'الإجمالي',
        batches: Array.from(agentMap.values()).reduce((s, a) => s + a.batches, 0),
        sold: Array.from(agentMap.values()).reduce((s, a) => s + a.sold, 0),
        profit: Number(Array.from(agentMap.values()).reduce((s, a) => s + a.profit, 0)),
      });
      totalRow2.font = { bold: true };
    }

    const buffer = await workbook.xlsx.writeBuffer();
    const filename = `تقرير-الكروت-${new Date().toISOString().split('T')[0]}.xlsx`;
    return new NextResponse(buffer, {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${filename}"`,
      },
    });
  } catch (error) {
    console.error('تعذر تصدير تقرير الكروت:', error);
    return NextResponse.json({ error: 'تعذر تصدير ملخص الكروت' }, { status: 500 });
  } finally {
    exportSlot.release?.();
  }
}
