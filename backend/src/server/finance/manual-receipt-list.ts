import { Prisma } from '@prisma/client';
import { buildPppoeScopeWhere, type OperatorScope } from '@/server/auth/tenant-scope';

type Query = {
  operator: OperatorScope; routerId: string | null; userId: string | null; status: string | null;
  month: { startUtc: Date; endExclusiveUtc: Date } | null; page: number; limit: number;
};

// The receipt and invoice have separate owner columns. Join them before
// counting or paging so a reassigned invoice never leaks even in totals.
export async function listManualReceipts(tx: Prisma.TransactionClient, query: Query) {
  const { operator, routerId, userId, status, month, page, limit } = query;
  const scope = buildPppoeScopeWhere(operator, routerId);
  if (!scope.allowed) return null;
  const conditions = [Prisma.sql`BINARY i.userId = BINARY m.userId`, Prisma.sql`BINARY u.id = BINARY m.userId`];
  if (userId) conditions.push(Prisma.sql`m.userId = ${userId}`);
  if (status && status !== 'ALL') conditions.push(Prisma.sql`m.status = ${status}`);
  if (month) conditions.push(Prisma.sql`m.createdAt >= ${month.startUtc} AND m.createdAt < ${month.endExclusiveUtc}`);
  if (operator.allowedAreaId) conditions.push(Prisma.sql`u.areaId = ${operator.allowedAreaId}`);
  if (typeof scope.where.routerId === 'string') conditions.push(Prisma.sql`u.routerId = ${scope.where.routerId}`);
  else if (operator.allowedRouterIds?.length) conditions.push(Prisma.sql`u.routerId IN (${Prisma.join(operator.allowedRouterIds)})`);
  const source = Prisma.sql`FROM manual_payments m
    JOIN invoices i ON i.id = m.invoiceId
    JOIN pppoe_users u ON u.id = m.userId
    WHERE ${Prisma.join(conditions, ' AND ')}`;
  const [count] = await tx.$queryRaw<{ total: bigint }[]>`SELECT COUNT(*) AS total ${source}`;
  const ids = await tx.$queryRaw<{ id: string }[]>`SELECT m.id ${source}
    ORDER BY m.createdAt DESC, m.id DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`;
  const data = ids.length ? await tx.manualPayment.findMany({
    where: { id: { in: ids.map(row => row.id) }, user: scope.where },
    include: {
      invoice: { select: { invoiceNumber: true, amount: true, dueDate: true, status: true } },
      user: { select: { id: true, customerId: true, username: true, name: true, phone: true, email: true } },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  }) : [];
  return { data, pagination: { page, limit, total: Number(count.total) } };
}
