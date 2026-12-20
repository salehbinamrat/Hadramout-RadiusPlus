import { NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { prisma } from '@/server/db/client';
import { reloadFreeRadius } from '@/server/services/radius/freeradius.service';
import { disconnectSessions } from '@/server/services/radius/verified-disconnect';
import { sendDisconnectRequest } from '@/server/services/radius/coa.service';

export function maintenanceJson(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

// Even a single-router migration writes shared groups and reloads global settings.
export async function maintenanceTarget(request: Request, required = false) {
  const auth = await requirePermission('customers.edit');
  if (!auth.authorized) return auth.response;
  const scope = await resolveSessionOperatorScope(auth.session);
  if (scope.isDenied || !scope.isGlobal) return maintenanceJson({ error: 'Forbidden' }, 403);

  // Only an explicit {} can select the whole fleet. A malformed filter must
  // never silently become a request for all routers.
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some(key => key !== 'routerId')) {
    return maintenanceJson({ error: 'Invalid selection' }, 400);
  }
  const routerId: unknown = body.routerId;
  if (routerId === undefined && !required) return { routerId: undefined };
  if (typeof routerId !== 'string' || !routerId || routerId.trim() !== routerId || routerId.length > 191) {
    return maintenanceJson({ error: 'Invalid routerId' }, 400);
  }
  return { routerId };
}

export const reviewedAccounts = {
  OR: [{ approvalStatus: null }, { approvalStatus: 'approved' }],
};

/**
 * Sync a single PPPoE profile's attributes (Mikrotik-Rate-Limit, Pool-Name, etc.)
 * to RADIUS radgroupreply table. Ensures bandwidth package is correct in RADIUS.
 */
async function syncProfileToRadGroupReply(profileId: string) {
  const profile = await prisma.pppoeProfile.findUnique({
    where: { id: profileId },
    select: {
      id: true,
      groupName: true,
      name: true,
      rateLimit: true,
      downloadSpeed: true,
      uploadSpeed: true,
      radiusPoolName: true,
    },
  });
  if (!profile || !profile.groupName) return;

  // Upsert Mikrotik-Rate-Limit (same fallback formula as /api/pppoe/profiles/sync-radius)
  const rateLimit = profile.rateLimit || `${profile.downloadSpeed}M/${profile.uploadSpeed}M`;
  const existingRate = await prisma.radgroupreply.findFirst({
    where: { groupname: profile.groupName, attribute: 'Mikrotik-Rate-Limit' },
  });
  if (existingRate) {
    await prisma.radgroupreply.update({
      where: { id: existingRate.id },
      data: { value: rateLimit },
    });
  } else {
    await prisma.radgroupreply.create({
      data: { groupname: profile.groupName, attribute: 'Mikrotik-Rate-Limit', op: ':=', value: rateLimit },
    });
  }

  // Upsert Pool-Name — priority: explicit radiusPoolName, else speed-tier fallback;
  // only assign if the pool actually exists in radippool (same as /api/pppoe/profiles/sync-radius)
  const downloadSpeed = profile.downloadSpeed || 10;
  const poolName = profile.radiusPoolName || `${downloadSpeed}Mbps-Pool`;
  const poolExists: Array<{ cnt: number }> = await prisma.$queryRaw`
    SELECT COUNT(*) as cnt FROM radippool WHERE pool_name = ${poolName}
  `;
  const existingPool = await prisma.radgroupreply.findFirst({
    where: { groupname: profile.groupName, attribute: 'Pool-Name' },
  });
  if (poolExists[0]?.cnt > 0) {
    if (existingPool) {
      await prisma.radgroupreply.update({
        where: { id: existingPool.id },
        data: { value: poolName },
      });
    } else {
      await prisma.radgroupreply.create({
        data: { groupname: profile.groupName, attribute: 'Pool-Name', op: ':=', value: poolName },
      });
    }
  } else if (existingPool) {
    // Pool doesn't exist — remove stale Pool-Name mapping
    await prisma.radgroupreply.delete({ where: { id: existingPool.id } });
  }
}

type SyncedAccount = { id: string; username: string; routerId: string; createdAt: Date; updatedAt: Date };

async function reconnect(accounts: SyncedAccount[]) {
  let disconnected = 0, failed = 0;
  for (const user of accounts) {
    try {
      // Never fall back to an arbitrary NAS when the assignment changed.
      disconnected += await disconnectSessions(user, sendDisconnectRequest, async () =>
        !!await prisma.pppoeUser.findFirst({
          where: { ...user, ...reviewedAccounts, connectionType: 'PPPOE', status: { in: ['active', 'isolated'] } },
          select: { id: true },
        }));
    } catch {
      failed++;
    }
  }
  return { total: accounts.length, disconnected, failed };
}

export async function maintainRadius(request: Request, migrate: boolean) {
  try {
    const target = await maintenanceTarget(request, migrate);
    if (target instanceof Response) return target;
    const router = target.routerId ? await prisma.router.findUnique({
      where: { id: target.routerId },
      select: { id: true, name: true, authMode: true, isActive: true, updatedAt: true },
    }) : null;
    if (target.routerId && (!router?.isActive || router.id !== target.routerId)) {
      return maintenanceJson({ error: 'Router unavailable' }, 404);
    }
    if (migrate && router?.authMode === 'radius') {
      return maintenanceJson({ success: true, alreadyRadius: true,
        message: 'يعمل الراوتر بالفعل بمصادقة RADIUS.',
        router: { id: router.id, name: router.name, authMode: 'radius' },
        summary: { total: 0, synced: 0, secretsDisabled: 0, profilesSynced: 0, failed: 0 } });
    }
    if (migrate && router?.authMode !== 'local') return maintenanceJson({ error: 'Invalid router mode' }, 409);

    const users = await prisma.pppoeUser.findMany({
      where: {
        ...reviewedAccounts, connectionType: 'PPPOE', status: { in: ['active', 'isolated', 'blocked', 'stop'] },
        routerId: router?.id ?? { not: null }, router: { isActive: true },
      },
      select: {
        id: true, username: true, routerId: true, updatedAt: true, createdAt: true, status: true,
        approvalStatus: true, password: true, ipAddress: true, profileId: true,
        profile: { select: { groupName: true } },
      },
    });
    let profilesSynced = 0, failed = 0;
    const failedProfiles = new Set<string>();
    for (const id of new Set(users.map(user => user.profileId))) {
      if (!id) continue;
      try {
        await syncProfileToRadGroupReply(id);
        profilesSynced++;
      } catch {
        failedProfiles.add(id);
      }
    }

    const active: SyncedAccount[] = [];
    for (const user of users) {
      const nas = user.routerId;
      if (!nas || (router && nas !== router.id) || (user.profileId && failedProfiles.has(user.profileId))) {
        failed++;
        continue;
      }
      try {
        const revision = await prisma.$transaction(async tx => {
          // Claim the same revision first. A concurrent move, rejection or
          // failed insert rolls back the whole change for this subscriber.
          const updated = await tx.pppoeUser.update({
            where: {
              id: user.id, routerId: nas, router: { isActive: true }, username: user.username,
              approvalStatus: user.approvalStatus, updatedAt: user.updatedAt, status: user.status,
            },
            data: { syncedToRadius: true, lastSyncAt: new Date() },
            select: { updatedAt: true },
          });
          const identity = { username: user.username, nas_identifier: nas };
          await tx.radcheck.deleteMany({ where: identity });
          await tx.radusergroup.deleteMany({ where: identity });
          await tx.radreply.deleteMany({ where: identity });
          if (user.status !== 'active' && user.status !== 'isolated') return null;

          const groupname = user.status === 'isolated' ? 'isolir' : user.profile?.groupName;
          await tx.radcheck.create({ data: {
            ...identity, attribute: 'Cleartext-Password', op: ':=', value: user.password,
          } });
          if (groupname) await tx.radusergroup.create({ data: { ...identity, groupname, priority: 1 } });
          if (user.ipAddress) await tx.radreply.create({ data: {
            ...identity, attribute: 'Framed-IP-Address', op: ':=', value: user.ipAddress,
          } });
          return updated;
        });
        if (revision) active.push({ id: user.id, username: user.username, routerId: nas,
          createdAt: user.createdAt, updatedAt: revision.updatedAt });
      } catch {
        failed++;
      }
    }

    // Local secret writes are prohibited for RADIUS-managed accounts. Do not
    // report a disabled or updated secret for an operation the guard refuses.
    const summary = { total: users.length, synced: users.length - failed, failed, profilesSynced,
      ...(migrate ? { secretsDisabled: 0 } : { secretsManaged: 0 }) };
    if (migrate && router) {
      if (failed) return maintenanceJson({ success: false, summary,
        error: 'تعذرت مزامنة بعض الحسابات. لم يتغير وضع المصادقة.' }, 409);
      const changed = await prisma.router.updateMany({
        where: { id: router.id, isActive: true, authMode: 'local', updatedAt: router.updatedAt },
        data: { authMode: 'radius' },
      });
      if (changed.count !== 1) return maintenanceJson({ error: 'Router changed during migration' }, 409);
    }

    let reloadFailed = false;
    if (migrate || summary.synced) {
      try { await reloadFreeRadius(); } catch { reloadFailed = true; }
    }
    const coa = reloadFailed ? null : await reconnect(active);
    return maintenanceJson({
      success: !reloadFailed && !failed, summary, coa,
      ...(migrate && router && { router: { id: router.id, name: router.name, authMode: 'radius' } }),
      message: (migrate ? 'تغيّر وضع المصادقة إلى RADIUS. لم تتغير الحسابات المحلية. ' : '') +
        `تمت مزامنة ${summary.synced} من ${summary.total} مشترك. ` +
        (reloadFailed ? 'تعذرت إعادة تحميل إعدادات RADIUS.' : `تم فصل ${coa?.disconnected || 0} جلسة مؤكدة.`),
    });
  } catch {
    return maintenanceJson({ error: 'تعذرت مزامنة حسابات RADIUS.' }, 500);
  }
}
