import type { Prisma, hotspotVoucher } from '@prisma/client';
import { prisma } from '@/server/db/client';
import { intersectRouterScope, type OperatorScope } from '@/server/auth/tenant-scope';
import { disconnectSessions, sessionFields } from './radius/verified-disconnect';
import { voucherCalendarDeadlineMs } from '@/lib/voucher-calendar-validity';
import { normalizeVoucherCreationMode } from '@/lib/voucher-creation-mode';
import { sendDisconnectRequest } from './radius/coa.service';
import { acquireCronLock, releaseCronLock, renewCronLock } from './cron-lock.service';
import { decideAccessRequest } from './agent-access-request';
import { voucherInputError } from './voucher-deletion';

const conflict = (message = 'تغيّرت حالة الكرت. حدّث القائمة ثم راجع العملية.') => voucherInputError(message, 'CONFLICT');
const leaseMs = 120_000;
type Actor = Pick<OperatorScope, 'userId' | 'username' | 'role'>;
type Tx = Prisma.TransactionClient;
type Send = typeof sendDisconnectRequest;

async function audit(tx: Tx, actor: Actor, id: string, action: string, reason: string, data: object) {
  await tx.activityLog.create({ data: {
    userId: actor.userId, username: actor.username, userRole: actor.role,
    module: 'voucher', action, description: reason, metadata: JSON.stringify({ voucherId: id, ...data }),
  } });
}

async function changeReject(tx: Tx, v: hotspotVoucher, resume: boolean) {
  const username = v.code;
  const usernameOnly = normalizeVoucherCreationMode(v.voucherType) === 'username_only';
  const rows = await tx.radcheck.findMany({ where: { username, attribute: 'Auth-Type' }, take: 2 });
  // Never adopt or clear an unrelated ban, including a NAS-specific one.
  const row = rows[0];
  if (rows.length > 1 || (row && (row.nas_identifier !== null || row.op !== ':=' || row.username !== username)))
    throw conflict('يوجد قرار دخول مستقل للكرت. راجع إعدادات RADIUS.');
  if (resume) {
    if (!row || row.id !== v.pauseCheckId || row.value !== 'Reject') throw conflict('تغيّر سبب المنع. راجع إعدادات RADIUS.');
    if (usernameOnly) await tx.radcheck.update({ where: { id: row.id }, data: { value: 'Accept' } });
    else await tx.radcheck.delete({ where: { id: row.id } });
    return null;
  }
  if (row && (!usernameOnly || row.value !== 'Accept')) throw conflict('الكرت موقوف مسبقًا بقرار مستقل.');
  if (row) return (await tx.radcheck.update({ where: { id: row.id }, data: { value: 'Reject' } })).id;
  return (await tx.radcheck.create({ data: { username, attribute: 'Auth-Type', op: ':=', value: 'Reject' } })).id;
}

const openSessions = (username: string) => ({ username, acctstoptime: null });
const expiryPageSize = 500;
const expiryLock = 'voucher_expiry_disconnect';

// The end of the scan is fixed. Each open row is visited at most once, even when an
// unacknowledged session stays open or the same voucher spans several pages.
export async function disconnectExpiredVoucherSessions(send: Send = sendDisconnectRequest) {
  const cutoff = new Date();
  const owner = await acquireCronLock(expiryLock, leaseMs);
  let disconnected = 0;
  if (!owner) return { disconnected };
  let renewedAt = cutoff.getTime();
  const ensureOwner = async () => {
    const now = Date.now();
    if (now - renewedAt < leaseMs / 3) return;
    if (!await renewCronLock(expiryLock, owner, leaseMs)) throw new Error('Voucher expiry lock lost');
    renewedAt = now;
  };
  try {
    const last = await prisma.radacct.findFirst({
      where: { acctstoptime: null }, orderBy: { radacctid: 'desc' }, select: { radacctid: true },
    });
    let cursor = 0n;
    while (last && cursor < last.radacctid) {
      await ensureOwner();
      const page = await prisma.radacct.findMany({
        where: { acctstoptime: null, radacctid: { gt: cursor, lte: last.radacctid } },
        orderBy: { radacctid: 'asc' }, take: expiryPageSize, select: sessionFields,
      });
      if (!page.length) break;
      cursor = page[page.length - 1].radacctid;
      const codes = [...new Set(page.map(row => row.username))];
      const candidates = await prisma.hotspotVoucher.findMany({
        where: { code: { in: codes }, pausedAt: null, OR: [{ status: 'EXPIRED' }, { expiresAt: { lte: cutoff } }] },
        select: { id: true, code: true, createdAt: true, routerId: true, status: true, expiresAt: true, updatedAt: true },
      });
      const byCode = new Map(candidates.map(v => [v.code, v]));
      for (const row of page) {
        const v = byCode.get(row.username);
        if (!v) continue;
        const identity = { id: v.id, code: v.code, routerId: v.routerId, createdAt: v.createdAt, pausedAt: null };
        const collision = () => prisma.pppoeUser.findUnique({ where: { username: v.code }, select: { id: true } });
        if (v.status !== 'EXPIRED') {
          await ensureOwner();
          if (await collision()) { byCode.delete(v.code); continue; }
          const expired = await prisma.hotspotVoucher.updateMany({
            where: { ...identity, updatedAt: v.updatedAt, expiresAt: { lte: cutoff } },
            data: { status: 'EXPIRED' },
          });
          if (!expired.count) { byCode.delete(v.code); continue; }
          v.status = 'EXPIRED';
        }
        disconnected += await disconnectSessions({ voucherId: v.id, username: v.code, routerId: v.routerId, createdAt: v.createdAt }, send, async () => {
          if (await collision()) return false;
          const current = await prisma.hotspotVoucher.findFirst({
            where: { ...identity, status: 'EXPIRED', expiresAt: v.expiresAt }, select: { code: true },
          });
          await ensureOwner();
          return current?.code === v.code;
        }, [row]);
      }
    }
    return { disconnected };
  } finally {
    await releaseCronLock(expiryLock, owner);
  }
}

async function disconnect(v: hotspotVoucher, actor: Actor, send: Send) {
  const token = v.pauseAttempt;
  if (!token) throw conflict();
  const live = openSessions(v.code);
  const acknowledged = new Set<bigint>();
  const confirmed = await disconnectSessions({ voucherId: v.id, username: v.code, routerId: v.routerId, createdAt: v.createdAt }, send, async () => Boolean(await prisma.hotspotVoucher.findFirst({
    where: { id: v.id, pauseAttempt: token, pausedAt: { not: null }, pauseLeaseUntil: { gt: new Date(Date.now() + 25000) } },
    select: { id: true },
  })), undefined, acknowledged);
  return prisma.$transaction(async tx => {
    // Serialize the final snapshot with the Stop callback. An ACK for a row
    // closed during transport cannot count towards another, still-open session.
    await tx.$queryRaw`SELECT id FROM hotspot_vouchers WHERE id=${v.id} FOR UPDATE`;
    const remaining = await tx.radacct.count({ where: live });
    const outstanding = remaining && acknowledged.size ? await tx.radacct.count({
      where: { ...live, radacctid: { notIn: [...acknowledged] } },
    }) : remaining;
    const disconnectState = remaining
      ? outstanding ? 'pending' : 'awaiting_stop'
      : confirmed ? 'confirmed' : 'idle';
    const changed = await tx.hotspotVoucher.updateMany({
      where: { id: v.id, pauseAttempt: token, pauseRevision: v.pauseRevision, pausedAt: { not: null } },
      data: { pauseAttempt: null, pauseLeaseUntil: null, disconnectState },
    });
    if (!changed.count) throw conflict();
    await audit(tx, actor, v.id, 'VOUCHER_DISCONNECT', 'نتيجة فصل جلسات الكرت', { confirmed, remaining, disconnectState, revision: v.pauseRevision });
    return { paused: true, revision: v.pauseRevision, disconnectState, confirmed, remaining, outstanding };
  });
}

export async function changeVoucherAccess(scope: OperatorScope, input: unknown, send: Send = sendDisconnectRequest) {
  const { id, action, revision, reason, requestId, reject, cancelAmount } = (input ?? {}) as Record<string, unknown>;
  if (typeof id !== 'string' || !id.trim() || id.length > 191 ||
      (action !== 'pause' && action !== 'stop' && action !== 'resume' && action !== 'retry') ||
      typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0 ||
      typeof reason !== 'string' || !reason.trim() || reason.length > 180)
    throw voucherInputError('حدد الكرت والإجراء والسبب.');
  const access = intersectRouterScope(scope, null, 'routerId');
  if (!access.allowed || scope.isDenied) throw voucherInputError('خارج نطاق الإدارة.', 'FORBIDDEN');
  const result = await prisma.$transaction(async tx => {
    // Serialize transitions, but never wait for the NAS inside the transaction.
    const found = await tx.hotspotVoucher.findFirst({ where: { id, ...access.where }, select: { id: true } });
    if (!found) throw voucherInputError('الكرت غير متاح ضمن نطاقك.', 'FORBIDDEN');
    const v = await tx.hotspotVoucher.findUniqueOrThrow({ where: { id }, include: { profile: true } });
    if (reject !== undefined && (typeof reject !== 'boolean' || requestId === undefined)) throw conflict();
    if (cancelAmount !== undefined && (requestId===undefined || reject || action!=='stop')) throw conflict();
    if (requestId !== undefined) {
      await decideAccessRequest(tx,requestId,v,action,revision,reject === true,scope.userId,cancelAmount);
      await audit(tx,scope,id,reject ? 'ACCESS_REJECTED' : 'ACCESS_APPROVED',reason.trim(),{requestId,revision,action,cancelAmount});
      if (reject) return {rejected:true as const};
    }
    if (v.pauseRevision !== revision) throw conflict();
    if (await tx.pppoeUser.findUnique({ where: { username: v.code }, select: { id: true } }))
      throw conflict('تعارض مع اسم اشتراك. لم يُغيّر الكرت.');
    const now = new Date();
    if (v.pauseLeaseUntil && v.pauseLeaseUntil > now) throw conflict('التحقق من الفصل قيد التنفيذ.');
    const where = { id, pauseRevision: revision, updatedAt: v.updatedAt, ...access.where };
    if (action === 'resume') {
      if (!v.pausedAt || v.cancelledAt || v.status === 'EXPIRED') throw conflict('الكرت غير معلّق أو منتهي الصلاحية.');
      if (await tx.radacct.count({ where: openSessions(v.code) })) throw conflict('توجد جلسة لم يتأكد فصلها. أعد محاولة الفصل أولًا.');
      const expiresAt = v.pauseFreeze && v.pauseDeadline
        ? new Date(now.getTime() + v.pauseDeadline.getTime() - v.pausedAt.getTime()) : v.expiresAt;
      if (expiresAt && expiresAt <= now) throw conflict('انتهت صلاحية الكرت أثناء الإيقاف.');
      await changeReject(tx, v, true);
      const changed = await tx.hotspotVoucher.updateMany({ where, data: {
        expiresAt, pausedAt: null, pauseDeadline: null, pauseFreeze: false, pauseCheckId: null,
        pauseRevision: { increment: 1 }, disconnectState: null, pauseAttempt: null, pauseLeaseUntil: null,
      } });
      if (changed.count !== 1) throw conflict();
      await audit(tx, scope, id, 'VOUCHER_RESUME', reason.trim(), { revision: revision + 1, expiresAt, pausedAt: v.pausedAt });
      return { resumed: true as const, expiresAt };
    }
    const lease = { pauseAttempt: crypto.randomUUID(), pauseLeaseUntil: new Date(now.getTime() + leaseMs), disconnectState: 'working' };
    if (action === 'retry') {
      if (!v.pausedAt) throw conflict();
      const claim = await tx.hotspotVoucher.updateMany({ where, data: lease });
      if (!claim.count) throw conflict();
      await audit(tx, scope, id, 'VOUCHER_RETRY_DISCONNECT', reason.trim(), { revision });
    } else {
      if (v.pausedAt || v.status === 'EXPIRED') throw conflict('الكرت موقوف أو منتهٍ مسبقًا.');
      const deadline = v.firstLoginAt && !v.expiresAt
        ? new Date(voucherCalendarDeadlineMs(now.getTime(), v.firstLoginAt.getTime(), null, v.profile.validityValue, v.profile.validityUnit))
        : v.expiresAt;
      if (deadline && deadline <= now) throw conflict('لا يمكن تعليق كرت انتهت صلاحيته.');
      const pauseCheckId = await changeReject(tx, v, false);
      const freeze = action === 'pause';
      const changed = await tx.hotspotVoucher.updateMany({ where, data: {
        ...(cancelAmount!==undefined && {cancelledAt:now}),
        pausedAt: now, pauseDeadline: deadline, pauseFreeze: freeze, pauseCheckId, pauseRevision: { increment: 1 },
        expiresAt: freeze ? null : deadline, ...lease,
      } });
      if (!changed.count) throw conflict();
      await audit(tx, scope, id, freeze ? 'VOUCHER_PAUSE' : 'VOUCHER_STOP', reason.trim(),
        { revision: revision + 1, pausedAt: now, deadline, freeze });
    }
    return { resumed: false as const, voucher: await tx.hotspotVoucher.findUniqueOrThrow({ where: { id } }) };
  }, { isolationLevel: 'Serializable', timeout: 10000 });
  if (result.rejected) return {rejected:true};
  if (result.resumed) return { paused: false, revision: revision + 1, expiresAt: result.expiresAt, remaining: 0, disconnectState: null };
  return disconnect(result.voucher, scope, send);
}

// An accounting Start can arrive after the administrator's first session scan.
export async function retryPausedSession(username: string) {
  const v = await prisma.hotspotVoucher.findUnique({ where: { code: username },
    select: { id: true, pausedAt: true, pauseRevision: true, pauseLeaseUntil: true } });
  if (!v?.pausedAt) return;
  if (v.pauseLeaseUntil && v.pauseLeaseUntil > new Date()) return;
  if (!await prisma.radacct.count({ where: openSessions(username) })) return;
  return changeVoucherAccess({ userId: 'system', username: 'RADIUS', role: 'SYSTEM', isGlobal: true,
    isDenied: false, allowedRouterIds: null, allowedAreaId: null }, {
    id: v.id, revision: v.pauseRevision, action: 'retry', reason: 'وصول محاسبة جلسة لكرت موقوف',
  });
}
