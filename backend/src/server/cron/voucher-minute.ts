import { Prisma } from '@prisma/client';
import { prisma } from '@/server/db/client';
import { acquireCronLock, releaseCronLock, startHeartbeat } from '@/server/services/cron-lock.service';
import { fetchAllVoucherStatusesFromMikrotik } from '@/server/services/mikrotik/hotspot-voucher.service';
import { syncVoucherStatusFromRadius } from '@/server/services/radius/hotspot-sync.service';

// The runner already owns a lock per job name. This separate lock also covers
// the five-minute alias, direct API calls and different backend processes.
const LOCK = 'hotspot_status_and_timeout';
const TTL = 3 * 60_000;
const BATCH = 500;

async function withVoucherSync<T>(work: (owner: string) => Promise<T>) {
  const owner = await acquireCronLock(LOCK, TTL);
  if (!owner) return null;
  let lost = false;
  const heartbeat = startHeartbeat(LOCK, owner, TTL, TTL / 3, () => { lost = true; });
  try {
    const result = await work(owner);
    if (lost) throw new Error('LOCK_LOST');
    return result;
  } finally {
    clearInterval(heartbeat);
    await releaseCronLock(LOCK, owner);
  }
}

async function syncStatus() {
  const mikrotik = await fetchAllVoucherStatusesFromMikrotik();
  const radius = await syncVoucherStatusFromRadius();
  return { mikrotik, radius };
}

export function runVoucherStatusSync() {
  return withVoucherSync(syncStatus);
}

type Card = { id: string; code: string; expiresAt: Date };
type Reply = { username: string; groupname: string; id: number | null; value: string | null; shared: bigint };

function counters() {
  return {
    timeoutScanned: 0, timeoutUpdated: 0, timeoutUnchanged: 0,
    timeoutMissing: 0, timeoutAmbiguous: 0, timeoutLate: 0,
  };
}

// This is the legacy calendar mirror. The authorize route recomputes the
// effective limit on each login, including shorter usage-duration quotas.
async function updateBatch(owner: string, after: string, ceiling: string) {
  return prisma.$transaction(async tx => {
    // Do not permit expiry/reclamation of the lease in the middle of a write.
    const lock = await tx.$queryRaw<unknown[]>`
      SELECT job_key FROM cron_lock WHERE job_key = ${LOCK}
        AND owner_token = ${owner} AND expires_at > ${new Date()} FOR UPDATE`;
    if (!lock.length) throw new Error('LOCK_LOST');

    const page = await tx.$queryRaw<Card[]>`
      SELECT id, code, expiresAt FROM hotspot_vouchers
      WHERE status = 'ACTIVE' AND expiresAt IS NOT NULL
        AND id > ${after} AND id <= ${ceiling}
      ORDER BY id LIMIT ${BATCH} FOR UPDATE`;
    if (!page.length) return null;

    // Membership is authoritative even after the profile has been renamed.
    // Lock the reply and competing memberships until the batch commits.
    const rows = await tx.$queryRaw<Reply[]>`
      SELECT u.username, u.groupname, r.id, r.value,
        EXISTS (SELECT 1 FROM radusergroup g
                WHERE g.groupname = u.groupname AND g.id <> u.id FOR UPDATE) AS shared
      FROM radusergroup u LEFT JOIN radgroupreply r ON r.groupname = u.groupname
        AND r.attribute = 'Session-Timeout'
      WHERE u.username IN (${Prisma.join(page.map(v => v.code))})
        AND u.nas_identifier IS NULL AND u.groupname LIKE 'hotspot-%' FOR UPDATE`;
    const replies = new Map<string, Reply | null>();
    for (const row of rows) {
      const suffix = '-' + row.username;
      if (!row.groupname.endsWith(suffix) || !/^hotspot-[a-z0-9]*$/.test(row.groupname.slice(0, -suffix.length))) continue;
      replies.set(row.username, row.shared || replies.has(row.username) ? null : row);
    }

    const stats = counters();
    const now = Date.now();
    const changes: Array<{ id: number; value: string }> = [];
    for (const card of page) {
      stats.timeoutScanned++;
      const ms = card.expiresAt.getTime() - now;
      if (ms <= 0) { stats.timeoutLate++; continue; }
      const reply = replies.get(card.code);
      if (reply === null) { stats.timeoutAmbiguous++; continue; }
      if (reply?.id == null) { stats.timeoutMissing++; continue; }
      const value = String(Math.max(1, Math.min(0xffffffff, Math.floor(ms / 1000))));
      if (reply.value === value) { stats.timeoutUnchanged++; continue; }
      changes.push({ id: reply.id, value });
    }
    if (changes.length) {
      const cases = changes.map(c => Prisma.sql`WHEN ${c.id} THEN ${c.value}`);
      stats.timeoutUpdated = await tx.$executeRaw`
        UPDATE radgroupreply SET value = CASE id ${Prisma.join(cases, ' ')} ELSE value END
        WHERE attribute = 'Session-Timeout' AND id IN (${Prisma.join(changes.map(c => c.id))})`;
      if (stats.timeoutUpdated !== changes.length) throw new Error('TIMEOUT_ROW_COUNT');
    }
    return { stats, cursor: page[page.length - 1].id };
  });
}

export async function runHotspotSync() {
  const start = Date.now();
  const stats = { ...counters(), timeoutChunks: 0 };
  const result = await withVoucherSync(async owner => {
    const { mikrotik, radius } = await syncStatus();
    const errors = [...radius.errors, ...mikrotik.results.flatMap(r => r.errors)];
    try {
      await prisma.$executeRaw`DELETE FROM radius_attempts WHERE created_at < UTC_TIMESTAMP(3) - INTERVAL 24 HOUR ORDER BY created_at LIMIT 5000`;
    } catch { errors.push('تعذّر تنظيف سجل محاولات المصادقة المنتهي'); }
    try {
      await prisma.$executeRaw`DELETE FROM cron_lock WHERE job_key LIKE 'card!_dc!_%' ESCAPE '!'
        AND expires_at <= UTC_TIMESTAMP(3) ORDER BY job_key LIMIT 5000`;
    } catch { errors.push('تعذّر تنظيف مهلات فصل الكروت المنتهية'); }
    const timeoutStart = Date.now();
    try {
      // A finite upper bound keeps inserts during a run for the next tick.
      const last = await prisma.hotspotVoucher.findFirst({
        where: { status: 'ACTIVE', expiresAt: { not: null } }, select: { id: true }, orderBy: { id: 'desc' },
      });
      let cursor = '';
      while (last && cursor !== last.id) {
        const batch = await updateBatch(owner, cursor, last.id);
        if (!batch) break;
        cursor = batch.cursor;
        // Count only committed writes, including when a later batch fails.
        for (const key of Object.keys(batch.stats) as Array<keyof typeof batch.stats>) stats[key] += batch.stats[key];
        stats.timeoutChunks++;
        if (batch.stats.timeoutScanned < BATCH) break;
      }
    } catch (error) {
      console.error('[hotspot_sync] Timeout batch aborted', error instanceof Error ? error.name : 'Error');
      errors.push('توقف تحديث المدة المتبقية للكروت قبل اكتمال الدفعات');
    }
    const timeoutDurationMs = Date.now() - timeoutStart;
    // A failed reporting query cannot undo prior activations or committed updates.
    let total: number | null = null;
    try {
      total = await prisma.hotspotVoucher.count({ where: { status: 'ACTIVE' } });
    } catch {
      errors.push('تعذّر حصر الكروت النشطة بعد المزامنة');
    }
    // Expiry is already applied by syncVoucherStatusFromRadius. An expired
    // voucher does not imply a disconnect or authorize synthetic accounting.
    return {
      expired: radius.expired, activated: radius.activated, total,
      expiredSessionsClosed: 0, syntheticCreated: 0, syntheticClosed: 0,
      mikrotikUpdated: mikrotik.results.reduce((sum, r) => sum + r.updated, 0),
      ...stats, timeoutDurationMs, errors,
      note: `تحديث المدة لعدد ${stats.timeoutUpdated}، ردود مفقودة ${stats.timeoutMissing}، مجموعات ملتبسة ${stats.timeoutAmbiguous}`,
    };
  });
  if (!result) return { skipped: true, note: 'مزامنة الكروت قيد التنفيذ', ...stats, errors: [] };
  return { ...result, skipped: false, durationMs: Date.now() - start };
}
