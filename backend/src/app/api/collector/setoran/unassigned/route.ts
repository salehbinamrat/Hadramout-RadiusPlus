import { NextRequest, NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/server/db/client';
import { requirePermission } from '@/server/middleware/api-auth';
import { buildOperatorScope, buildPppoeScopeWhere } from '@/server/auth/tenant-scope';
import { notifyCollector } from '@/server/services/collector-notification.service';
import { activeSettlementAdmin } from '@/server/services/settlement.service';
import { settlementPeriod } from '@/server/collector-settlement-dates';
import { startOfDayWIBtoUTC, endOfDayWIBtoUTC, refreshTimezoneFromDB, todayWIBStr } from '@/lib/timezone';

const eligible: Prisma.invoiceWhereInput = {
  status: 'PAID', paidById: null, paidAt: { not: null }, userId: { not: null },
  settlementConfirmedAt: null, settlementConfirmedById: null,
  OR: [{ paymentMethod: null }, { paymentMethod: { in: ['cash', 'transfer'] } }],
  manualPayments: { none: {} },
  payments: { every: { status: 'completed', gatewayId: null, method: { in: ['cash', 'transfer', 'admin'] } } },
};

export async function GET(req: NextRequest) {
  const auth = await requirePermission('keuangan.view', 'global');
  if (!auth.authorized) return auth.response;
  try {
    await refreshTimezoneFromDB();
    const period = settlementPeriod(new URL(req.url).searchParams, todayWIBStr());
    if (!period) return NextResponse.json({ error: 'النطاق الزمني غير صالح' }, { status: 400 });
    const rows = await prisma.invoice.findMany({
      where: { ...eligible, paidAt: { gte: startOfDayWIBtoUTC(period.first), lte: endOfDayWIBtoUTC(period.last) } },
      select: { id: true, invoiceNumber: true, amount: true, paymentMethod: true, paidAt: true, customerName: true, customerUsername: true },
      orderBy: [{ paidAt: 'desc' }, { id: 'desc' }], take: 500,
    });
    return NextResponse.json({ count: rows.length, total_amount: rows.reduce((s, i) => s + i.amount, 0), invoices: rows },
      { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ error: 'تعذر تحميل التوريدات.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requirePermission('keuangan.edit', 'global');
  if (!auth.authorized) return auth.response;
  try {
    const { invoiceId, collectorId } = await req.json().catch(() => null) ?? {};
    if (![invoiceId, collectorId].every(id => typeof id === 'string' && id.trim() && id.length <= 191)) {
      return NextResponse.json({ error: 'حدد الفاتورة والمحصّل.' }, { status: 400 });
    }
    const claimed = await prisma.$transaction(async tx => {
      if (!await activeSettlementAdmin(tx, auth.userId)) return false;
      const collector = await tx.adminUser.findUnique({
        where: { id: collectorId },
        select: { id: true, isActive: true, role: true, areaId: true, collectorRouterIds: true },
      });
      if (!collector?.isActive || collector.id !== collectorId || collector.role !== 'COLLECTOR') return false;
      const scope = buildPppoeScopeWhere(buildOperatorScope(collector));
      if (!scope.allowed) return false;
      const where = { ...eligible, id: invoiceId, user: scope.where };
      const bill = await tx.invoice.findFirst({ where, select: { id: true, paymentMethod: true } });
      if (!bill || bill.id !== invoiceId) return false;
      const write = await tx.invoice.updateMany({
        where, data: { paidById: collector.id, paymentMethod: bill.paymentMethod ?? 'cash' },
      });
      return write.count === 1;
    }, { isolationLevel: 'Serializable' });
    if (!claimed) return NextResponse.json({ error: 'التوريد غير متاح أو خارج نطاق المحصّل.' }, { status: 409 });
    await notifyCollector(collectorId, {
      type: 'payment_assigned', title: 'تم تسجيل الدفعة على حسابك',
      message: 'سجّلت الإدارة توريداً في حسابك. راجع التسويات.', link: '/collector/settlements',
    }).catch(() => {});
    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ error: 'تعذر تسجيل التوريد.' }, { status: 500 });
  }
}
