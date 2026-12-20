import { forbidden, serverError, badRequest } from '@/lib/api-response';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import type { NextRequest } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { getFailedTasks } from '@/server/services/external-task.service';

export async function GET(request: NextRequest) {
  const authCheck = await requirePermission('dashboard.view');
  if (!authCheck.authorized) return authCheck.response;

  const scope = await resolveSessionOperatorScope(authCheck.session);
  if (!scope.isGlobal || scope.isDenied || scope.userId !== authCheck.userId) return forbidden();

  try {
    const limits = new URL(request.url).searchParams.getAll('limit');
    const limit = limits[0] ?? '100';
    if (limits.length > 1 || !/^[1-9]\d{0,2}$/.test(limit) || Number(limit) > 500) {
      return badRequest('حدد عددًا من 1 إلى 500.');
    }
    const data = await getFailedTasks(Number(limit));
    return Response.json({ success: true, data }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return serverError();
  }
}
