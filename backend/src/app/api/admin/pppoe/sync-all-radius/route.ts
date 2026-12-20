import type { NextRequest } from 'next/server';
import { forbidden, serverError } from '@/lib/api-response';
import { prisma } from '@/server/db/client';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import {
  enqueueFailedSync, RadiusTargetChanged, syncSingleUserToRadius,
} from '@/server/services/radius/radius-sync-queue.service';

// The fleet action writes shared RADIUS tables. A branch grant is insufficient.
export async function POST(_request: NextRequest) {
  const auth = await requirePermission('customers.edit');
  if (!auth.authorized) return auth.response;

  try {
    const BATCH_SIZE = 50;
    let cursor: string | undefined;
    let synced = 0, failed = 0, queued = 0;
    const errors: string[] = [];
    for (;;) {
      const scope = await resolveSessionOperatorScope(auth.session);
      if (!scope.isGlobal || scope.isDenied) return forbidden();
      const batch = await prisma.pppoeUser.findMany({
        where: {
          ...(cursor ? { id: { gt: cursor } } : {}),
          OR: [{ approvalStatus: null }, { approvalStatus: 'approved' }],
          connectionType: 'PPPOE', status: { in: ['active', 'isolated', 'blocked', 'stop'] },
          routerId: { not: null }, router: { isActive: true, authMode: 'radius' },
        },
        orderBy: { id: 'asc' }, take: BATCH_SIZE,
        select: {
          id: true, username: true, routerId: true, areaId: true, updatedAt: true,
          router: { select: { updatedAt: true } },
        },
      });

      const results = await Promise.allSettled(batch.map(user => syncSingleUserToRadius(user.id, user)));
      for (const [index, result] of results.entries()) {
        if (result.status === 'fulfilled') {
          synced++;
          continue;
        }
        failed++;
        const user = batch[index];
        const changed = result.reason instanceof RadiusTargetChanged;
        if (!changed && await enqueueFailedSync(user).catch(() => false)) queued++;
        if (errors.length < 20) errors.push(user.id + ' — ' + (changed
          ? 'راجع حالة الحساب والراوتر والباقة.' : 'تعذرت كتابة بيانات المزامنة.'));
      }
      if (batch.length < BATCH_SIZE) break;
      cursor = batch[batch.length - 1].id;
    }

    return Response.json({
      success: failed === 0, synced, failed, queued, totalUsers: synced + failed, errors,
      message: `نجحت مزامنة ${synced} حساب. تعذرت مزامنة ${failed}، منها ${queued} في طابور المحاولات.`,
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return serverError();
  }
}
