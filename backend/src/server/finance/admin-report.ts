import type { Prisma, PrismaClient } from '@prisma/client';

// Keep the original mobile response size. The web preview asks for smaller pages.
const MAX_PAGE_SIZE = 5000;
type ReportPage = { limit: number; after: string | null };

export function parseReportPage(params: URLSearchParams): ReportPage | null {
  const limit = Number(params.get('limit') ?? MAX_PAGE_SIZE);
  const after = params.get('after');
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) return null;
  if (after !== null && (!after.trim() || after.length > 191)) return null;
  return { limit, after };
}

function pageQuery({ limit, after }: ReportPage) {
  return {
    take: limit + 1,
    ...(after ? { cursor: { id: after }, skip: 1 } : {}),
  };
}

function pageResult<T extends { id: string }>(result: T[], { limit, after }: ReportPage) {
  const records = result.slice(0, limit);
  const nextCursor = result.length > limit ? records[limit - 1].id : null;
  return { records, meta: { limit, nextCursor, truncated: after !== null || nextCursor !== null } };
}

// The totals and the current detail page must see the same snapshot. Only
// the detail query gets a cursor. A unique tie-breaker handles batch imports.
export async function readInvoiceReport(db: PrismaClient, where: Prisma.invoiceWhereInput, page: ReportPage) {
  const summaryQuery = db.invoice.groupBy({ by: ['status'], where, _count: { _all: true }, _sum: { amount: true } });
  const [records, groups] = await db.$transaction([
    db.invoice.findMany({
      where,
      ...pageQuery(page),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true, invoiceNumber: true, customerName: true, customerUsername: true, customerPhone: true,
        amount: true, taxRate: true, addonAmount: true, status: true, dueDate: true, paidAt: true,
        createdAt: true, invoiceType: true, notes: true,
        user: { select: { installer: { select: { name: true } } } },
      },
    }),
    summaryQuery,
  ], { isolationLevel: 'RepeatableRead' });

  const summary = { total: 0, paid: 0, pending: 0, overdue: 0, totalAmount: 0, paidAmount: 0 };
  for (const group of groups) {
    const count = group._count._all;
    const amount = group._sum.amount ?? 0;
    summary.total += count;
    summary.totalAmount += amount;
    if (group.status === 'PAID') {
      summary.paid = count;
      summary.paidAmount = amount;
    } else if (group.status === 'PENDING') summary.pending = count;
    else if (group.status === 'OVERDUE') summary.overdue = count;
  }
  return { ...pageResult(records, page), summary };
}

export async function readPaymentReport(
  db: PrismaClient, invoice: Prisma.invoiceWhereInput, from: Date, to: Date, page: ReportPage,
) {
  // Pending requests also have a default paidAt, but are not receipts.
  const where: Prisma.paymentWhereInput = {
    status: 'completed',
    paidAt: { gte: from, lte: to },
    invoice: { is: invoice },
  };
  const [records, totals] = await db.$transaction([
    db.payment.findMany({
      where,
      ...pageQuery(page),
      orderBy: [{ paidAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true, amount: true, method: true, status: true, paidAt: true, notes: true,
        invoice: {
          select: {
            invoiceNumber: true, customerName: true, customerUsername: true, customerPhone: true,
            user: { select: { installer: { select: { name: true } } } },
          },
        },
      },
    }),
    db.payment.aggregate({ where, _count: { _all: true }, _sum: { amount: true } }),
  ], { isolationLevel: 'RepeatableRead' });

  const summary = { total: totals._count._all, totalAmount: totals._sum.amount ?? 0 };
  return { ...pageResult(records, page), summary };
}

export async function readCustomerReport(db: PrismaClient, where: Prisma.pppoeUserWhereInput, page: ReportPage) {
  const summaryQuery = db.pppoeUser.groupBy({ by: ['status'], where, _count: { _all: true } });
  const [records, groups] = await db.$transaction([
    db.pppoeUser.findMany({
      where,
      ...pageQuery(page),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true, customerId: true, name: true, username: true, phone: true, email: true, status: true,
        subscriptionType: true, balance: true, autoRenewal: true, createdAt: true, expiredAt: true, comment: true,
        profile: { select: { name: true, price: true } },
        area: { select: { name: true } },
        installer: { select: { name: true } },
        pppoeCustomer: { select: { email: true } },
      },
    }),
    summaryQuery,
  ], { isolationLevel: 'RepeatableRead' });

  const summary = { total: 0, active: 0, isolated: 0, stopped: 0, expired: 0 };
  for (const group of groups) {
    const count = group._count._all;
    summary.total += count;
    if (group.status === 'active') summary.active = count;
    else if (group.status === 'isolated') summary.isolated = count;
    else if (group.status === 'stop') summary.stopped = count;
    else if (group.status === 'expired') summary.expired = count;
  }
  return { ...pageResult(records, page), summary };
}
