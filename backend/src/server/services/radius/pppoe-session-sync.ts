import type { Prisma, PrismaClient } from '@prisma/client';
import { radiusTargets } from './target';

const PAGE_SIZE = 500;
const WRITE_SIZE = 75;
const MAX_READERS = 4;
// Scheduling margins include the strict reader's 20s connect, 12s list and
// 2s close limits, or the transaction's 2s acquisition and 15s execution.
const READ_MARGIN = 35_000;
const PAGE_MARGIN = 18_000;
export type PppoeSyncOptions = { routerIds?: readonly string[]; deadlineMs?: number };
const routerFields = {
  id: true, name: true, nasname: true, ipAddress: true, authMode: true,
  isActive: true, updatedAt: true,
} as const;
const sessionFields = {
  radacctid: true, acctuniqueid: true, acctsessionid: true, username: true,
  nasipaddress: true, acctstarttime: true, acctupdatetime: true,
  acctinputoctets: true, acctoutputoctets: true, acctsessiontime: true, framedprotocol: true,
  framedipaddress: true, callingstationid: true,
} as const;
type Nas = Prisma.routerGetPayload<{select: typeof routerFields}>;
type Session = Prisma.radacctGetPayload<{select: typeof sessionFields}>;
type ReadActive = (id: string) => Promise<readonly { username: string }[]>;
export type PppoeRouterObservation = {
  id: string; name: string; ok: boolean; readAt: string | null; active: number | null;
  total: number; synced: number; closed: number; orphaned: number; skipped: number;
  issue?: string;
};

const normalize = (name: string) => name.trim().toLowerCase();

async function reconcilePage(
  db: PrismaClient, router: Nas, ips: string[], page: Session[], names: Set<string>, observed: Date,
) {
  return db.$transaction(async tx => {
    // Revalidate the router assignment and classify identities under the
    // same lock as the writes. The device call never holds database locks.
    const current = await tx.router.findMany({
      where: { authMode: 'radius', OR: [{ nasname: { in: ips } }, { ipAddress: { in: ips } }] },
      select: routerFields,
    });
    const currentTargets = radiusTargets(current);
    if (ips.some(ip => {
      const owner = currentTargets.get(ip);
      return !owner?.isActive || owner.id !== router.id || +owner.updatedAt !== +router.updatedAt;
    })) throw new Error('NAS assignment changed');

    const keys = [...new Set(page.map(row => row.username))];
    const users = await tx.pppoeUser.findMany({
      where: { username: { in: keys } },
      select: { username: true, routerId: true, connectionType: true },
    });
    const cards = await tx.hotspotVoucher.findMany({
      where: { code: { in: keys } }, select: { code: true },
    });
    const customers = new Map(users.map(u => [normalize(u.username), u]));
    const vouchers = new Set(cards.map(v => normalize(v.code)));
    let synced = 0, orphaned = 0, closed = 0;
    const absent = page.filter(row => {
      const key = normalize(row.username);
      const customer = customers.get(key);
      // A PPP snapshot says nothing about hotspot or unknown identities.
      if (vouchers.has(key)) return false;
      if (!customer) { orphaned++; return false; }
      if (customer.connectionType !== 'PPPOE' || customer.routerId !== router.id ||
          (row.framedprotocol && row.framedprotocol.toUpperCase() !== 'PPP') ||
          !key || !row.acctsessionid.trim() || !row.acctuniqueid.trim() ||
          /^(?:mt|hs)-sync-/i.test(row.acctsessionid) ||
          !row.acctstarttime || row.acctstarttime >= observed ||
          (row.acctupdatetime && row.acctupdatetime >= observed)) return false;
      if (names.has(key)) { synced++; return false; }
      return true;
    });
    for (let i = 0; i < absent.length; i += WRITE_SIZE) {
      const group = absent.slice(i, i + WRITE_SIZE);
      // Match the complete identity and values seen on the page. A concurrent
      // Stop, Interim or counter-only update must win the race.
      const update = await tx.radacct.updateMany({
        where: {
          radacctid: { in: group.map(r => r.radacctid) }, acctstoptime: null,
          OR: group,
        },
        data: {
          acctstoptime: observed, acctupdatetime: observed,
          acctterminatecause: 'Session-Timeout-Cron',
        },
      });
      closed += update.count;
    }
    return { synced, closed, orphaned };
  }, { isolationLevel: 'Serializable', timeout: 15000 });
}

/** The clock and ID ceiling are captured immediately before reading this
 * device. A later insert reporting an older Start still lies above the ceiling. */
async function observeRouter(
  db: PrismaClient, router: Nas, targets: ReadonlyMap<string, Nas>, readActive: ReadActive, deadlineMs: number,
) {
  const sample: PppoeRouterObservation = {
    id: router.id, name: router.name, ok: false, readAt: null, active: null,
    total: 0, synced: 0, closed: 0, skipped: 0, orphaned: 0,
  };
  if (deadlineMs - Date.now() < READ_MARGIN) {
    sample.issue = 'لم يتبقّ وقت كافٍ لقراءة الجهاز. بقيت السجلات دون إغلاق.';
    return sample;
  }
  try {
    const [{observed, ceiling}] = await db.$queryRaw<{ observed: Date; ceiling: bigint | null }[]>`
      SELECT UTC_TIMESTAMP(3) AS observed, (SELECT MAX(radacctid) FROM radacct) AS ceiling`;
    const active = await readActive(router.id);
    if (!Array.isArray(active) || !active.every(s => typeof s?.username === 'string' && s.username.trim())) {
      throw new Error('Invalid router observation');
    }
    sample.active = active.length;
    sample.readAt = observed.toISOString();
    sample.ok = true;

    // RouterOS .id identifies a list item, not Acct-Session-Id. Preserve all
    // rows for a connected name, even if several sessions share it.
    const names = new Set(active.map(s => normalize(s.username)));
    const aliases = [...new Set([router.nasname, router.ipAddress].filter((ip): ip is string => !!ip))];
    const ips = aliases.filter(ip => targets.get(ip)?.id === router.id);
    if (ips.length !== aliases.length || !ips.length) {
      sample.issue = 'تُركت الجلسات ذات عنوان جهاز غير محدد أو مشترك للمراجعة.';
    }
    if (!ips.length || ceiling === null) return sample;

    let cursor = 0n;
    while (cursor < ceiling) {
      if (deadlineMs - Date.now() < PAGE_MARGIN) {
        sample.issue = 'انتهت مهلة المطابقة. بقيت الصفحات غير المفحوصة دون تغيير.';
        break;
      }
      const page: Session[] = await db.radacct.findMany({
        where: {
          nasipaddress: { in: ips }, acctstoptime: null,
          radacctid: { gt: cursor, lte: ceiling },
        },
        orderBy: { radacctid: 'asc' }, take: PAGE_SIZE, select: sessionFields,
      });
      if (!page.length) break;
      cursor = page[page.length - 1].radacctid;
      const result = await reconcilePage(db, router, ips, page, names, observed);
      sample.total += page.length;
      sample.synced += result.synced;
      sample.closed += result.closed;
      // Orphaned is an informational subset of skipped, never a write count.
      sample.orphaned += result.orphaned;
      sample.skipped += page.length - result.synced - result.closed;
      if (page.length < PAGE_SIZE) break;
    }
  } catch {
    sample.issue = sample.ok ? 'تعذّر استكمال مطابقة الجلسات. راجع سجل الجلسات قبل إعادة المحاولة.'
      : 'تعذّرت قراءة الجلسات. بقيت السجلات دون إغلاق.';
  }
  return sample;
}

/** Read independently with bounded concurrency. Preserve router order in
 * summaries even when devices respond in a different order. */
export async function reconcilePppoeSessions(
  db: PrismaClient, readActive: ReadActive, options?: PppoeSyncOptions,
) {
  const deadlineMs = options?.deadlineMs ?? Date.now() + 170_000;
  const errors: string[] = [];
  const routers: PppoeRouterObservation[] = [];
  const selected = options?.routerIds ? new Set(options.routerIds) : null;
  const totals = {
    total: 0, synced: 0, closed: 0, orphaned: 0, skipped: 0, created: 0,
    succeeded: 0, failed: 0, errors, routers,
  };
  if (selected && !selected.size) return totals;

  let known: Nas[];
  try {
    // Detect ambiguous aliases globally even for a manual, scoped request.
    known = await db.router.findMany({
      where: { authMode: 'radius' }, select: routerFields, orderBy: { id: 'asc' },
    });
  } catch {
    errors.push('تعذّر تحديد أجهزة راديوس للمزامنة.');
    return totals;
  }
  const targets = radiusTargets(known);
  const devices = known.filter(r => r.isActive && (!selected || selected.has(r.id)));
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(MAX_READERS, devices.length) }, async () => {
    while (next < devices.length) {
      const index = next++;
      routers[index] = await observeRouter(db, devices[index], targets, readActive, deadlineMs);
    }
  }));
  for (const sample of routers) {
    totals.total += sample.total;
    totals.synced += sample.synced;
    totals.closed += sample.closed;
    totals.skipped += sample.skipped;
    totals.orphaned += sample.orphaned;
    if (sample.ok) totals.succeeded++;
    else totals.failed++;
    if (sample.issue) errors.push(`${sample.name} · ${sample.issue}`);
  }
  return totals;
}
