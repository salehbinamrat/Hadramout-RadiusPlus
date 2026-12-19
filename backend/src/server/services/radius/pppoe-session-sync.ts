import type { Prisma, PrismaClient } from '@prisma/client';

type SessionStore = Pick<PrismaClient, 'radacct' | 'pppoeUser' | 'hotspotVoucher'>;
type Router = { id: string; name: string; addresses: string[] };

const snapshot = {
  radacctid: true, username: true, nasipaddress: true, acctuniqueid: true, acctsessionid: true,
  acctstarttime: true, acctupdatetime: true, acctsessiontime: true,
  acctinputoctets: true, acctoutputoctets: true,
} as const;

type Session = Prisma.radacctGetPayload<{ select: typeof snapshot }>;
const PAGE_SIZE = 500;
const WRITE_BATCH = 50;
// Allow one default sync period for a new connection or an interim update.
const GRACE_MS = 5 * 60_000;

export function emptyPppoeSync() {
  return {
    synced: 0, closed: 0, orphaned: 0, deferred: 0, total: 0, created: 0,
    routersChecked: 0, routersFailed: 0, errors: [] as string[],
  };
}

/**
 * An accounting row is eligible for reconciliation only when it predates the
 * poll, the PPP user is absent twice on the same NAS, and the row is unchanged.
 * Orphans and vouchers cannot be verified by reading /ppp/active.
 */
export async function reconcilePppoeSessions(
  db: SessionStore, routers: Router[], readActive: (routerId: string) => Promise<Set<string>>,
  now: () => Date = () => new Date(),
) {
  const result = emptyPppoeSync();
  if (!routers.length) return result;
  const staleBefore = new Date(now().getTime() - GRACE_MS);
  // Freeze the upper bound before any network I/O, even for delayed starts
  // whose accounting timestamp may be older than the grace period.
  const last = await db.radacct.findFirst({
    where: { acctstoptime: null }, orderBy: { radacctid: 'desc' }, select: { radacctid: true },
  });

  for (const router of routers) {
    if (!router.addresses.length) {
      result.routersFailed++;
      result.errors.push(`تعذر تحديد عنوان فريد للراوتر ${router.name}.`);
      continue;
    }
    try {
      // Keep only stale candidates for this NAS, with their pre-poll values.
      const candidates: Session[] = [];
      let after = 0n;
      while (last && after < last.radacctid) {
        const page = await db.radacct.findMany({
          where: {
            acctstoptime: null, nasipaddress: { in: router.addresses },
            radacctid: { gt: after, lte: last.radacctid },
          },
          select: snapshot,
          orderBy: { radacctid: 'asc' }, take: PAGE_SIZE,
        });
        if (!page.length) break;
        after = page[page.length - 1].radacctid;
        const names = [...new Set(page.map(s => s.username))];
        const [users, cards] = await Promise.all([
          db.pppoeUser.findMany({
            where: { username: { in: names } }, select: { username: true, routerId: true, connectionType: true },
          }),
          db.hotspotVoucher.findMany({ where: { code: { in: names } }, select: { code: true } }),
        ]);
        const owners = new Map(users.map(u => [u.username, u]));
        const vouchers = new Set(cards.map(v => v.code));
        for (const s of page) {
          if (vouchers.has(s.username)) continue;
          const user = owners.get(s.username);
          if (!user) {
            result.orphaned++;
            continue;
          }
          if (user.connectionType !== 'PPPOE' || (user.routerId && user.routerId !== router.id)) continue;
          result.total++;
          if (!s.acctstarttime || s.acctstarttime >= staleBefore || (s.acctupdatetime && s.acctupdatetime >= staleBefore)) {
            result.deferred++;
            continue;
          }
          candidates.push(s);
        }
        if (page.length < PAGE_SIZE) break;
      }

      const active = await readActive(router.id);
      const missing = candidates.filter(s => !active.has(s.username));
      result.synced += candidates.length - missing.length;
      if (missing.length) {
        // A failed confirmation aborts this router before any closures.
        const confirmed = await readActive(router.id);
        const stale = missing.filter(s => !confirmed.has(s.username));
        result.synced += missing.length - stale.length;
        for (let i = 0; i < stale.length; i += WRITE_BATCH) {
          const batch = stale.slice(i, i + WRITE_BATCH);
          // Each OR term is a complete snapshot including counters, so an
          // interim packet with the same timestamp still wins over cleanup.
          const { count } = await db.radacct.updateMany({
            where: { acctstoptime: null, OR: batch },
            data: { acctstoptime: now(), acctterminatecause: 'Session-Timeout-Cron' },
          });
          result.closed += count;
          result.deferred += batch.length - count;
        }
      }
      result.routersChecked++;
    } catch {
      result.routersFailed++;
      result.errors.push(`تعذّر إكمال مزامنة جلسات الراوتر ${router.name}.`);
    }
  }
  return result;
}
