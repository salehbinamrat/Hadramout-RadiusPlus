import { forbidden, serverError } from '@/lib/api-response';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { requirePermission } from '@/server/middleware/api-auth';
import { getTaskStats } from '@/server/services/external-task.service';

export async function GET() {
  const authCheck = await requirePermission('dashboard.view');
  if (!authCheck.authorized) return authCheck.response;

  const scope = await resolveSessionOperatorScope(authCheck.session);
  if (!scope.isGlobal || scope.isDenied || scope.userId !== authCheck.userId) return forbidden();

  try {
    const data = await getTaskStats();
    return Response.json({ success: true, data }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return serverError();
  }
}
