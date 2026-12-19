import { Prisma, type PrismaClient } from '@prisma/client';
import { buildPppoeScopeWhere, canAccessRouter, intersectRouterScope, type OperatorScope } from '@/server/auth/tenant-scope';
import { ADEN_OFFSET_MS, ADEN_TIMEZONE, getAdenMonthKey, type AdenMonthRange } from './aden-period';
import { customerPredicate, revenueRange, voucherSalePredicate } from './revenue-series';

const DAY = 86_400_000;
const COMPLETED = ['completed', 'paid', 'success'];
// A top-up is an external receipt. Spending that balance later is not
// a second collection, and discounts do not bring in money.
const INTERNAL = ['wallet', 'balance', 'discount', 'collector_discount'];

export function receiptWhere(start: Date, end: Date, user: Prisma.pppoeUserWhereInput): Prisma.paymentWhereInput {
  return {
    paidAt: { gte: start, lt: end }, status: { in: COMPLETED }, method: { notIn: INTERNAL },
    invoice: {
      ...(Object.keys(user).length ? { user } : {}),
      OR: [{ paymentMethod: null }, { paymentMethod: { notIn: INTERNAL } }],
    },
  };
}

export function voucherSaleWhere(start: Date, end: Date): Prisma.hotspotVoucherWhereInput {
  return { OR: [
    { status: { in: ['ACTIVE', 'EXPIRED', 'SOLD'] }, firstLoginAt: { gte: start, lt: end } },
    { status: 'SOLD', firstLoginAt: null, createdAt: { gte: start, lt: end } },
  ] };
}

function emptyAmounts() {
  return { collected: 0, paymentCount: 0, voucherSales: 0, voucherCount: 0, missingPrices: 0 };
}

type Amounts = ReturnType<typeof emptyAmounts>;
const amountKeys = Object.keys(emptyAmounts()) as (keyof Amounts)[];
type Row = { bucket: string; site: string | null } & Record<keyof Amounts, number | bigint | Prisma.Decimal>;
function add(target: Amounts, row: Row) {
  for (const field of amountKeys) {
    const value = Number(row[field]);
    if (!Number.isSafeInteger(value) || !Number.isSafeInteger(target[field] + value)) {
      throw new Error('Dashboard amount exceeds safe integer range');
    }
    target[field] += value;
  }
}

/** One consistent SQL read produces all cards, bars and tables. Group by
 * router and local date in MariaDB, never transfer individual payment rows.
 * Payment site follows the account's current assignment (as in reports). */
export async function readDashboardFinancials(
  db: Pick<PrismaClient, '$queryRaw'>, operator: OperatorScope, routerId: string | null,
  routers: readonly { id: string; name: string }[], period: AdenMonthRange, end: Date,
) {
  const customers = buildPppoeScopeWhere(operator, routerId);
  const cards = intersectRouterScope(operator, routerId);
  if (operator.isDenied || !customers.allowed) throw new Error('Dashboard scope denied');
  const start = period.startUtc;
  const previousStart = new Date(Date.UTC(period.year, period.month - 2, 1) - ADEN_OFFSET_MS);
  // Compare finished months in full. For a running month stop at the same
  // elapsed time in the previous month, capped at its calendar boundary.
  const previousEnd = +end === +period.endExclusiveUtc ? start
    : new Date(Math.min(+start, +previousStart + (+end - +start)));
  const inPeriod = revenueRange(previousStart, end, { previousEnd, currentStart: start });
  const voucherSales = cards.allowed ? Prisma.sql`
    UNION ALL
    SELECT DATE_FORMAT(DATE_ADD(COALESCE(v.firstLoginAt, v.createdAt), INTERVAL 3 HOUR), '%Y-%m-%d') AS bucket,
      v.routerId AS site, 0, 0,
      SUM(IF(v.snapshot_selling_price >= 0, v.snapshot_selling_price, 0)), COUNT(*),
      SUM(v.snapshot_selling_price IS NULL OR v.snapshot_selling_price < 0)
    FROM hotspot_vouchers v
    WHERE ${voucherSalePredicate(cards, inPeriod)}
    GROUP BY bucket, v.routerId` : Prisma.empty;
  const groups = await db.$queryRaw<Row[]>`
    SELECT DATE_FORMAT(DATE_ADD(p.paidAt, INTERVAL 3 HOUR), '%Y-%m-%d') AS bucket,
      u.routerId AS site, SUM(p.amount) AS collected, COUNT(*) AS paymentCount,
      0 AS voucherSales, 0 AS voucherCount, 0 AS missingPrices
    FROM payments p JOIN invoices i ON i.id = p.invoiceId LEFT JOIN pppoe_users u ON u.id = i.userId
    WHERE ${customerPredicate(customers)} AND ${inPeriod(Prisma.sql`p.paidAt`)}
      AND p.status IN (${Prisma.join(COMPLETED)}) AND p.method NOT IN (${Prisma.join(INTERNAL)})
      AND (i.paymentMethod IS NULL OR i.paymentMethod NOT IN (${Prisma.join(INTERNAL)}))
    GROUP BY bucket, u.routerId
    ${voucherSales}`;
  const daily = new Map<string, { date: string } & Amounts>();
  for (let time = +start; time < +end; time += DAY) {
    const date = new Date(time + ADEN_OFFSET_MS).toISOString().slice(0, 10);
    daily.set(date, { date, ...emptyAmounts() });
  }
  const sites = new Map<string | null, { routerId: string | null; name: string } & Amounts>();
  for (const { id, name } of routers) {
    if ((!routerId || id === routerId) && canAccessRouter(operator, id)) {
      sites.set(id, { routerId: id, name: name.trim() || 'شبكة بلا اسم', ...emptyAmounts() });
    }
  }
  const totals = emptyAmounts(), previous = emptyAmounts();
  for (const row of groups) {
    if (row.bucket < period.monthKey) {
      add(previous, row);
      continue;
    }
    const day = daily.get(row.bucket);
    if (!day) throw new Error('Dashboard date outside reporting period');
    add(day, row);
    add(totals, row);
    // Keep unassigned payments, inactive sites and area-only totals without
    // exposing a site ID or name outside the visible router directory.
    const site = sites.get(row.site) ?? sites.get(null) ??
      { routerId: null, name: 'خارج قائمة الشبكات المتاحة', ...emptyAmounts() };
    add(site, row);
    sites.set(site.routerId, site);
  }
  return {
    monthKey: period.monthKey, previousMonthKey: getAdenMonthKey(previousStart),
    currency: 'YER', timezone: ADEN_TIMEZONE, voucherSalesAvailable: cards.allowed,
    totals, previous, daily: [...daily.values()],
    sites: [...sites.values()].sort((a, b) => b.collected - a.collected || a.name.localeCompare(b.name, 'ar')),
  };
}
