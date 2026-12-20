import 'server-only';
import { prisma } from '@/server/db/client';
import { Prisma } from '@prisma/client';

/**
 * External Task Outbox Service
 *
 * Transactional outbox pattern: external side effects are recorded in the
 * same DB transaction as the main operation, then processed asynchronously.
 *
 * State machine:
 *   PENDING → PROCESSING → SUCCESS (done)
 *   PENDING → PROCESSING → PENDING (transient failure with backoff)
 *   PENDING → PROCESSING → FAILED (unverified target, requires review)
 *   PENDING → PROCESSING → FAILED → DEAD (max retries exceeded)
 *
 * Idempotency:
 *   - Unique constraint on (entityType, entityId, operation)
 *   - enqueueTask() preserves a single row and never resets an active claim.
 *   - Completion and failure are conditional on the worker's claim timestamp.
 *   - The worker checks current entity state before applying side effects.
 */

const BACKOFF_SCHEDULE_MS = [
  30 * 1000,       // 30 seconds
  2 * 60 * 1000,   // 2 minutes
  5 * 60 * 1000,   // 5 minutes
  15 * 60 * 1000,  // 15 minutes
  30 * 60 * 1000,  // 30 minutes
];

const MAX_RETRIES = BACKOFF_SCHEDULE_MS.length;

export type TaskOperation =
  | 'payment_activate'
  | 'payment_first'
  | 'payment_first_wa'
  | 'payment_first_email'
  | 'payment_wa'
  | 'payment_push'
  | 'payment_topup'
  | 'payment_topup_email'
  | 'payment_email'
  | 'sync_radius'
  | 'sync_mikrotik_create'
  | 'sync_mikrotik_update'
  | 'sync_mikrotik_delete'
  | 'sync_mikrotik_arp_create'
  | 'sync_mikrotik_arp_update'
  | 'sync_mikrotik_arp_delete'
  | 'sync_mikrotik_hotspot_create'
  | 'sync_mikrotik_hotspot_update'
  | 'sync_mikrotik_hotspot_delete'
  | 'send_wa'
  | 'send_email'
  | 'coa_disconnect'
  | 'reload_radius';

export type TaskStatus = 'PENDING' | 'PROCESSING' | 'SUCCESS' | 'FAILED' | 'DEAD';

export interface ExternalTaskPayload {
  [key: string]: unknown;
}

type OriginalOwner = { username: string; routerId: string | null; createdAt: Date };
type ExpectedOwner = {
  username: string; routerId: string | null; areaId: string | null; updatedAt: Date;
};

/** Snapshot only the open sessions of the original NAS in the transaction
 * changing the account. Never discover new sessions on a later retry. */
export async function snapshotDisconnect(
  tx: Prisma.TransactionClient,
  original: OriginalOwner,
  expected: ExpectedOwner | null,
): Promise<ExternalTaskPayload> {
  const { username, routerId, createdAt } = original;
  const target = { username, routerId, createdAt: createdAt.toISOString(),
    expected: expected && { username: expected.username, routerId: expected.routerId, areaId: expected.areaId,
      updatedAt: expected.updatedAt.toISOString() } };
  const router = routerId ? await tx.router.findUnique({
    where: { id: routerId }, select: { id: true, updatedAt: true, nasname: true, ipAddress: true, authMode: true },
  }) : null;
  const rows = await tx.radacct.findMany({
    where: { username, acctstoptime: null,
      ...(router && { nasipaddress: { in: [router.nasname, router.ipAddress].filter(Boolean) } }) },
    select: { radacctid: true, acctuniqueid: true, acctsessionid: true, username: true, nasipaddress: true,
      acctstarttime: true, framedipaddress: true },
    orderBy: { radacctid: 'asc' }, take: 33,
  });
  if (!rows.length) return { ...target, sessions: [] };
  if (!router || router.id !== routerId || router.authMode !== 'radius' || rows.length > 32 ||
      rows.some(row => !row.acctstarttime || row.acctstarttime < createdAt || row.username !== username)) {
    return { ...target, requiresReview: true };
  }
  return { ...target, routerRevision: router.updatedAt.toISOString(),
    sessions: rows.map(row => ({ ...row, radacctid: String(row.radacctid), acctstarttime: row.acctstarttime!.toISOString() })) };
}

// The unique task key belongs to the subscriber, not to a specific NAS. A
// subsequent move or deletion may capture no sessions on the new NAS. Never
// carry old sessions into a new command, or silently discard an unresolved one.
function supersededDisconnect(previous: Prisma.JsonValue, next: ExternalTaskPayload) {
  const old: Prisma.JsonObject = previous && typeof previous === 'object' && !Array.isArray(previous) ? previous : {};
  const sameTarget = old.username === next.username && old.routerId === next.routerId &&
    old.routerRevision === next.routerRevision && old.createdAt === next.createdAt;
  const sessions = Array.isArray(old.sessions) ? old.sessions : null;
  const replacement = Array.isArray(next.sessions) ? next.sessions : [];
  if (old.requiresReview && sameTarget && next.requiresReview) return null;
  if (!old.requiresReview && sessions) {
    if (!sessions.length) return null;
    const fields = ['radacctid', 'acctuniqueid', 'acctsessionid', 'username', 'nasipaddress', 'acctstarttime', 'framedipaddress'];
    const covered = sameTarget && sessions.length <= 32 && sessions.every(row => {
      if (!row || typeof row !== 'object' || Array.isArray(row)) return false;
      return replacement.some(candidate => candidate && fields.every(field => candidate[field] === row[field]));
    });
    if (covered) return null;
  }

  // Keep only internal references. The review cannot be used as a CoA payload.
  const radacctIds = (sessions ?? []).slice(0, 32).flatMap(row =>
    row && typeof row === 'object' && !Array.isArray(row) &&
      typeof row.radacctid === 'string' && /^\d{1,20}$/.test(row.radacctid) ? [row.radacctid] : []);
  return { routerId: typeof old.routerId === 'string' ? old.routerId : null, radacctIds };
}

/**
 * Enqueue an external task. Uses upsert to enforce idempotency:
 * if a task for the same (entityType, entityId, operation) already exists,
 * it resets to PENDING only when no worker currently owns the task.
 * A concurrent update of a PROCESSING task is rejected so the enclosing transaction can roll back.
 * This ensures re-enqueue after state changes (e.g. authMode change, connectionType change)
 * actually triggers a new sync, not silently skipped.
 */
export async function enqueueTask(
  tx: Prisma.TransactionClient | typeof prisma,
  entityType: string,
  entityId: string,
  operation: TaskOperation,
  payload: ExternalTaskPayload
): Promise<void> {
  const disconnect = entityType === 'pppoe_user' && operation === 'coa_disconnect';
  if (disconnect && '$transaction' in tx && typeof tx.$transaction === 'function') {
    return tx.$transaction(inner => enqueueTask(inner, entityType, entityId, operation, payload));
  }
  if (entityType === 'pppoe_user' && operation.startsWith('sync_mikrotik_') &&
      typeof payload.routerId === 'string' && !payload.routerRevision) {
    const router = await tx.router.findUnique({ where: { id: payload.routerId }, select: { id: true, updatedAt: true } });
    if (!router || router.id !== payload.routerId) throw new Error('Device target changed');
    payload = { ...payload, routerRevision: router.updatedAt.toISOString() };
  }
  const id = `${entityType}:${entityId}:${operation}`;
  const now = new Date();
  const nextRetryAt = new Date(now.getTime() + BACKOFF_SCHEDULE_MS[0]);

  const { status, payload: previous, updatedAt } = await (tx as typeof prisma).externalTask.upsert({
    where: { id },
    create: {
      id,
      entityType,
      entityId,
      operation,
      status: 'PENDING',
      retryCount: 0,
      maxRetries: MAX_RETRIES,
      payload: payload as any,
      nextRetryAt,
    },
    update: {},
    select: { status: true, payload: true, updatedAt: true },
  });
  const reset = await tx.externalTask.updateMany({
    where: { id, status: { not: 'PROCESSING' }, ...(disconnect && { updatedAt }) },
    data: {
      status: 'PENDING',
      retryCount: 0,
      payload: payload as any,
      lastError: null,
      nextRetryAt,
      failedAt: null,
      completedAt: null,
      lastAttemptAt: null,
      result: null,
    },
  });
  if (reset.count !== 1) throw Object.assign(new Error('External task is currently processing; retry the transaction'), { code: 'EXTERNAL_TASK_BUSY' });
  if (disconnect && status !== 'SUCCESS') {
    const review = supersededDisconnect(previous, payload);
    if (review) await tx.externalTask.create({
      data: {
        entityType: 'disconnect_review', entityId: crypto.randomUUID(), operation,
        status: 'FAILED', maxRetries: 0, retryCount: 0, failedAt: now, nextRetryAt: null,
        lastError: 'DISCONNECT_SUPERSEDED', payload: { ownerId: entityId, ...review },
      },
    });
  }
}

/**
 * Claim a task for processing (atomic conditional update).
 * Only one worker can claim a PENDING task at a time.
 */
export async function claimTask(
  tx: Prisma.TransactionClient | typeof prisma,
  candidateId?: string,
): Promise<{ id: string; entityType: string; entityId: string; operation: string; payload: any; retryCount: number; claimAt: Date; createdAt: Date } | null> {
  const now = new Date();
  const task = candidateId ? { id: candidateId } : await tx.externalTask.findFirst({
    where: dueWhere(now),
    orderBy: [{ nextRetryAt: 'asc' }, { id: 'asc' }],
    select: { id: true },
  });
  if (!task) return null;

  // Atomic conditional claim: PENDING → PROCESSING
  const claimResult = await (tx as typeof prisma).externalTask.updateMany({
    where: { id: task.id, ...dueWhere(now) },
    data: {
      status: 'PROCESSING',
      lastAttemptAt: now,
    },
  });

  if (claimResult.count === 0) {
    // Another worker claimed it — skip
    return null;
  }

  // Re-read after claiming: a concurrent enqueue may have changed the payload before the claim.
  const owned = await tx.externalTask.findFirst({ where: { id: task.id, status: 'PROCESSING', lastAttemptAt: now } });
  if (!owned) return null;
  return {
    id: owned.id,
    entityType: owned.entityType,
    entityId: owned.entityId,
    operation: owned.operation,
    payload: owned.payload,
    retryCount: owned.retryCount,
    claimAt: now,
    createdAt: owned.createdAt,
  };
}

/**
 * Mark a task as successfully completed.
 */
export async function markTaskSuccess(taskId: string, claimAt: Date, result?: string): Promise<boolean> {
  const updated = await prisma.externalTask.updateMany({
    where: { id: taskId, status: 'PROCESSING', lastAttemptAt: claimAt },
    data: {
      status: 'SUCCESS',
      result: result?.slice(0, 2000) || null,
      lastError: null,
      completedAt: new Date(),
      nextRetryAt: null,
    },
  });
  return updated.count === 1;
}

/** A stale identity cannot be repaired by repeatedly issuing a command. */
export async function markTaskForReview(id: string, claimAt: Date | null, reason: string): Promise<boolean> {
  const updated = await prisma.externalTask.updateMany({
    where: { id, entityType: 'pppoe_user', status: 'PROCESSING', lastAttemptAt: claimAt },
    data: { status: 'FAILED', lastError: reason, failedAt: new Date(), nextRetryAt: null },
  });
  return updated.count === 1;
}

/**
 * Mark a task as failed. Schedules retry with exponential backoff
 * or marks as DEAD if max retries exceeded.
 */
export async function markTaskFailed(taskId: string, claimAt: Date, error: string): Promise<boolean> {
  const task = await prisma.externalTask.findFirst({ where: { id: taskId, status: 'PROCESSING', lastAttemptAt: claimAt } });
  if (!task) return false;

  const nextRetryCount = task.retryCount + 1;
  const backoffIdx = Math.min(task.retryCount, BACKOFF_SCHEDULE_MS.length - 1);
  const nextRetryAt = new Date(Date.now() + BACKOFF_SCHEDULE_MS[backoffIdx]);
  const isDead = nextRetryCount >= task.maxRetries;

  const updated = await prisma.externalTask.updateMany({
    where: { id: taskId, status: 'PROCESSING', lastAttemptAt: claimAt },
    data: {
      status: isDead ? 'DEAD' : 'PENDING', // Reset to PENDING for retry, or DEAD
      retryCount: nextRetryCount,
      lastError: error.slice(0, 2000),
      nextRetryAt: isDead ? null : nextRetryAt,
      failedAt: isDead ? new Date() : null,
    },
  });

  if (updated.count !== 1) return false;

  // Send Telegram alert when task goes DEAD (best-effort)
  if (isDead) {
    const { sendDeadTaskAlert } = await import('./notifications/alert.service');
    await sendDeadTaskAlert({
      taskType: 'external_task',
      taskId: task.id,
      entityType: task.entityType,
      entityId: task.entityId,
      operation: task.operation,
      retryCount: nextRetryCount,
      maxRetries: task.maxRetries,
      error,
    }).catch(() => {}); // never throw from alert
  }
  return true;
}

function dueWhere(now: Date): Prisma.externalTaskWhereInput {
  return {
    status: 'PENDING',
    NOT: { entityType: { in: ['local_cleanup', 'disconnect_review'] } },
    OR: [{ entityType: 'invoice', operation: { startsWith: 'payment_' }, nextRetryAt: null }, { nextRetryAt: { lte: now } }],
  };
}

// A payment notification must never announce activation before its task finishes.
// Waiting for the activation is not a failed delivery attempt.
export async function deferPaymentNotice(id: string, claimAt: Date): Promise<boolean> {
  const updated = await prisma.externalTask.updateMany({
    where: { id, entityType: 'invoice', status: 'PROCESSING', lastAttemptAt: claimAt },
    data: { status: 'PENDING', nextRetryAt: new Date(Date.now() + 60_000) },
  });
  return updated.count === 1;
}

// A worker may disappear after claiming a payment task. Reclaim using the old
// claim timestamp so an old worker cannot complete another worker's attempt.
// Only apply this policy to payment operations. The older queue contains
// unrelated operations with different side effects and timeouts.
export async function recoverStalePaymentClaims(): Promise<number> {
  const expired = await prisma.externalTask.findMany({
    where: {
      entityType: 'invoice', operation: { startsWith: 'payment_' },
      status: 'PROCESSING', lastAttemptAt: { lt: new Date(Date.now() - 10 * 60_000) },
    },
    orderBy: { lastAttemptAt: 'asc' }, take: 20,
    select: { id: true, lastAttemptAt: true },
  });
  let recovered = 0;
  for (const task of expired) {
    if (task.lastAttemptAt && await markTaskFailed(task.id, task.lastAttemptAt, 'PAYMENT_WORKER_INTERRUPTED')) recovered++;
  }
  return recovered;
}

// Replay only guarded, idempotent device commands after a worker crash.
// Notifications do not provide an exactly-once delivery guarantee.
export async function recoverStaleDeviceClaims(): Promise<number> {
  const expired = await prisma.externalTask.findMany({
    where: {
      entityType: 'pppoe_user', status: 'PROCESSING',
      OR: [{ lastAttemptAt: null }, { lastAttemptAt: { lt: new Date(Date.now() - 10 * 60_000) } }],
    },
    orderBy: { lastAttemptAt: 'asc' }, take: 20,
    select: { id: true, operation: true, lastAttemptAt: true, maxRetries: true },
  });
  let recovered = 0;
  for (const row of expired) {
    if (row.lastAttemptAt && row.maxRetries > 0 && guardedDeviceOperation(row.operation)) {
      if (await markTaskFailed(row.id, row.lastAttemptAt, 'DEVICE_WORKER_INTERRUPTED')) recovered++;
    } else if (await markTaskForReview(row.id, row.lastAttemptAt, 'UNCONFIRMED_WORKER_INTERRUPTED')) {
      recovered++;
    }
  }
  return recovered;
}

/**
 * Get pending tasks that are due for processing.
 */
export async function getDueTasks(limit = 10, activationOnly = false): Promise<Array<{ id: string; entityType: string; entityId: string; operation: string }>> {
  const now = new Date();
  return prisma.externalTask.findMany({
    where: { ...dueWhere(now), ...(activationOnly && { entityType: 'invoice', operation: 'payment_activate' }) },
    orderBy: [{ nextRetryAt: 'asc' }, { id: 'asc' }],
    take: limit,
    select: { id: true, entityType: true, entityId: true, operation: true },
  });
}

/** Local device cleanup requires independent verification after a transfer.
 * A new review ID preserves earlier moves and never displaces a claimed job. */
export async function recordLocalCleanup(
  tx: Prisma.TransactionClient,
  previous: { id: string; routerId: string | null; connectionType: string; updatedAt: Date },
  operation: 'sync_mikrotik_delete' | 'sync_mikrotik_hotspot_delete' | 'sync_mikrotik_arp_delete',
) {
  if (!previous.routerId) return;
  await tx.externalTask.create({
    data: {
      entityType: 'local_cleanup', entityId: crypto.randomUUID(), operation,
      status: 'FAILED', maxRetries: 0, retryCount: 0, failedAt: new Date(), nextRetryAt: null,
      lastError: 'LOCAL_CLEANUP_REVIEW',
      payload: { ownerId: previous.id, routerId: previous.routerId,
        revision: previous.updatedAt.toISOString(), connectionType: previous.connectionType },
    },
  });
}

// FAILED denotes a review hold. Never replay deletions or messages that may
// already have been delivered. Only guarded, idempotent commands are eligible.
function canRetryTask(row: { status: string; entityType: string; operation: string; maxRetries: number }) {
  if (row.status !== 'DEAD' || row.maxRetries < 1) return false;
  if (row.entityType === 'invoice') return row.operation === 'payment_activate';
  return row.entityType === 'pppoe_user' && guardedDeviceOperation(row.operation);
}

function guardedDeviceOperation(operation: string) {
  return [
    'sync_radius', 'sync_mikrotik_create', 'sync_mikrotik_update',
    'sync_mikrotik_arp_create', 'sync_mikrotik_arp_update',
    'sync_mikrotik_hotspot_create', 'sync_mikrotik_hotspot_update', 'coa_disconnect',
  ].includes(operation);
}

// A v1 snapshot is a prerequisite for resubmission. The consumer still
// checks current ownership, scope, provider and session before any write.
function hasRetryEvidence(row: { operation: string; entityId: string }, payload: Prisma.JsonValue | undefined) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
  if (row.operation === 'payment_activate') return true; // payment worker verifies the full settlement snapshot
  if (typeof payload.routerId !== 'string' || !payload.routerId ||
      typeof payload.routerRevision !== 'string' || !Number.isFinite(Date.parse(payload.routerRevision))) return false;
  if (row.operation === 'coa_disconnect') {
    return payload.expected !== undefined && Array.isArray(payload.sessions) && payload.sessions.length > 0 &&
      payload.sessions.length <= 32 && typeof payload.username === 'string' && !!payload.username;
  }
  if (row.operation.startsWith('sync_mikrotik_arp_')) return typeof payload.ipAddress === 'string' && !!payload.ipAddress;
  if (row.operation === 'sync_radius' && payload.pppoeUserId !== row.entityId) return false;
  return typeof payload.username === 'string' && !!payload.username;
}

export async function getFailedTasks(limit = 100) {
  const rows = await prisma.externalTask.findMany({
    where: { status: { in: ['FAILED', 'DEAD'] } },
    orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], take: limit,
    select: {
      id: true, entityType: true, entityId: true, operation: true, status: true,
      retryCount: true, maxRetries: true, lastAttemptAt: true, nextRetryAt: true,
      failedAt: true, createdAt: true, updatedAt: true,
    },
  });
  // Inspect only the bounded set of candidates. Do not return payloads,
  // usernames, provider errors or unverified historical task details.
  const ids = rows.filter(row => row.entityType === 'local_cleanup' || row.entityType === 'disconnect_review' || canRetryTask(row)).map(row => row.id);
  const records = ids.length ? await prisma.externalTask.findMany({
    where: { id: { in: ids }, status: { in: ['FAILED', 'DEAD'] } },
    select: { id: true, updatedAt: true, payload: true },
  }) : [];
  const reviews = new Map(records.map(row => [row.id, row]));
  return rows.map(row => {
    const detail = reviews.get(row.id);
    const data = detail && +detail.updatedAt === +row.updatedAt ? detail.payload : null;
    const canRetry = canRetryTask(row) && hasRetryEvidence(row, data);
    if (row.entityType === 'local_cleanup' || row.entityType === 'disconnect_review') {
      const details: Prisma.JsonObject = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
      return { ...row, canRetry: false,
        entityId: typeof details.ownerId === 'string' ? details.ownerId : null,
        routerId: typeof details.routerId === 'string' ? details.routerId : null,
        lastError: row.entityType === 'disconnect_review'
          ? 'لم يتأكد فصل الجلسات السابقة. تحقّق من سجل الجلسات على الراوتر الأصلي.'
          : 'لم يتأكد الحذف المحلي. تحقّق من معرّف المالك على الراوتر السابق قبل أي تنظيف يدوي.' };
    }
    return { ...row, canRetry, lastError: canRetry
      ? 'تعذر تأكيد التنفيذ. يمكن طلب إعادة المحاولة مع التحقق من الهدف.'
      : 'تحتاج المهمة إلى مراجعة. لا يُسمح بإعادة إرسالها من السجل القديم.' };
  });
}

/** The worker verifies the current assignment again before any side effect. */
export async function manualRetryTask(taskId: string, expectedRevision?: string): Promise<boolean> {
  const row = await prisma.externalTask.findFirst({
    where: { id: taskId, status: 'DEAD' },
    select: { id: true, entityType: true, entityId: true, operation: true, status: true,
      maxRetries: true, updatedAt: true, payload: true },
  });
  if (!row || row.id !== taskId || !canRetryTask(row) || !hasRetryEvidence(row, row.payload) ||
      (expectedRevision !== undefined && row.updatedAt.toISOString() !== expectedRevision)) return false;
  const updated = await prisma.externalTask.updateMany({
    where: { id: row.id, status: 'DEAD', updatedAt: row.updatedAt, entityType: row.entityType,
      entityId: row.entityId, operation: row.operation },
    data: {
      status: 'PENDING',
      retryCount: 0,
      nextRetryAt: new Date(),
      failedAt: null,
      lastError: null,
      lastAttemptAt: null,
      completedAt: null,
      result: null,
    },
  });
  return updated.count === 1;
}

/**
 * Get task statistics for monitoring.
 */
export async function getTaskStats() {
  const [pending, processing, success, failed, dead] = await Promise.all([
    prisma.externalTask.count({ where: { status: 'PENDING' } }),
    prisma.externalTask.count({ where: { status: 'PROCESSING' } }),
    prisma.externalTask.count({ where: { status: 'SUCCESS' } }),
    prisma.externalTask.count({ where: { status: 'FAILED' } }),
    prisma.externalTask.count({ where: { status: 'DEAD' } }),
  ]);

  return { pending, processing, success, failed, dead, total: pending + processing + success + failed + dead };
}
