import 'server-only';
import { prisma } from '@/server/db/client';
import { managePppSecret, kickPppoeSession, listPppSecrets } from '@/server/services/mikrotik/ppp-secret.service';
import { disconnectSessions } from '@/server/services/radius/verified-disconnect';
import { sendDisconnectRequest } from '@/server/services/radius/coa.service';
import { subscriberRouterEvidence, subscriptionAccess, onlineRouterSelect } from './access-policy';
import { syncSingleUserToRadius } from './radius-sync-queue.service';

export interface ProfileSyncRepairReport {
  scanned: number;
  repaired: number;
  errors: string[];
  repairedUsers: Array<{ username: string; oldGroup: string; newGroup: string; kicked: boolean; source: string }>;
}

/** The daily job repairs an existing, mismatched profile only. Never create
 * local secrets, clear independent blocks or infer a NAS from a login. */
export async function runProfileSyncRepair(): Promise<ProfileSyncRepairReport> {
  const errors: string[] = [];
  const repairedUsers: ProfileSyncRepairReport['repairedUsers'] = [];
  const accounts = await prisma.pppoeUser.findMany({
    where: {
      status: 'active', connectionType: 'PPPOE', routerId: { not: null }, router: { isActive: true },
      OR: [{ approvalStatus: null }, { approvalStatus: 'approved' }],
    },
    select: {
      id: true, username: true, routerId: true, areaId: true, createdAt: true, updatedAt: true,
      autoIsolationEnabled: true, expiredAt: true, status: true, syncedToRadius: true,
      profile: { select: { groupName: true, mikrotikProfileName: true, updatedAt: true } },
      router: { select: { ...onlineRouterSelect, updatedAt: true, port: true, type: true } },
    },
  });

  const routers = accounts.flatMap(user =>
    user.router && user.router.authMode === 'local' && !user.syncedToRadius &&
      subscriptionAccess(user, new Date()) === 'ordinary' ? [user.router] : []);
  const evidence = await subscriberRouterEvidence(prisma, routers);
  const local = new Map<string, Map<string, string> | null>();
  for (const router of routers) {
    if (router.authMode !== 'local' || router.type !== 'mikrotik' || local.has(router.id)) continue;
    const host = evidence.get(router.id)?.liveHost;
    local.set(router.id, null);
    try {
      if (!host) throw Error('Ambiguous router');
      const secrets = await listPppSecrets(router.id, { host, port: router.port });
      local.set(router.id, new Map(secrets.filter(s => s.disabled === 'no').map(s => [s.name, s.profile])));
    } catch {
      errors.push(router.id + ': LOCAL_AUDIT_UNAVAILABLE');
    }
  }

  for (let i = 0; i < accounts.length; i += 250) {
    const batch = accounts.slice(i, i + 250);
    const names = batch.filter(u => u.router?.authMode === 'radius').map(u => u.username);
    const groups = names.length ? await prisma.radusergroup.findMany({
      where: { username: { in: names }, nas_identifier: { not: null } },
      select: { username: true, nas_identifier: true, groupname: true },
    }) : [];
    const byOwner = new Map<string, string | null>();
    const key = (name: string, nas: string | null) => JSON.stringify([name, nas]);
    for (const group of groups) {
      const id = key(group.username, group.nas_identifier);
      // Multiple groups can represent deliberate policy. Leave them for review.
      byOwner.set(id, byOwner.has(id) ? null : group.groupname);
    }

    for (const user of batch) {
      const { router, profile, username } = user;
      if (!router?.isActive || user.routerId !== router.id || !profile?.groupName ||
          subscriptionAccess(user, new Date()) !== 'ordinary') continue;
      const radius = router.authMode === 'radius';
      const oldGroup = radius ? byOwner.get(key(username, router.id)) : local.get(router.id)?.get(username);
      const newGroup = radius ? profile.groupName : profile.mikrotikProfileName || profile.groupName;
      if (!oldGroup || oldGroup === newGroup) continue;
      let revision = user.updatedAt;
      const current = async () => subscriptionAccess(user, new Date()) === 'ordinary' &&
        Boolean(await prisma.pppoeUser.findFirst({
          where: {
            id: user.id, username, updatedAt: revision, status: 'active', connectionType: 'PPPOE',
            routerId: router.id, router: { isActive: true, authMode: router.authMode, updatedAt: router.updatedAt },
            profile: { updatedAt: profile.updatedAt }, OR: [{ approvalStatus: null }, { approvalStatus: 'approved' }],
          },
          select: { id: true },
        }));
      try {
        let kicked = false;
        if (radius) {
          const result = await syncSingleUserToRadius(user.id, {
            ...user, repair: { oldGroup, profileUpdatedAt: profile.updatedAt },
          });
          revision = result.updatedAt;
          if (result.access !== 'ordinary' || result.groupname !== newGroup) throw Error('Profile changed');
          kicked = await disconnectSessions(user, sendDisconnectRequest, current) > 0;
        } else {
          const host = evidence.get(router.id)?.liveHost;
          if (!host || router.authMode !== 'local' || user.syncedToRadius || !await current()) throw Error('Target changed');
          const result = await managePppSecret(router.id, 'update', {
            username, profile: newGroup, current,
            expected: { host, port: router.port, id: user.id, updatedAt: revision },
          });
          if (!result.success) throw Error('Write refused');
          kicked = await kickPppoeSession(router.id, username, { host, port: router.port, current }) > 0;
        }
        repairedUsers.push({ username, oldGroup, newGroup, kicked, source: radius ? 'radusergroup' : 'mt-secret' });
      } catch {
        errors.push(user.id + ': PROFILE_REPAIR_UNCONFIRMED');
      }
    }
  }
  return { scanned: accounts.length, repaired: repairedUsers.length, errors, repairedUsers };
}
