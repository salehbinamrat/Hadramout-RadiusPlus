import { NextRequest } from 'next/server';

// Allow up to 5 minutes for large batch voucher generation (25k vouchers)
export const maxDuration = 300;
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { canAccessRouter } from '@/server/auth/tenant-scope';
import { issueVoucherRequest } from '@/server/services/voucher-issue-request';
import { NextResponse } from 'next/server';
import { ok, badRequest, notFound, serverError } from '@/lib/api-response';
import {
  listVouchers,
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
    if (searchParams.getAll('createdOn').length > 1) return badRequest('اختر تاريخ إنشاء واحدًا.');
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
      createdOn: searchParams.get('createdOn') ?? undefined,
      page: Math.max(1, Number.parseInt(searchParams.get('page') || '1', 10) || 1),
      limit: Math.min(500, Math.max(1, Number.parseInt(searchParams.get('limit') || '100', 10) || 100)),
      operatorScope,
    });
    return NextResponse.json(data, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'VALIDATION') return badRequest(error.message);
    console.error('Get vouchers error:', error);
    return serverError();
  }
}

// POST - Generate vouchers in batch
export async function POST(request: Request) {
  const authCheck = await requirePermission('vouchers.generate');
  if (!authCheck.authorized) return authCheck.response;
  return issueVoucherRequest(request, authCheck.session, false);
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
    const result = await patchVouchers(ids, { profileId, routerId, agentId, clearAgent, clearRouter, extraRouterIds:body.extraRouterIds, preview:body.preview, snapshot:body.snapshot }, session, operatorScope);
    return ok(result);
  } catch (error: unknown) {
    const err = error as { code?: string; message?: string };
    if (err.code === 'FORBIDDEN') return NextResponse.json({ success: false, error: err.message }, { status: 403 });
    if (err.code === 'VALIDATION') return badRequest(err.message!);
    if (err.code === 'CONFLICT' || err.code === 'P2034') return NextResponse.json({error:err.code==='CONFLICT' ? err.message : 'تغيرت القائمة. أعد معاينة النقل.'}, { status: 409 });
    console.error('Patch voucher error:', error);
    return serverError();
  }
}
