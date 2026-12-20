import type { NextRequest } from 'next/server';
import { badRequest, conflict, forbidden, serverError } from '@/lib/api-response';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { requirePermission } from '@/server/middleware/api-auth';
import { getFailedSyncs, manualRetry } from '@/server/services/radius/radius-sync-queue.service';
import { runReconciliation } from '@/server/services/radius/radius-reconciliation.service';

function privateJson(body: unknown) {
  return Response.json(body, { headers: { 'Cache-Control': 'private, no-store' } });
}

// Both queue status and reconciliation combine subscribers from all branches.
export async function GET(request: NextRequest) {
  const auth = await requirePermission('customers.view');
  if (!auth.authorized) return auth.response;
  const scope = await resolveSessionOperatorScope(auth.session);
  if (!scope.isGlobal || scope.isDenied) return forbidden();

  try {
    if (new URL(request.url).searchParams.get('action') === 'reconcile') {
      return privateJson(await runReconciliation());
    }
    const failedSyncs = await getFailedSyncs(100);
    return privateJson({ failedSyncs, count: failedSyncs.length });
  } catch {
    return serverError();
  }
}

export async function POST(request: NextRequest) {
  const auth = await requirePermission('customers.edit');
  if (!auth.authorized) return auth.response;
  const scope = await resolveSessionOperatorScope(auth.session);
  if (!scope.isGlobal || scope.isDenied) return forbidden();

  try {
    const { queueId, updatedAt } = (await request.json().catch(() => null)) ?? {};
    if (updatedAt !== undefined && (typeof updatedAt !== 'string' || !Number.isFinite(Date.parse(updatedAt)))) {
      return badRequest('Invalid updatedAt');
    }
    if (typeof queueId !== 'string' || !queueId || queueId.trim() !== queueId || queueId.length > 191) {
      return badRequest('Invalid queueId');
    }
    const live = await resolveSessionOperatorScope(auth.session);
    if (!live.isGlobal || live.isDenied || live.userId !== scope.userId) return forbidden();
    if (!await manualRetry(queueId, updatedAt)) {
      return conflict('الطلب غير متاح للمحاولة. راجع الحالة والتعيين وأعد المزامنة من سجل المشترك الحالي.');
    }
    return privateJson({ success: true, queued: true, message: 'أُدرج الطلب للمحاولة ولم يتأكد التنفيذ بعد.' });
  } catch {
    return serverError();
  }
}
