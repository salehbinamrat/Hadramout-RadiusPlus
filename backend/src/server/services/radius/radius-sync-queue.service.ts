import 'server-only';
import { createHash } from 'node:crypto';
import { prisma } from '@/server/db/client';
import { effectiveSubscriptionAccess } from './access-policy';
import {
  logRadiusSyncSuccess, logRadiusSyncFailure, logRadiusRetry, logRadiusDead, logRadiusBackpressure,
} from '@/server/services/monitoring.service';

const BACKOFF_SCHEDULE_MS = [1, 5, 15, 30, 60].map(minutes => minutes * 60_000);
const MAX_RETRIES = BACKOFF_SCHEDULE_MS.length;
const BACKPRESSURE_FAILURE_THRESHOLD = 5;
const BACKPRESSURE_DELAY_MS = 500;
const STALE_TARGET = 'تغير الحساب أو الراوتر، أو تعذر إثبات الملكية. راجع التعيين وأعد المزامنة من السجل الحالي.';
const UNSCOPED_DELETE = 'طلب حذف قديم بلا إثبات ملكية للراوتر. راجع السجلات يدويًا. لم تُحذف بيانات أو تُغلق جلسات.';
const FAILED_WRITE = 'تعذر تثبيت تغييرات RADIUS. راجع حالة قاعدة البيانات وأعد المحاولة.';

export class RadiusTargetChanged extends Error {
  constructor() { super(STALE_TARGET); }
}

type Snapshot = {
  username: string;
  routerId: string | null;
  updatedAt: Date;
  areaId?: string | null;
  repair?: { oldGroup: string; profileUpdatedAt: Date };
  router?: { updatedAt: Date } | null;
};
type Target = Snapshot & {
  id: string;
  areaId: string | null;
  router: { updatedAt: Date } | null;
};
type Claim = { id: string; lastAttemptAt: Date };

/**
 * The existing queue has no NAS column. Its opaque primary key binds one
 * retry to one subscriber/branch/router revision and deduplicates concurrent
 * submissions. Never derive the target from a username or the key alone.
 */
function retryId(user: Target) {
  const identity = [user.id, user.username, user.areaId, user.routerId, user.updatedAt, user.router?.updatedAt];
  return 'radius-v1-' + createHash('sha256').update(JSON.stringify(identity)).digest('hex');
}

export async function enqueueFailedSync(user: Target): Promise<boolean> {
  if (!user.routerId || !user.router) return false;
  const id = retryId(user);
  const row = await prisma.radiusSyncQueue.upsert({
    where: { id },
    create: {
      id, pppoeUserId: user.id, username: user.username, syncType: 'full', status: 'PENDING',
      retryCount: 0, maxRetries: MAX_RETRIES, lastError: FAILED_WRITE,
      nextRetryAt: new Date(Date.now() + BACKOFF_SCHEDULE_MS[0]),
    },
    // A second submission cannot steal a claim or erase a backoff/dead state.
    update: {},
    select: { status: true },
  });
  return ['PENDING', 'FAILED', 'SYNCING'].includes(row.status);
}

export async function getFailedSyncs(limit = 100) {
  const rows = await prisma.radiusSyncQueue.findMany({
    where: { status: { in: ['FAILED', 'DEAD'] } },
    orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
    take: limit,
    select: {
      id: true, updatedAt: true, username: true, pppoeUserId: true, syncType: true, status: true, retryCount: true,
      maxRetries: true, lastError: true, lastAttemptAt: true, nextRetryAt: true,
      failedAt: true, createdAt: true,
    },
  });
  const ids = [...new Set(rows.filter(row => row.syncType === 'full' && isBoundId(row.id)).map(row => row.pppoeUserId))];
  const users = ids.length ? await prisma.pppoeUser.findMany({
    where: { id: { in: ids } }, select: retryFields,
  }) : [];
  const byId = new Map(users.map(user => [user.id, user]));
  // Do not expose old synthetic IDs, user logins, voucher codes or raw errors.
  return rows.map(({ username, ...row }) => {
    const canRetry = row.syncType === 'full' && row.lastError !== STALE_TARGET &&
      matchesTarget(byId.get(row.pppoeUserId), row.id, username);
    return {
      ...row, canRetry, id: isBoundId(row.id) ? row.id : 'review-' + createHash('sha256').update(row.id ?? '').digest('hex'),
      pppoeUserId: row.syncType === 'full' && isBoundId(row.id) ? row.pppoeUserId : null,
      lastError: row.syncType === 'delete' ? UNSCOPED_DELETE : canRetry ? FAILED_WRITE : STALE_TARGET,
    };
  });
}

const isBoundId = (value: string) => /^radius-v1-[a-f0-9]{64}$/.test(value);
const retryFields = {
  id: true, username: true, routerId: true, areaId: true, updatedAt: true,
  router: { select: { updatedAt: true, isActive: true, authMode: true } },
} as const;

function matchesTarget(user: (Target & { router: { isActive: boolean; authMode: string } | null }) | undefined | null,
  id: string, username: string) {
  return !!user && !!user.routerId && !!user.router?.isActive && user.router.authMode === 'radius' &&
    retryId(user) === id && user.username === username;
}

export async function manualRetry(queueId: string, expectedRevision?: string): Promise<boolean> {
  if (!isBoundId(queueId)) return false;
  const row = await prisma.radiusSyncQueue.findUnique({ where: { id: queueId } });
  if (!row || row.id !== queueId || row.syncType !== 'full' || !['DEAD', 'FAILED'].includes(row.status) ||
      row.lastError === STALE_TARGET || (expectedRevision !== undefined && row.updatedAt.toISOString() !== expectedRevision)) return false;
  const user = await prisma.pppoeUser.findUnique({ where: { id: row.pppoeUserId }, select: retryFields });
  if (!matchesTarget(user, row.id, row.username)) return false;
  const reset = await prisma.radiusSyncQueue.updateMany({
    where: { id: row.id, status: row.status, updatedAt: row.updatedAt },
    data: { status: 'PENDING', retryCount: 0, nextRetryAt: new Date(), failedAt: null, lastError: null },
  });
  return reset.count === 1;
}

/** Only this transaction owns the credential change and the worker's acknowledgement. */
export async function syncSingleUserToRadius(pppoeUserId: string, expected?: Snapshot, claim?: Claim) {
  return prisma.$transaction(async tx => {
    // Lock the assignment and NAS before reading credentials. A role change,
    // transfer or suspension that won the race must be reflected in this read.
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT u.id FROM pppoe_users u JOIN nas n ON n.id = u.routerId
      WHERE u.id = ${pppoeUserId} FOR UPDATE`;
    if (locked.length !== 1 || locked[0].id !== pppoeUserId) throw new RadiusTargetChanged();
    const user = await tx.pppoeUser.findUnique({
      where: { id: pppoeUserId },
      select: {
        id: true, username: true, areaId: true, routerId: true, updatedAt: true,
        router: { select: { id: true, authMode: true, isActive: true, updatedAt: true } },
        connectionType: true, approvalStatus: true, status: true, autoIsolationEnabled: true, expiredAt: true,
        password: true, ipAddress: true, profile: { select: { groupName: true, updatedAt: true } },
      },
    });
    if (!user || user.id !== pppoeUserId || !user.routerId || user.router?.id !== user.routerId ||
        !user.router.isActive || user.router.authMode !== 'radius' || user.connectionType !== 'PPPOE' ||
        (user.approvalStatus !== null && user.approvalStatus !== 'approved') ||
        !['active', 'isolated', 'stop', 'blocked'].includes(user.status) ||
        (claim && retryId(user) !== claim.id) ||
        (expected && (expected.username !== user.username || expected.routerId !== user.routerId ||
          +expected.updatedAt !== +user.updatedAt || (expected.areaId !== undefined && expected.areaId !== user.areaId) ||
          (expected.router && +expected.router.updatedAt !== +user.router.updatedAt)))) {
      throw new RadiusTargetChanged();
    }
    const { username, routerId: nas } = user;
    const access = await effectiveSubscriptionAccess(tx, user, new Date());
    const groupname = access === 'isolation' ? 'isolir' : user.profile?.groupName;
    if (access !== 'reject' && (!groupname || !user.password)) throw new RadiusTargetChanged();

    if (expected?.repair) {
      // A daily repair must not replace an administrator's newer group change.
      const rows = await tx.$queryRaw<Array<{ groupname: string }>>`
        SELECT groupname FROM radusergroup WHERE username = ${username}
          AND nas_identifier = ${nas} FOR UPDATE`;
      if (access !== 'ordinary' || !user.profile || +user.profile.updatedAt !== +expected.repair.profileUpdatedAt ||
          rows.length !== 1 || rows[0].groupname !== expected.repair.oldGroup) throw new RadiusTargetChanged();
    }
    const revision = await tx.pppoeUser.update({
      where: { id: user.id, updatedAt: user.updatedAt, routerId: nas },
      data: { syncedToRadius: true, lastSyncAt: new Date() },
      select: { updatedAt: true },
    });
    // Keep independent Auth-Type Reject, NAS restrictions and reply attributes.
    await tx.radcheck.deleteMany({ where: { username, nas_identifier: nas, attribute: 'Cleartext-Password' } });
    await tx.radusergroup.deleteMany({ where: { username, nas_identifier: nas } });
    await tx.radreply.deleteMany({ where: { username, nas_identifier: nas, attribute: 'Framed-IP-Address' } });
    if (access !== 'reject' && groupname) {
      await tx.radcheck.create({ data: {
        username, nas_identifier: nas, attribute: 'Cleartext-Password', op: ':=', value: user.password,
      } });
      await tx.radusergroup.create({ data: { username, nas_identifier: nas, groupname, priority: 1 } });
      if (access === 'ordinary' && user.ipAddress) await tx.radreply.create({ data: {
        username, nas_identifier: nas, attribute: 'Framed-IP-Address', op: ':=', value: user.ipAddress,
      } });
    }
    if (claim) {
      const done = await tx.radiusSyncQueue.updateMany({
        where: { ...claim, status: 'SYNCING', username, pppoeUserId: user.id, syncType: 'full' },
        data: { status: 'SYNCED', completedAt: new Date(), lastError: null, nextRetryAt: null },
      });
      if (done.count !== 1) throw new RadiusTargetChanged();
    }
    return { nas, updatedAt: revision.updatedAt, access, groupname };
  });
}

/** Claim due work once. Only a matching claim may finish or schedule a retry. */
export async function processRetryQueue(batchSize = 50) {
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 500) throw Error('Invalid batch size');
  const now = new Date();
  // An interrupted worker cannot have committed a RADIUS write separately from
  // its acknowledgement. A late worker must still pass the claim check above.
  await prisma.radiusSyncQueue.updateMany({
    where: { status: 'SYNCING', lastAttemptAt: null },
    data: { status: 'DEAD', nextRetryAt: null, failedAt: now, lastError: STALE_TARGET },
  });
  await prisma.radiusSyncQueue.updateMany({
    where: { status: 'SYNCING', lastAttemptAt: { lt: new Date(+now - 15 * 60_000) } },
    data: { status: 'FAILED', nextRetryAt: now, lastError: FAILED_WRITE },
  });
  const entries = await prisma.radiusSyncQueue.findMany({
    where: { status: { in: ['PENDING', 'FAILED'] }, nextRetryAt: { lte: now } },
    orderBy: [{ nextRetryAt: 'asc' }, { id: 'asc' }],
    take: batchSize,
    select: { id: true, pppoeUserId: true, syncType: true,
      updatedAt: true, retryCount: true, maxRetries: true },
  });
  let succeeded = 0, failed = 0, dead = 0, consecutiveFailures = 0;
  let paused = false;
  for (const [index, entry] of entries.entries()) {
    if (consecutiveFailures >= BACKPRESSURE_FAILURE_THRESHOLD) {
      logRadiusBackpressure(consecutiveFailures, entries.length - index);
      paused = true;
      break;
    }
    const claim = { id: entry.id, lastAttemptAt: new Date() };
    const claimed = await prisma.radiusSyncQueue.updateMany({
      where: { id: entry.id, status: { in: ['PENDING', 'FAILED'] }, updatedAt: entry.updatedAt, nextRetryAt: { lte: now } },
      data: { status: 'SYNCING', lastAttemptAt: claim.lastAttemptAt },
    });
    if (claimed.count !== 1) continue;
    try {
      // Legacy delete jobs only carry a username. Never delete credentials or
      // close accounting rows without a positive, scoped ownership record.
      if (entry.syncType !== 'full' || !entry.id.startsWith('radius-v1-')) throw new RadiusTargetChanged();
      const { nas } = await syncSingleUserToRadius(entry.pppoeUserId, undefined, claim);
      succeeded++;
      consecutiveFailures = 0;
      logRadiusSyncSuccess(entry.id, nas);
    } catch (error) {
      const changed = error instanceof RadiusTargetChanged;
      const reason = entry.syncType === 'delete' ? UNSCOPED_DELETE : changed ? STALE_TARGET : FAILED_WRITE;
      const count = entry.retryCount + 1;
      const terminal = changed || count >= entry.maxRetries;
      const next = new Date(Date.now() + BACKOFF_SCHEDULE_MS[Math.min(count, MAX_RETRIES - 1)]);
      const result = await prisma.radiusSyncQueue.updateMany({
        where: { ...claim, status: 'SYNCING' },
        data: { status: terminal ? 'DEAD' : 'FAILED', retryCount: count, lastError: reason,
          failedAt: terminal ? new Date() : null, nextRetryAt: terminal ? null : next },
      });
      if (result.count !== 1) continue;
      if (!changed) consecutiveFailures++;
      logRadiusSyncFailure(entry.id, reason);
      if (terminal) {
        dead++;
        logRadiusDead(entry.id, count, reason);
        const { sendDeadTaskAlert } = await import('../notifications/alert.service');
        await sendDeadTaskAlert({ taskType: 'radius_sync', taskId: entry.id, operation: entry.syncType,
          retryCount: count, maxRetries: entry.maxRetries, error: reason }).catch(() => {});
      } else {
        failed++;
        logRadiusRetry(entry.id, count, next.toISOString());
      }
    }
    if (index < entries.length - 1) await new Promise(resolve => setTimeout(resolve, BACKPRESSURE_DELAY_MS));
  }
  return { processed: succeeded + failed + dead, succeeded, failed, dead, paused };
}
