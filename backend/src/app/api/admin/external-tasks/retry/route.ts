import { forbidden, serverError, conflict } from '@/lib/api-response';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import type { NextRequest } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { manualRetryTask } from '@/server/services/external-task.service';
import { z, parseBody } from '@/lib/parse-body';

const retrySchema = z.object({
  taskId: z.string().min(1).max(191).refine(value => value.trim() === value),
  updatedAt: z.string().datetime().optional(),
});

export async function POST(request: NextRequest) {
  const authCheck = await requirePermission('network.edit');
  if (!authCheck.authorized) return authCheck.response;

  const scope = await resolveSessionOperatorScope(authCheck.session);
  if (!scope.isGlobal || scope.isDenied || scope.userId !== authCheck.userId) return forbidden();

  try {
    const { data, error } = await parseBody(request, retrySchema);
    if (error) return error;
    const live = await resolveSessionOperatorScope(authCheck.session);
    if (!live.isGlobal || live.isDenied || live.userId !== authCheck.userId) return forbidden();
    if (!await manualRetryTask(data.taskId, data.updatedAt)) {
      return conflict('تغيّرت المهمة أو لا يجوز تكرارها. حدّث القائمة وراجع الهدف.');
    }
    return Response.json({
      success: true, queued: true, message: 'أُدرج الطلب للمحاولة ولم يتأكد التنفيذ بعد.',
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return serverError();
  }
}
