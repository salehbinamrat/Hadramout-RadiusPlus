import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { verifyCollector } from '@/server/auth/collector-auth';
import { dayStamp, readSettlementRange } from '@/server/collector-settlement-dates';

const noStore = { 'Cache-Control': 'private, no-store' };
import { startOfDayWIBtoUTC, endOfDayWIBtoUTC, refreshTimezoneFromDB, formatWIB } from '@/lib/timezone';

export async function GET(req: NextRequest) {
  const collector = await verifyCollector(req);
  if (!collector) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: noStore });
  }

  const { searchParams } = new URL(req.url);
  const period = readSettlementRange(searchParams);
  if (!period) {
    return NextResponse.json({ error: 'حدد تاريخ بداية ونهاية صالحين بالترتيب الصحيح' }, { status: 400, headers: noStore });
  }
  const { dateFrom, dateTo } = period;

  try {
    await refreshTimezoneFromDB();
    const startDate = startOfDayWIBtoUTC(dateFrom);
    const endDate = endOfDayWIBtoUTC(dateTo);

    const invoices = await prisma.invoice.findMany({
      where: {
        paidById: collector.id,
        status: 'PAID',
        paidAt: { gte: startDate, lte: endDate },
      },
      select: {
        id: true,
        amount: true,
        paymentMethod: true,
        paidAt: true, settlementConfirmedAt: true, settlementConfirmedById: true,
      },
      orderBy: { paidAt: 'desc' },
    });

    // Group by date
    const byDate: Record<string, { invoice_count: number; total_amount: number; cash_amount: number; transfer_amount: number }> = {};
    const batches = new Map<string, typeof invoices>();
    for (const inv of invoices) {
      const d = inv.paidAt ? formatWIB(inv.paidAt, 'yyyy-MM-dd') : 'unknown';
      if (!batches.has(d)) batches.set(d, []);
      batches.get(d)!.push(inv);
      if (!byDate[d]) byDate[d] = { invoice_count: 0, total_amount: 0, cash_amount: 0, transfer_amount: 0 };
      byDate[d].invoice_count++;
      byDate[d].total_amount += inv.amount;
      if (!inv.paymentMethod || inv.paymentMethod === 'cash') byDate[d].cash_amount += inv.amount;
      else if (inv.paymentMethod !== 'discount') byDate[d].transfer_amount += inv.amount;
    }

    const records = await prisma.collectorSettlementConfirmation.findMany({
      where: {
        collectorId: collector.id,
        date: { gte: dateFrom, lte: dateTo },
      },
      select: { date: true, confirmedBy: true, confirmedAt: true },
    });

    const legacy = new Map(records.map(r => [r.date, r]));
    const confirmations = [...batches].flatMap(([date, items]) => {
      const stamp = dayStamp(items, legacy.get(date));
      return stamp ? [{ date, ...stamp }] : [];
    });
    const confirmByDate: Record<string, { confirmed_by: string; confirmed_at: Date }> = {};
    // Batch fetch admin names to avoid N+1 queries
    const adminIds = [...new Set(confirmations.map(c => c.confirmedBy))];
    const admins = await prisma.adminUser.findMany({
      where: { id: { in: adminIds } },
      select: { id: true, name: true },
    });
    const adminMap = new Map(admins.map(a => [a.id, a.name]));
    for (const c of confirmations) {
      confirmByDate[c.date] = { confirmed_by: adminMap.get(c.confirmedBy) || 'Admin', confirmed_at: c.confirmedAt };
    }

    const rows = Object.entries(byDate)
      .map(([date, data]) => ({
        date,
        ...data,
        confirmed_by: confirmByDate[date]?.confirmed_by || null,
        confirmed_at: confirmByDate[date]?.confirmed_at || null,
      }))
      .sort((a, b) => b.date.localeCompare(a.date));

    return NextResponse.json({ rows }, { headers: noStore });
  } catch (error) {
    console.error('My settlements range error:', error);
    return NextResponse.json({ error: 'تعذر تحميل تسويات الفترة' }, { status: 500, headers: noStore });
  }
}
