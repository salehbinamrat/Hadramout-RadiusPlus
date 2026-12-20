import { prisma } from '@/server/db/client';
import { managePppSecret, getMikrotikProfileName, shouldCreatePppSecret } from '@/server/services/mikrotik/ppp-secret.service';
import { subscriberRouterEvidence } from '@/server/services/radius/access-policy';
import { maintenanceJson, maintenanceTarget, reviewedAccounts } from '../_radius-maintenance';

/**
 * POST /api/pppoe/users/migrate-local-auth
 * Bulk create PPP secrets in MikroTik for all PPPoE users that don't have one yet.
 * Only processes routers with authMode = local.
 * Body: { routerId?: string } — limit to one router or pass {} for all
 */
export async function POST(request: Request) {
  try {
    const target = await maintenanceTarget(request);
    if (target instanceof Response) return target;
    const { routerId } = target;

    const routers = await prisma.router.findMany({
      where: {
        isActive: true,
        type: 'mikrotik',
        authMode: 'local',
        username: { not: null },
        password: { not: null },
        ...(routerId && { id: routerId }),
      },
      select: { id: true, name: true, authMode: true, isActive: true, nasname: true, ipAddress: true, port: true },
    });

    const evidence = await subscriberRouterEvidence(prisma, routers);
    const summary: Array<{ routerId: string; routerName: string; total: number; success: number; failed: number }> = [];

    for (const router of routers) {
      const { shouldCreate, disabled } = shouldCreatePppSecret(router.authMode);
      const host = evidence.get(router.id)?.liveHost;
      if (!shouldCreate || !host || (routerId && router.id !== routerId)) continue;

      // Get all PPPoE users for this router (non-blocked, non-stopped)
      const users = await prisma.pppoeUser.findMany({
        where: {
          ...reviewedAccounts, routerId: router.id, syncedToRadius: false, connectionType: 'PPPOE',
          status: { in: ['active', 'isolated'] },
        },
        select: { id: true, updatedAt: true, username: true, password: true, profileId: true, status: true },
      });

      let success = 0, failed = 0;
      for (const u of users) {
        try {
          const mtProfile = u.profileId ? await getMikrotikProfileName(u.profileId) : null;
          const secretDisabled = disabled || u.status === 'isolated';
          const r = await managePppSecret(router.id, 'create', {
            username: u.username,
            password: u.password,
            profile: mtProfile || undefined,
            disabled: secretDisabled,
            expected: { id: u.id, updatedAt: u.updatedAt, host, port: router.port },
          });
          if (r.success) success++; else failed++;
        } catch {
          failed++;
        }
      }

      summary.push({ routerId: router.id, routerName: router.name, total: users.length, success, failed });
    }

    const totalSuccess = summary.reduce((s, r) => s + r.success, 0);
    const totalFailed = summary.reduce((s, r) => s + r.failed, 0);
    const totalAll = summary.reduce((s, r) => s + r.total, 0);

    return maintenanceJson({
      success: true,
      message: `اكتمل الترحيل: نجح ${totalSuccess} وفشل ${totalFailed} من أصل ${totalAll} مشترك`,
      summary: { total: totalAll, success: totalSuccess, failed: totalFailed },
      perRouter: summary,
    });
  } catch {
    return maintenanceJson({ error: 'تعذّر ترحيل الحسابات المحلية.' }, 500);
  }
}
