import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { changeVoucherAccess } from '@/server/services/voucher-access';

export const maxDuration = 150;

export async function POST(request: Request) {
  const auth = await requirePermission('hotspot.manage');
  if (!auth.authorized) return auth.response;
  const scope = await resolveSessionOperatorScope(auth.session);
  try {
    const result = await changeVoucherAccess(scope, await request.json().catch(() => null));
    return Response.json({ success: true, ...result }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const e = error as { code?: string; message?: string };
    const status = e.code === 'FORBIDDEN' ? 403 : e.code === 'VALIDATION' ? 400 :
      e.code === 'CONFLICT' || e.code === 'P2034' ? 409 : 500;
    return Response.json({ error: status === 500 || e.code === 'P2034'
      ? 'تعذّر تأكيد النتيجة. حدّث قائمة الكروت قبل إعادة المحاولة.' : e.message }, { status });
  }
}
