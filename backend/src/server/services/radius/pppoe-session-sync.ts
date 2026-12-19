import type { Prisma, PrismaClient } from '@prisma/client';
import { radiusTargets } from './target';

const PAGE_SIZE = 500;
const WRITE_SIZE = 50;
// Allow a full default sync interval after a Start or Interim before closing.
const GRACE_MS = 5 * 60_000;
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

async function classify(
  tx: Pick<PrismaClient, 'pppoeUser' | 'hotspotVoucher'>, router: Nas, page: Session[], observed: Date,
) {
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
  let orphaned = 0;
  const eligible = page.filter(row => {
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
    return true;
  });
  return { eligible, orphaned };
}

async function reconcilePage(
  db: PrismaClient, router: Nas, ips: string[], page: Session[], observed: Date,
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

    const { eligible: absent } = await classify(tx, router, page, observed);
    let closed = 0;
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
    return closed;
  }, { isolationLevel: 'Serializable', timeout: 15000 });
}

/** Freeze candidates before contacting each device. The shared ID ceiling
 * also excludes backdated starts inserted while an earlier NAS is polled. */
async function observeRouter(
  db: PrismaClient, router: Nas, targets: ReadonlyMap<string, Nas>, readActive: ReadActive,
  deadlineMs: number, ceiling: bigint,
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
    const [{observed}] = await db.$queryRaw<{ observed: Date }[]>`
      SELECT UTC_TIMESTAMP(3) AS observed`;
    const staleBefore = new Date(+observed - GRACE_MS);
    const aliases = [...new Set([router.nasname, router.ipAddress].filter((ip): ip is string => !!ip))];
    const ips = aliases.filter(ip => targets.get(ip)?.id === router.id);
    if (ips.length !== aliases.length || !ips.length) {
      sample.issue = 'تُركت الجلسات ذات عنوان جهاز غير محدد أو مشترك للمراجعة.';
    }
    const candidates: Session[] = [];
    let inspected = 0, unknown = 0;

    let cursor = 0n;
    while (ips.length && cursor < ceiling) {
      if (deadlineMs - Date.now() < READ_MARGIN) {
        sample.issue = 'انتهت مهلة المطابقة. بقيت الصفحات غير المفحوصة دون تغيير.';
        return sample;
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
      const { eligible, orphaned } = await classify(db, router, page, observed);
      inspected += page.length;
      unknown += orphaned;
      candidates.push(...eligible);
      if (page.length < PAGE_SIZE) break;
    }

    async function poll() {
      if (deadlineMs - Date.now() < READ_MARGIN) throw new Error('No time for a complete poll');
      const rows = await readActive(router.id);
      if (!Array.isArray(rows) || !rows.every(s => typeof s?.username === 'string' && s.username.trim())) {
        throw new Error('Invalid router observation');
      }
      return rows;
    }

    // RouterOS .id is unrelated to Acct-Session-Id. Preserve every matching
    // identity seen on either read. A failed confirmation prevents all writes.
    const active = await poll();
    const names = new Set(active.map(s => normalize(s.username)));
    const missing = candidates.filter(row => {
      if (names.has(normalize(row.username))) return false;
      return row.acctstarttime && row.acctstarttime < staleBefore && (!row.acctupdatetime || row.acctupdatetime < staleBefore);
    });
    if (missing.length) {
      const confirmed = await poll();
      for (const row of confirmed) names.add(normalize(row.username));
    }
    // A failed read does not count as a completed inspection of this NAS.
    sample.total = inspected;
    sample.orphaned = unknown;
    sample.active = active.length;
    sample.readAt = observed.toISOString();
    sample.ok = true;
    sample.synced = candidates.filter(row => names.has(normalize(row.username))).length;
    const absent = missing.filter(row => !names.has(normalize(row.username)));
    for (let i = 0; i < absent.length; i += PAGE_SIZE) {
      if (deadlineMs - Date.now() < PAGE_MARGIN) {
        sample.issue = 'انتهت مهلة المطابقة. بقيت الصفحات غير المفحوصة دون تغيير.';
        break;
      }
      sample.closed += await reconcilePage(db, router, ips, absent.slice(i, i + PAGE_SIZE), observed);
    }
  } catch {
    sample.issue = sample.ok ? 'تعذّر استكمال مطابقة الجلسات. راجع سجل الجلسات قبل إعادة المحاولة.'
      : 'تعذّرت قراءة الجلسات. بقيت السجلات دون إغلاق.';
  } finally {
    // Orphaned is an informational subset of skipped, never a write count.
    sample.skipped = sample.total - sample.synced - sample.closed;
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
  if (!devices.length) return totals;
  const last = await db.radacct.findFirst({
    where: { acctstoptime: null }, orderBy: { radacctid: 'desc' }, select: { radacctid: true },
  });
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(MAX_READERS, devices.length) }, async () => {
    while (next < devices.length) {
      const index = next++;
      routers[index] = await observeRouter(db, devices[index], targets, readActive, deadlineMs, last?.radacctid ?? 0n);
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
