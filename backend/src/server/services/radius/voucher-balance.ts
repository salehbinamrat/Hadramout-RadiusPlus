import type { PrismaClient } from '@prisma/client';
import { storedUsageDurationToSeconds } from '@/lib/radius-quota';
import { intersectRouterScope, type OperatorScope } from '@/server/auth/tenant-scope';
import { readVoucherUsageWithin } from './radacct-retention';

// Access follows the owning network. Permission to use a card at another NAS
// does not grant that network's staff permission to inspect the card.
export async function readVoucherBalance(db: PrismaClient, operator: OperatorScope, id: string) {
  const scope = intersectRouterScope(operator);
  if (!scope.allowed || operator.isDenied) return null;
  return db.$transaction(async tx => {
    const card = await tx.hotspotVoucher.findFirst({
      where: { id, ...scope.where },
      select: {
        id: true, code: true, status: true, firstLoginAt: true, expiresAt: true, cancelledAt: true,
        pausedAt: true, pauseFreeze: true, pauseDeadline: true,
        profile: { select: { usageQuota: true, usageDuration: true, usageDurationUnit: true } },
      },
    });
    if (!card || card.id !== id) return null;
    // Never attribute a subscriber's traffic to a conflicting voucher.
    if (await tx.pppoeUser.findUnique({ where: { username: card.code }, select: { id: true } })) return null;
    const snapshot = await readVoucherUsageWithin(tx, card.code);
    const { liveUsage, archivedUsage, sessionCount, activeSessionCount, inputCount,
      outputCount, durationCount, hasArchive } = snapshot;
    const uploaded = liveUsage.totalInputBytes + archivedUsage.archivedInputBytes;
    const downloaded = liveUsage.totalOutputBytes + archivedUsage.archivedOutputBytes;
    const used = uploaded + downloaded;
    const seconds = liveUsage.totalSessionTimeSeconds + archivedUsage.archivedSessionTime;
    const limit = card.profile.usageQuota;
    if (limit !== null && limit <= 0n) throw new Error('Invalid quota');
    const duration = storedUsageDurationToSeconds(card.profile.usageDuration, card.profile.usageDurationUnit);
    const frozen = !!card.pausedAt && card.pauseFreeze;
    const measured = hasArchive || inputCount > 0 || outputCount > 0;
    const timed = hasArchive || durationCount > 0;
    const unused = !card.firstLoginAt && sessionCount === 0 && !hasArchive;
    return {
      checkedAt: new Date().toISOString(),
      status: card.cancelledAt ? 'CANCELLED' : card.pausedAt ? (frozen ? 'FROZEN' : 'STOPPED') : card.status,
      expiresAt: frozen ? null : card.expiresAt?.toISOString() ?? null,
      frozenSeconds: frozen && card.pauseDeadline && card.pausedAt
        ? Math.max(0, Math.ceil((+card.pauseDeadline - +card.pausedAt) / 1000)) : null,
      sessionCount, activeSessionCount, hasArchive,
      partialBytes: inputCount < sessionCount || outputCount < sessionCount,
      partialTime: durationCount < sessionCount,
      uploadBytes: hasArchive || inputCount ? uploaded.toString() : null,
      downloadBytes: hasArchive || outputCount ? downloaded.toString() : null,
      usedBytes: measured ? used.toString() : null,
      limitBytes: limit?.toString() ?? null,
      remainingBytes: limit !== null && (measured || unused) ? (used < limit ? limit - used : 0n).toString() : null,
      usedSeconds: timed ? seconds : null,
      limitSeconds: duration,
      remainingSeconds: duration !== null && (timed || unused) ? Math.max(0, duration - seconds) : null,
    };
  }, { isolationLevel: 'RepeatableRead' });
}
