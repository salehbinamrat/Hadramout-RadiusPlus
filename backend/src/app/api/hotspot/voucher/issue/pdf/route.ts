import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { workloadGuard } from '@/server/runtime/workload-guard';
import { createBatchPdf } from '@/server/services/voucher-batch-pdf';

export const maxDuration = 300;

export async function POST(request: Request) {
  const auth = await requirePermission('vouchers.view');
  if (!auth.authorized) return auth.response;
  const scope = await resolveSessionOperatorScope(auth.session);
  if (scope.isDenied) return Response.json({ error: 'لا تملك صلاحية الطباعة.' }, { status: 403 });
  const slot = workloadGuard.acquire('voucher_print', auth.userId);
  if (!slot.acquired) return Response.json({ error: slot.messageAr }, { status: 429 });
  try {
    const body = await request.json().catch(() => null);
    const pdf = await createBatchPdf(scope, body);
    return new Response(new Uint8Array(pdf), { headers: {
      'Content-Type': 'application/pdf', 'Cache-Control': 'private, no-store',
      'Content-Disposition': 'inline; filename="' + body.batchCode + '.pdf"',
    } });
  } catch (error) {
    const e = error as { code?: string; message?: string };
    const status = e.code === 'CONFLICT' ? 409 : e.code === 'FORBIDDEN' ? 403 : e.code === 'VALIDATION' ? 400 : 500;
    return Response.json({ error: status === 500 ? 'تعذّر تحويل القالب إلى PDF. استخدم الطباعة المجزأة أو اختر صورة أخرى.' : e.message }, { status });
  } finally {
    slot.release?.();
  }
}
