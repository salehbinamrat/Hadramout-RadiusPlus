import { validSubscriberBody } from '@/server/services/subscriber-register';
import { NextRequest, NextResponse } from 'next/server';
import { ok, notFound, serverError, conflict, badRequest } from '@/lib/api-response';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { buildPppoeScopeWhere } from '@/server/auth/tenant-scope';
import { checkPermission, requirePermission } from '@/server/middleware/api-auth';
import { getPppoeUserById, updatePppoeUser } from '@/server/services/pppoe.service';

// GET - Get single user with active session info
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const authCheck = await requirePermission('customers.view');
  if (!authCheck.authorized) return authCheck.response;

  try {
    const { id } = await params;
    const operator = await resolveSessionOperatorScope(authCheck.session);
    const scope = buildPppoeScopeWhere(operator);
    if (!scope.allowed) return notFound('User');
    const documents = request.nextUrl.searchParams.get('includeDocuments') === '1'
      && (operator.isGlobal || (await checkPermission(authCheck.userId, 'customers.edit')).authorized);
    const result = await getPppoeUserById(id, scope.where, operator.isGlobal, documents);
    if (!result) return notFound('User');
    return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    console.error('Get user error:', error);
    return serverError();
  }
}

// PUT - Partial update of one user. The web balance page (auto-renewal
// toggle) and network map (customer edit) call this path; it previously had
// no PUT handler, so those saves failed with 405.
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const authCheck = await requirePermission('customers.edit');
  if (!authCheck.authorized) return authCheck.response;

  try {
    const { id } = await params;
    const body = await request.json().catch(() => null);
    if (!validSubscriberBody(body)) return badRequest('بيانات المشترك غير صالحة.');
    if (body.id !== undefined && body.id !== id) return badRequest('معرّف المشترك غير مطابق.');
    const user = await updatePppoeUser({ ...body, id }, authCheck.session, request);
    return ok({ success: true, user });
  } catch (error: unknown) {
    const err = error as { code?: string; message?: string };
    if (err.code === 'NOT_FOUND') return notFound(err.message);
    if (err.code === 'DUPLICATE_USERNAME') return conflict(err.message!);
    if (err.code === 'VALIDATION') return badRequest(err.message!);
    if (err.code === 'FORBIDDEN') return NextResponse.json({ error: 'خارج نطاق الصلاحية.' }, { status: 403 });
    if (err.code === 'P2025' || err.code === 'P2034' || err.code === 'EXTERNAL_TASK_BUSY') return conflict('تغيّرت بيانات المشترك. حدّث القائمة.');
    console.error('Update PPPoE user failed');
    return serverError();
  }
}
