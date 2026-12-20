import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { buildPppoeScopeWhere, canAccessPppoeRecord, canAccessRouter, intersectRouterScope } from '@/server/auth/tenant-scope';
import { subscriberRouterEvidence } from '@/server/services/radius/access-policy';
import { decryptSecret } from '@/server/crypto/secret-vault';
import { readSyncAccounts, syncForbidden, syncJson, syncRouter, syncRouterSelect } from '../_sync';
import { prisma } from '@/server/db/client';
import { managePppSecret, getMikrotikProfileName, shouldCreatePppSecret } from '@/server/services/mikrotik/ppp-secret.service';
import { requirePermission } from '@/server/middleware/api-auth';

/**
 * GET /api/pppoe/users/sync-check
 * Compare PPPoE users in DB vs PPP secrets in MikroTik.
 * Only checks routers with authMode = local (not radius).
 * Returns list of users missing from MikroTik.
 */
export async function GET(_request: Request) {
  const authCheck = await requirePermission('customers.view');
  if (!authCheck.authorized) return authCheck.response;

  try {
    const scope = await resolveSessionOperatorScope(authCheck.session);
    const filter = intersectRouterScope(scope, null, 'id');
    if (!filter.allowed) return syncForbidden();
    const routers = await prisma.router.findMany({
      where: {
        ...filter.where,
        isActive: true,
        type: 'mikrotik',
        authMode: 'local',
        username: { not: null },
        password: { not: null },
      },
      select: syncRouterSelect,
    });
    const evidence = await subscriberRouterEvidence(prisma, routers);

    const missing: Array<{ username: string; routerId: string; routerName: string; profile: string; isIsolated: boolean }> = [];
    const nasChecked: Array<{ routerId: string; routerName: string; dbCount: number; mtCount: number; error?: string }> = [];

    for (const router of routers) {
      const users = buildPppoeScopeWhere(scope, router.id);
      if (!users.allowed || !canAccessRouter(scope, router.id)) continue;
      // Get PPPoE users assigned to this router (non-blocked, non-stopped)
      const dbUsers = await prisma.pppoeUser.findMany({
        where: {
          ...users.where,
          routerId: router.id,
          status: { in: ['active', 'isolated'] },
        },
        select: { username: true, profileId: true, status: true, profile: { select: { groupName: true } } },
      });

      let mtSecrets: Array<{ name: string }>;
      try {
        if (!router.username || !router.password || !evidence.get(router.id)?.liveHost) throw new Error('Router unavailable');
        mtSecrets = await readSyncAccounts(router, decryptSecret(router.password), 'name');
      } catch {
        nasChecked.push({ routerId: router.id, routerName: router.name, dbCount: dbUsers.length, mtCount: 0, error: 'Failed to fetch' });
        continue;
      }

      const mtNames = new Set(mtSecrets.map((s) => s.name));

      for (const u of dbUsers) {
        if (!mtNames.has(u.username)) {
          missing.push({
            username: u.username,
            routerId: router.id,
            routerName: router.name,
            profile: u.profile?.groupName || '',
            isIsolated: u.status === 'isolated',
          });
        }
      }

      nasChecked.push({ routerId: router.id, routerName: router.name, dbCount: dbUsers.length, mtCount: scope.allowedAreaId ? dbUsers.filter(u => mtNames.has(u.username)).length : mtSecrets.length });
    }

    return syncJson({
      success: true,
      missing,
      totalDb: missing.length,
      nasChecked,
    });
  } catch {
    return syncJson({ error: 'Failed sync check' }, { status: 500 });
  }
}

/**
 * POST /api/pppoe/users/sync-check
 * Fix missing PPP secrets by creating them in MikroTik.
 * Body: { usernames: string[] } — list of usernames to fix
 */
export async function POST(request: Request) {
  const authCheck = await requirePermission('customers.edit');
  if (!authCheck.authorized) return authCheck.response;

  try {
    const body = await request.json();
    const { usernames } = body as { usernames?: string[] };
    if (!Array.isArray(usernames) || !usernames.length ||
        usernames.some(name => typeof name !== 'string' || !name.trim())) {
      return syncJson({ error: 'usernames array required' }, { status: 400 });
    }

    const scope = await resolveSessionOperatorScope(authCheck.session);
    const filter = buildPppoeScopeWhere(scope);
    if (!filter.allowed || !intersectRouterScope(scope).allowed) return syncForbidden();

    const results = { success: 0, failed: 0, details: [] as Array<{ username: string; status: string; reason?: string }> };

    for (const username of new Set(usernames)) {
      try {
        const user = await prisma.pppoeUser.findFirst({
          where: { ...filter.where, username },
          select: {
            id: true, updatedAt: true, username: true,
            password: true,
            profileId: true,
            status: true,
            routerId: true,
            areaId: true,
          },
        });
        if (!user?.routerId || user.username !== username || !canAccessPppoeRecord(scope, user) ||
            !canAccessRouter(scope, user.routerId)) {
          results.failed++;
          results.details.push({ username, status: 'error', reason: 'User unavailable' });
          continue;
        }
        const router = await syncRouter(scope, user.routerId);
        if (!router) {
          results.failed++;
          results.details.push({ username, status: 'error', reason: 'Router unavailable' });
          continue;
        }

        const { shouldCreate, disabled } = shouldCreatePppSecret(router.authMode);
        if (!shouldCreate) {
          results.details.push({ username, status: 'skip', reason: `Router authMode=${router.authMode}` });
          continue;
        }

        const mtProfile = user.profileId ? await getMikrotikProfileName(user.profileId) : null;
        const secretDisabled = disabled || user.status === 'isolated' || user.status === 'blocked' || user.status === 'stop';
        const r = await managePppSecret(user.routerId, 'create', {
          expected: { id: user.id, updatedAt: user.updatedAt, host: router.ipAddress || router.nasname, port: router.port },
          username: user.username,
          password: user.password,
          profile: mtProfile || undefined,
          disabled: secretDisabled,
        });
        if (r.success) {
          results.success++;
          results.details.push({ username, status: 'ok' });
        } else {
          results.failed++;
          results.details.push({ username, status: 'error', reason: 'Failed to sync account' });
        }
      } catch {
        results.failed++;
        results.details.push({ username, status: 'error', reason: 'Failed to sync account' });
      }
    }

    return syncJson({ ...results, success: true });
  } catch {
    return syncJson({ error: 'Failed fix' }, { status: 500 });
  }
}
