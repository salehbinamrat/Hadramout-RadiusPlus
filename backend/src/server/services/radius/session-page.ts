import { Prisma, type PrismaClient } from '@prisma/client';
import { buildPppoeScopeWhere, intersectRouterScope, type OperatorScope } from '@/server/auth/tenant-scope';
import { customerPredicate, routerPredicate } from '@/server/finance/revenue-series';

// The table, KPI and both export formats share classification and literal search.
// Only the global accounting ledger may retain deleted/unregistered accounts.
export function sessionSource(scope: OperatorScope, routerId: string | null,
    ips: string[] | null, type: string | null, search: string | null,
    ledger?: {mode: 'active' | 'history'; username: string | null; start: string | null; endExclusive: string | null}) {
  const customers = buildPppoeScopeWhere(scope,routerId);
  const cards = intersectRouterScope(scope,routerId);
  const conditions: Prisma.Sql[] = [];
  if (ips !== null) {
    conditions.push(ips.length ? Prisma.sql`a.nasipaddress IN (${Prisma.join(ips)})` : Prisma.sql`0=1`);
  } else if (!ledger || !scope.isGlobal || routerId) {
    // A null NAS list means the complete ledger, never an empty assignment.
    conditions.push(Prisma.sql`0=1`);
  }
  if (ledger?.mode !== 'history') {
    conditions.push(Prisma.sql`a.acctsessionid NOT LIKE 'mt-sync-%' AND a.acctsessionid NOT LIKE 'hs-sync-%'`,
      Prisma.sql`a.acctstoptime IS NULL`);
  }
  if (type === 'pppoe') conditions.push(Prisma.sql`u.id IS NOT NULL`);
  else if (type === 'hotspot') conditions.push(Prisma.sql`u.id IS NULL AND v.id IS NOT NULL`);
  else if (!ledger || !scope.isGlobal) conditions.push(Prisma.sql`(u.id IS NOT NULL OR v.id IS NOT NULL)`);
  if (search) conditions.push(Prisma.sql`(LOCATE(${search},a.username)>0 OR LOCATE(${search},a.framedipaddress)>0
    OR LOCATE(${search},a.callingstationid)>0 OR LOCATE(${search},u.name)>0 OR LOCATE(${search},u.phone)>0)`);
  if (ledger?.username) conditions.push(Prisma.sql`LOCATE(${ledger.username},a.username)>0`);
  if (ledger?.start) conditions.push(Prisma.sql`a.acctstarttime >= ${ledger.start}`);
  if (ledger?.endExclusive) conditions.push(Prisma.sql`a.acctstarttime < ${ledger.endExclusive}`);
  return Prisma.sql`FROM radacct a
    LEFT JOIN pppoe_users u ON u.username=a.username AND ${customerPredicate(customers)}
    LEFT JOIN hotspot_vouchers v ON v.code=a.username AND ${routerPredicate(cards, Prisma.sql`v.routerId`)}
    WHERE ${conditions.length ? Prisma.join(conditions,' AND ') : Prisma.sql`1=1`}`;
}

export async function readSessionCounts(db: PrismaClient, scope: OperatorScope, routerId: string | null, ips: string[]) {
  if (!ips.length) return { pppoe: 0, hotspot: 0, pppoeUsers: 0, hotspotUsers: 0 };
  const joins = sessionSource(scope, routerId, ips, null, null);
  const [row] = await db.$queryRaw<Array<{
    qty: bigint; ppp: bigint; pppUsers: bigint; hotspotUsers: bigint;
  }>>`
    SELECT COUNT(*) AS qty, COUNT(u.id) AS ppp,
      COUNT(DISTINCT u.id) AS pppUsers,
      COUNT(DISTINCT CASE WHEN u.id IS NULL THEN v.id END) AS hotspotUsers
    ${joins}`;
  return {
    pppoe: Number(row.ppp), hotspot: Number(row.qty) - Number(row.ppp),
    pppoeUsers: Number(row.pppUsers), hotspotUsers: Number(row.hotspotUsers),
  };
}

/** RADIUS pages precede live local-router results. Count and page share a snapshot.
 * One row per accounting id, even if more than one account has the same name. */
export async function readSessionPage(db: PrismaClient, scope: OperatorScope, routerId: string | null,
  ips: string[], type: string | null, search: string | null, offset: number, limit: number) {
  const joins = sessionSource(scope, routerId, ips, type, search);
  return db.$transaction(async tx => {
    const [t] = await tx.$queryRaw<Array<{ qty:bigint; ppp:bigint; up:bigint; down:bigint }>>`
      SELECT COUNT(*) AS qty, COUNT(u.id) AS ppp, SUM(a.acctinputoctets) AS up, SUM(a.acctoutputoctets) AS down ${joins}`;
    const total = Number(t.qty);
    const page = offset < total ? await tx.$queryRaw<Array<{radacctid:bigint}>>`
      SELECT a.radacctid ${joins} ORDER BY a.acctstarttime DESC, a.radacctid DESC LIMIT ${limit} OFFSET ${offset}` : [];
    const rows = page.length ? await tx.radacct.findMany({
      where:{radacctid:{in:page.map(p=>p.radacctid)}},
      orderBy:[{acctstarttime:'desc'},{radacctid:'desc'}],take:limit,
    }) : [];
    return { rows,total,pppoe:Number(t.ppp),hotspot:total-Number(t.ppp),upload:Number(t.up??0),download:Number(t.down??0) };
  }, { isolationLevel:'RepeatableRead' });
}

/** Expensive all-time totals are fetched only on explicit request.
 * Keep the historical NAS and branch filters in SQL, including closed rows. */
export async function readSessionHistory(db: PrismaClient, scope: OperatorScope, routerId: string | null, ips: string[]) {
  if (!ips.length) return { totalSessions: 0, totalBandwidth: 0, totalDuration: 0 };
  const area = scope.allowedAreaId ? Prisma.sql`AND EXISTS (
    SELECT 1 FROM pppoe_users u WHERE u.username=a.username AND ${customerPredicate(buildPppoeScopeWhere(scope, routerId))}
  )` : Prisma.empty;
  const [row] = await db.$queryRaw<Array<{qty:bigint; up:bigint|null; down:bigint|null; duration:bigint|null}>>`
    SELECT COUNT(*) AS qty, SUM(a.acctinputoctets) AS up, SUM(a.acctoutputoctets) AS down, SUM(a.acctsessiontime) AS duration
    FROM radacct a WHERE a.nasipaddress IN (${Prisma.join(ips)})
    AND a.acctsessionid NOT LIKE 'hs-sync-%' AND a.acctsessionid NOT LIKE 'mt-sync-%' ${area}`;
  return {
    totalSessions: Number(row.qty),
    totalBandwidth: Number(row.up ?? 0) + Number(row.down ?? 0),
    totalDuration: Number(row.duration ?? 0),
  };
}
