import { Prisma, type PrismaClient } from '@prisma/client';
import { buildPppoeScopeWhere, intersectRouterScope, type OperatorScope } from '@/server/auth/tenant-scope';
import { customerPredicate, routerPredicate } from '@/server/finance/revenue-series';

/** RADIUS pages precede live local-router results. Count and page share a snapshot.
 * One row per accounting id, even if more than one account has the same name. */
export async function readSessionPage(db: PrismaClient, scope: OperatorScope, routerId: string | null,
  ips: string[], type: string | null, search: string | null, offset: number, limit: number) {
  const customers = buildPppoeScopeWhere(scope,routerId);
  const cards = intersectRouterScope(scope,routerId);
  const conditions = [
    ips.length ? Prisma.sql`a.nasipaddress IN (${Prisma.join(ips)})` : Prisma.sql`0=1`,
    Prisma.sql`a.acctsessionid NOT LIKE 'mt-sync-%' AND a.acctsessionid NOT LIKE 'hs-sync-%'`,
    Prisma.sql`a.acctstoptime IS NULL`,
    type === 'pppoe' ? Prisma.sql`u.id IS NOT NULL` :
      type === 'hotspot' ? Prisma.sql`u.id IS NULL AND v.id IS NOT NULL` : Prisma.sql`(u.id IS NOT NULL OR v.id IS NOT NULL)`,
  ];
  if (search) conditions.push(Prisma.sql`(LOCATE(${search},a.username)>0 OR LOCATE(${search},a.framedipaddress)>0
    OR LOCATE(${search},a.callingstationid)>0 OR LOCATE(${search},u.name)>0 OR LOCATE(${search},u.phone)>0)`);
  const joins = Prisma.sql`FROM radacct a
    LEFT JOIN pppoe_users u ON u.username=a.username AND ${customerPredicate(customers)}
    LEFT JOIN hotspot_vouchers v ON v.code=a.username AND ${routerPredicate(cards, Prisma.sql`v.routerId`)}
    WHERE ${Prisma.join(conditions,' AND ')}`;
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
