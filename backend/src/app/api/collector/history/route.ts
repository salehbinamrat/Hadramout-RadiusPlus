import { ADEN_OFFSET_MS, getAdenMonthKey, parseAdenMonthRange } from '@/server/finance/aden-period';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { checkAuth } from '@/server/middleware/api-auth';
import { verifyCollector } from '@/server/auth/collector-auth';

type Receipt = { paidAt: Date | null; paymentMethod: string | null; amount: number };

function monthlyReceipts(invoices: Receipt[]) {
  const months = new Map<string, { total_count: number; total_amount: number; cash_amount: number; transfer_amount: number }>();
  for (const invoice of invoices) {
    if (!invoice.paidAt) continue;
    const month = getAdenMonthKey(invoice.paidAt);
    const totals = months.get(month) ?? { total_count: 0, total_amount: 0, cash_amount: 0, transfer_amount: 0 };
    totals.total_count++;
    totals.total_amount += invoice.amount;
    if (!invoice.paymentMethod || invoice.paymentMethod === 'cash') totals.cash_amount += invoice.amount;
    else totals.transfer_amount += invoice.amount;
    months.set(month, totals);
  }
  return Array.from(months, ([month, data]) => ({ month, ...data }))
    .sort((a, b) => b.month.localeCompare(a.month));
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const months = Number(searchParams.get('months') ?? '6');
  if (!Number.isSafeInteger(months) || months < 1 || months > 24) {
    return NextResponse.json({error:'حدّد فترة بين شهر و24 شهرًا.'}, {status:400});
  }
  const now = new Date();
  const period = parseAdenMonthRange(null, now);
  if (!period.valid) return NextResponse.json({error:period.error}, {status:400});
  // The start of an Aden month is 21:00 UTC on the preceding calendar day.
  const cutoff = new Date(Date.UTC(period.year, period.month - months, 1) - ADEN_OFFSET_MS);

  // Try collector auth first
  const collector = await verifyCollector(req);
  
  if (collector) {
    try {
      const invoices = await prisma.invoice.findMany({
        where: {
          status: 'PAID',
          paidById: collector.id,
          paidAt: { gte: cutoff, lte: now },
          OR: [{ paymentMethod: null }, { paymentMethod: { not: 'discount' } }],
        },
        select: {
          amount: true,
          paymentMethod: true,
          paidAt: true,
        },
      });

      return NextResponse.json({
        collector_id: collector.id,
        collector_name: collector.name,
        collector_username: collector.username,
        total_count: invoices.length,
        total_amount: invoices.reduce((s, i) => s + i.amount, 0),
        monthly: monthlyReceipts(invoices),
      });
    } catch (error) {
      console.error('Collector history error:', error);
      return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
  }

  // Fall back to admin/finance auth for viewing all collectors
  const authCheck = await checkAuth();
  if (!authCheck.authorized) return authCheck.response;

  const role = (authCheck.session.user as any).role;
  if (role !== 'SUPER_ADMIN' && role !== 'FINANCE') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  try {
    const collectors = await prisma.adminUser.findMany({
      where: { role: 'COLLECTOR', isActive: true },
      select: { id: true, name: true, username: true },
      orderBy: { name: 'asc' },
    });

    if (collectors.length === 0) return NextResponse.json([]);

    const invoices = await prisma.invoice.findMany({
      where: {
        status: 'PAID',
        paidById: { in: collectors.map(c => c.id) },
        paidAt: { gte: cutoff, lte: now },
        OR: [{ paymentMethod: null }, { paymentMethod: { not: 'discount' } }],
      },
      select: {
        paidById: true,
        amount: true,
        paymentMethod: true,
        paidAt: true,
      },
    });

    const byCollector = new Map<string, typeof invoices>();
    for (const invoice of invoices) {
      if (!invoice.paidById) continue;
      const rows = byCollector.get(invoice.paidById) ?? [];
      rows.push(invoice);
      byCollector.set(invoice.paidById, rows);
    }
    const result = collectors.map(c => ({
      collector_id: c.id,
      collector_name: c.name,
      collector_username: c.username,
      monthly: monthlyReceipts(byCollector.get(c.id) ?? []),
    }));

    return NextResponse.json(result);
  } catch (error) {
    console.error('Collector history error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
