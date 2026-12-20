import { externalReceipt } from './payment-receipts';
import { legacyRequestCategory, approvalPrefix } from './posted-ledger';
import { Prisma, type PrismaClient } from '@prisma/client';
import { buildPppoeScopeWhere, intersectRouterScope, type OperatorScope } from '@/server/auth/tenant-scope';

type ScopedWhere = ReturnType<typeof intersectRouterScope>;
type Row = { bucket: string; category: string; total: bigint | number; known: bigint; missing: bigint };
type Db = Pick<PrismaClient, '$queryRaw'>;

// Deliberately only translates the two shapes emitted by the scope helpers.
// Unknown constraints must stop the report, never fall back to a global query.
export function routerPredicate(scope: ScopedWhere, column: Prisma.Sql): Prisma.Sql {
  if (!scope.allowed) return Prisma.sql`0 = 1`;
  const constraint = scope.where.routerId;
  if (typeof constraint === 'string' && constraint) return Prisma.sql`${column} = ${constraint}`;
  if (constraint && typeof constraint === 'object' && 'in' in constraint &&
      Array.isArray(constraint.in) && constraint.in.length && constraint.in.every(id => typeof id === 'string' && id)) {
    return Prisma.sql`${column} IN (${Prisma.join(constraint.in)})`;
  }
  if (constraint === undefined && Object.keys(scope.where).every(key => key === 'areaId')) return Prisma.sql`1 = 1`;
  throw new Error('Unsupported router scope');
}

export function customerPredicate(scope: ScopedWhere) {
  const router = routerPredicate(scope, Prisma.sql`u.routerId`);
  const area = scope.where.areaId;
  if (area === undefined) return router;
  if (typeof area !== 'string' || !area) throw new Error('Invalid customer scope');
  return Prisma.sql`${router} AND u.areaId = ${area}`;
}

type Comparison = { previousEnd: Date; currentStart: Date };

/** Preserve index range scans on each raw UTC timestamp. During a partial
 * period the gap between previousEnd and currentStart must not count. */
export function revenueRange(start: Date, end: Date, comparison?: Comparison) {
  return (stamp: Prisma.Sql) => comparison && +comparison.previousEnd < +comparison.currentStart
    ? Prisma.sql`((${stamp} >= ${start} AND ${stamp} < ${comparison.previousEnd})
        OR (${stamp} >= ${comparison.currentStart} AND ${stamp} < ${end}))`
    : Prisma.sql`(${stamp} >= ${start} AND ${stamp} < ${end})`;
}

export function voucherSalePredicate(cards: ScopedWhere, range: ReturnType<typeof revenueRange>) {
  return Prisma.sql`${routerPredicate(cards, Prisma.sql`v.routerId`)} AND (
    ${range(Prisma.sql`v.soldAt`)}
    OR (v.soldAt IS NULL AND v.status IN ('ACTIVE','EXPIRED','SOLD') AND ${range(Prisma.sql`v.firstLoginAt`)})
    OR (v.soldAt IS NULL AND v.status = 'SOLD' AND v.firstLoginAt IS NULL AND ${range(Prisma.sql`v.createdAt`)})
  )`;
}

export function emptyRevenue() {
  return { income: 0, expense: 0, hotspot: 0, broadband: 0, historicalSnapshots: 0, unestablishedCount: 0 };
}

/** One grouped SQL statement per stream. Keep WHERE on the raw UTC column
 * for index range scans. Only the group label is shifted to Asia/Aden. */
export async function readRevenueSeries(
  db: Db, operator: OperatorScope, routerId: string | null,
  start: Date, endExclusive: Date, period: 'day' | 'month', comparison?: Comparison,
) {
  if (operator.isDenied) throw new Error('Report denied');
  const range = revenueRange(start, endExclusive, comparison);
  const fmt = period === 'day' ? '%Y-%m-%d' : '%Y-%m';
  const requests: Array<Promise<Row[]>> = [];
  if (operator.isGlobal && !routerId) {
    requests.push(db.$queryRaw<Row[]>`
      SELECT DATE_FORMAT(DATE_ADD(t.date, INTERVAL 3 HOUR), ${fmt}) AS bucket,
        t.type AS category, SUM(t.amount) AS total, 0 AS known, 0 AS missing
      FROM transactions t JOIN transaction_categories c ON c.id = t.categoryId
      WHERE ${range(Prisma.sql`t.date`)}
        AND (c.name <> ${legacyRequestCategory} OR (t.reference LIKE ${approvalPrefix + '%'} AND t.id NOT LIKE 'txn-%'))
      GROUP BY bucket, t.type`);
  } else {
    const cards = intersectRouterScope(operator, routerId);
    const customers = buildPppoeScopeWhere(operator, routerId);
    if (cards.allowed) requests.push(db.$queryRaw<Row[]>`
      SELECT DATE_FORMAT(DATE_ADD(COALESCE(v.soldAt, v.firstLoginAt, v.createdAt), INTERVAL 3 HOUR), ${fmt}) AS bucket,
        'hotspot' AS category, SUM(v.snapshot_selling_price) AS total,
        COUNT(v.snapshot_selling_price) AS known, COUNT(*) - COUNT(v.snapshot_selling_price) AS missing
      FROM hotspot_vouchers v
      WHERE ${voucherSalePredicate(cards, range)}
      GROUP BY bucket`);
    if (customers.allowed) requests.push(db.$queryRaw<Row[]>`
      SELECT DATE_FORMAT(DATE_ADD(p.paidAt, INTERVAL 3 HOUR), ${fmt}) AS bucket,
        'broadband' AS category, SUM(p.amount) AS total, 0 AS known, 0 AS missing
      FROM payments p JOIN invoices i ON i.id = p.invoiceId JOIN pppoe_users u ON u.id = i.userId
      WHERE ${customerPredicate(customers)} AND ${externalReceipt}
        AND ${range(Prisma.sql`p.paidAt`)}
      GROUP BY bucket`);
  }
  const series = new Map<string, ReturnType<typeof emptyRevenue>>();
  for (const row of (await Promise.all(requests)).flat()) {
    const entry = series.get(row.bucket) ?? emptyRevenue();
    const amount = Number(row.total ?? 0);
    if (!Number.isSafeInteger(amount)) throw new Error('Revenue exceeds safe integer range');
    if (row.category === 'EXPENSE') entry.expense += amount;
    else entry.income += amount;
    if (row.category === 'hotspot') entry.hotspot += amount;
    if (row.category === 'broadband') entry.broadband += amount;
    entry.historicalSnapshots += Number(row.known);
    entry.unestablishedCount += Number(row.missing);
    series.set(row.bucket, entry);
  }
  return series;
}
