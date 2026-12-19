import { NextRequest } from 'next/server';

// Allow up to 5 minutes for large batch voucher generation (25k vouchers)
export const maxDuration = 300;
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { canAccessRouter } from '@/server/auth/tenant-scope';
import { workloadGuard } from '@/server/runtime/workload-guard';
import { NextResponse } from 'next/server';
import { ok, created, badRequest, notFound, serverError } from '@/lib/api-response';
import {
  listVouchers,
  generateVouchers,
  deleteVouchers,
  patchVouchers,
} from '@/server/services/hotspot.service';

// GET - List vouchers with filters and pagination
export async function GET(request: NextRequest) {
  const authCheck = await requirePermission('vouchers.view');
  if (!authCheck.authorized) return authCheck.response;

  try {
    const { searchParams } = new URL(request.url);
    const operatorScope = await resolveSessionOperatorScope(authCheck.session);
    if (operatorScope.isDenied) {
      return NextResponse.json({ success: false, error: 'ليس لديك صلاحية الوصول إلى الكروت.' }, { status: 403 });
    }
    const requestedRouterId = searchParams.get('routerId');
    if (requestedRouterId && requestedRouterId !== 'all' && !canAccessRouter(operatorScope, requestedRouterId)) {
      return NextResponse.json({ success: false, error: 'ليس لديك صلاحية الوصول إلى هذه الشبكة.' }, { status: 403 });
    }
    const data = await listVouchers({
      profileId: searchParams.get('profileId'),
      batchCode: searchParams.get('batchCode'),
      status: searchParams.get('disabled') === '1' || searchParams.get('disabled') === 'true' ? 'DISABLED' : searchParams.get('status'),
      routerId: requestedRouterId,
      agentId: searchParams.get('agentId'),
      search: searchParams.get('search'),
      page: Math.max(1, Number.parseInt(searchParams.get('page') || '1', 10) || 1),
      limit: Math.min(500, Math.max(1, Number.parseInt(searchParams.get('limit') || '100', 10) || 100)),
      operatorScope,
    });
    return ok(data);
  } catch (error) {
    console.error('Get vouchers error:', error);
    return serverError();
  }
}

// POST - Generate vouchers in batch
export async function POST(request: Request) {
  const authCheck = await requirePermission('vouchers.generate');
  if (!authCheck.authorized) return authCheck.response;
  const session = authCheck.session;

  try {
    const body = await request.json();
    if (!body.quantity || !body.profileId) {
      return badRequest('الكمية والباقة مطلوبتان');
    }
    if (body.quantity > 25000) {
      return badRequest('الحد الأقصى 25,000 كرت في الطلب الواحد');
    }

    const operatorScope = await resolveSessionOperatorScope(session);
    if (operatorScope.isDenied) {
      return NextResponse.json({ success: false, error: 'ليس لديك صلاحية إنشاء كروت.' }, { status: 403 });
    }
    if (!operatorScope.isGlobal) {
      const targetRouterId = body.routerId
        ? String(body.routerId)
        : (operatorScope.allowedRouterIds?.length === 1 ? operatorScope.allowedRouterIds[0] : null);
      if (!targetRouterId || !canAccessRouter(operatorScope, targetRouterId)) {
        return NextResponse.json({ success: false, error: 'يجب تحديد شبكة مصرح بها لإنشاء الكروت.' }, { status: 403 });
      }
      body.routerId = targetRouterId;
    }
    const tenantKey = String(body.routerId || (session?.user as any)?.id || 'admin');
    const lease = workloadGuard.acquire('voucher_bulk', tenantKey);
    if (!lease.acquired) {
      return NextResponse.json(
        { success: false, error: lease.messageAr },
        { status: 429, headers: { 'Retry-After': String(lease.retryAfterSeconds ?? 15) } },
      );
    }
    let result;
    try {
      result = await generateVouchers(body, session);
    } finally {
      lease.release?.();
    }
    return created({
      success: true,
      ...result,
      message: `تم إنشاء ${result.count} كرت ومزامنتها مع RADIUS`,
    });
  } catch (error: unknown) {
    const err = error as { code?: string; message?: string };
    if (err.code === 'VALIDATION') return badRequest(err.message!);
    if (err.code === 'NOT_FOUND') return notFound(err.message);
    console.error('Generate vouchers error:', error);
    return serverError();
  }
}

// DELETE - Delete voucher or batch
export async function DELETE(request: Request) {
  const authCheck = await requirePermission('vouchers.delete');
  if (!authCheck.authorized) return authCheck.response;

  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id') ?? undefined;
    const batchCode = searchParams.get('batchCode') ?? undefined;

    if ((!id && !batchCode) || (id && batchCode) || searchParams.getAll('id').length > 1 || searchParams.getAll('batchCode').length > 1) {
      return badRequest('حدّد معرّف كرت واحدًا أو رمز دفعة واحدًا');
    }

    const operatorScope = await resolveSessionOperatorScope(authCheck.session);
    if (operatorScope.isDenied) {
      return NextResponse.json({ success: false, error: 'ليس لديك صلاحية حذف الكروت.' }, { status: 403 });
    }
    const result = await deleteVouchers({ id, batchCode, operatorScope });
    return ok({ message: `تم حذف ${result.count} كرت`, count: result.count });
  } catch (error: unknown) {
    const err = error as { code?: string; message?: string };
    if (err.code === 'FORBIDDEN') return NextResponse.json({ success: false, error: err.message }, { status: 403 });
    if (err.code === 'NOT_FOUND') return notFound(err.message);
    if (err.code === 'VALIDATION') return badRequest(err.message!);
    if (err.code === 'PROTECTED') return NextResponse.json({ error: err.message }, { status: 409 });
    if (err.code === 'CONFLICT' || err.code === 'P2034') return NextResponse.json({ error: 'تعذر تأكيد نطاق الحذف. راجع القائمة.' }, { status: 409 });
    console.error('Delete voucher error:', error);
    return serverError();
  }
}

// PATCH - Update agent, router, or profile for multiple vouchers
export async function PATCH(request: Request) {
  const authCheck = await requirePermission('hotspot.manage');
  if (!authCheck.authorized) return authCheck.response;
  const session = authCheck.session;

  try {
    const body = await request.json();
    const { ids, profileId, routerId, agentId, clearAgent, clearRouter } = body as {
      ids: string[];
      profileId?: string;
      routerId?: string | null;
      agentId?: string | null;
      clearAgent?: boolean;
      clearRouter?: boolean;
    };

    if (!ids || !Array.isArray(ids) || ids.length === 0) {
      return badRequest('قائمة معرّفات الكروت مطلوبة');
    }

    const operatorScope = await resolveSessionOperatorScope(session);
    if (operatorScope.isDenied) {
      return NextResponse.json({ success: false, error: 'ليس لديك صلاحية تعديل الكروت.' }, { status: 403 });
    }
    const result = await patchVouchers(ids, { profileId, routerId, agentId, clearAgent, clearRouter }, session, operatorScope);
    return ok(result);
  } catch (error: unknown) {
    const err = error as { code?: string; message?: string };
    if (err.code === 'FORBIDDEN') return NextResponse.json({ success: false, error: err.message }, { status: 403 });
    if (err.code === 'VALIDATION') return badRequest(err.message!);
    console.error('Patch voucher error:', error);
    return serverError();
  }
}
