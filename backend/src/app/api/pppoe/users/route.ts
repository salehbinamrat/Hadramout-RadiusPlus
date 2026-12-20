import { yemenMobile } from '@/lib/yemen-phone';
import { NextRequest, NextResponse } from 'next/server';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { buildPppoeScopeWhere, canAccessPppoeRecord } from '@/server/auth/tenant-scope';
import { validSubscriberBody, allowFleetStatus, validSubscriberFilters } from '@/server/services/subscriber-register';
import { checkPermission, requirePermission } from '@/server/middleware/api-auth';
import { ok, created, badRequest, unauthorized, notFound, conflict, serverError } from '@/lib/api-response';
import bcrypt from 'bcryptjs';
import { prisma } from '@/server/db/client';
import { listPppoeUsers, createPppoeUser, updatePppoeUser, deletePppoeUser, SubscriberDeletionConflict } from '@/server/services/pppoe.service';

// GET - List PPPoE users (server-side pagination, search, filter)
export async function GET(request: NextRequest) {
  const authCheck = await requirePermission('customers.view');
  if (!authCheck.authorized) return authCheck.response;

  try {
    const { searchParams } = new URL(request.url);
    const operatorScope = await resolveSessionOperatorScope(authCheck.session);
    const requestedRouterId = searchParams.get('routerId');
    const unassigned = requestedRouterId === 'global';
    const scope = buildPppoeScopeWhere(operatorScope, unassigned ? null : requestedRouterId);
    const area = searchParams.get('areaId');
    if (!scope.allowed || (unassigned && !operatorScope.isGlobal) || (area && area !== 'all' && operatorScope.allowedAreaId && area !== operatorScope.allowedAreaId)) {
      return NextResponse.json({ success: false, error: 'ليس لديك صلاحية الوصول إلى مشتركي هذه الشبكة.' }, { status: 403 });
    }
    const session = searchParams.get('session');
    const paymentStatus = searchParams.get('paymentStatus');
    const includeDebt = searchParams.get('includeDebt') === '1';
    if (!validSubscriberFilters(session, paymentStatus)) return badRequest('مرشّح الدفع أو الاتصال غير صالح.');
    if (includeDebt || paymentStatus === 'paid' || paymentStatus === 'unpaid') {
      const permission = await checkPermission(authCheck.userId, 'invoices.view');
      if (!permission.authorized) return permission.response;
    }
    const users = await listPppoeUsers({
      session, paymentStatus, includeDebt,
      allowFleet: allowFleetStatus(operatorScope.isGlobal, requestedRouterId),
      status: searchParams.get('status'),
      search: searchParams.get('search'),
      profileId: searchParams.get('profileId'),
      scopeWhere: unassigned ? { routerId: null } : scope.where,
      areaId: area === 'all' ? null : area,
      installerId: searchParams.get('installerId'),
      page: searchParams.get('page') ? parseInt(searchParams.get('page')!, 10) : null,
      limit: searchParams.get('limit') ? parseInt(searchParams.get('limit')!, 10) : null,
      sortBy: searchParams.get('sortBy'),
      sortOrder: searchParams.get('sortOrder') as 'asc' | 'desc' | null,
    });
    return NextResponse.json(users, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    console.error('Get PPPoE users error:', error);
    return serverError();
  }
}

// POST - Create new PPPoE user
export async function POST(request: NextRequest) {
  const authCheck = await requirePermission('customers.create');
  if (!authCheck.authorized) return authCheck.response;
  const session = authCheck.session;

  try {
    const body = await request.json().catch(() => null);
    if (!validSubscriberBody(body)) return badRequest('بيانات المشترك غير صالحة.');
    if (body.phone) {
      const digits = yemenMobile(body.phone);
      if (!digits) return badRequest('رقم الجوال اليمني غير صحيح');
      body.phone = '+' + digits;
    }
    const { profileId, name, phone, pppoeCustomerId, noPppoeAccount } = body;
    if (!profileId) {
      return badRequest('Missing required field: profileId');
    }
    const operatorScope = await resolveSessionOperatorScope(session);
    if (!canAccessPppoeRecord(operatorScope, body)) {
      return NextResponse.json({ success: false, error: 'ليس لديك صلاحية إضافة مشتركين على هذه الشبكة.' }, { status: 403 });
    }
    if (!noPppoeAccount && (!body.username || !body.password)) {
      return badRequest('اسم المستخدم وكلمة المرور مطلوبان لحساب PPPoE.');
    }
    if (!pppoeCustomerId && (!name || !phone)) {
      return badRequest('الاسم ورقم الهاتف مطلوبان عند عدم الربط بمشترك قائم.');
    }
    if (!body.idCardPhoto) {
      return badRequest('يرجى إرفاق صورة الهوية.');
    }
    if (!body.latitude || !body.longitude) {
      return badRequest('إحداثيات موقع المشترك (GPS) مطلوبة.');
    }

    const result = await createPppoeUser(body, session, request, operatorScope);
    return created({ success: true, ...result });
  } catch (error: unknown) {
    const err = error as { code?: string; message?: string };
    if (err.code === 'DUPLICATE_USERNAME') return conflict(err.message!);
    if (err.code === 'NOT_FOUND') return notFound(err.message);
    if (err.code === 'VALIDATION') return badRequest(err.message!);
    if (err.code === 'FORBIDDEN') return NextResponse.json({ error: 'خارج نطاق الصلاحية.' }, { status: 403 });
    console.error('Create PPPoE user failed');
    return serverError();
  }
}

// PUT - Update PPPoE user
export async function PUT(request: NextRequest) {
  const authCheck = await requirePermission('customers.edit');
  if (!authCheck.authorized) return authCheck.response;
  const session = authCheck.session;

  try {
    const body = await request.json().catch(() => null);
    if (!validSubscriberBody(body)) return badRequest('بيانات المشترك غير صالحة.');
    if (body.phone) {
      const digits = yemenMobile(body.phone);
      if (!digits) return badRequest('رقم الجوال اليمني غير صحيح');
      body.phone = '+' + digits;
    }
    if (!body.id) return badRequest('User ID is required');

    const user = await updatePppoeUser(body, session, request);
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

// DELETE - Remove PPPoE user (requires SUPER_ADMIN role + password confirmation)
export async function DELETE(request: NextRequest) {
  const authCheck = await requirePermission('customers.delete');
  if (!authCheck.authorized) return authCheck.response;
  const session = authCheck.session;

  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    const body = await request.json().catch(() => null);
    const userIds: unknown = body?.userIds;
    const batch = userIds !== undefined;
    if (batch) {
      if (id !== null || !Array.isArray(userIds) || !userIds.length || userIds.length > 500 ||
          userIds.some(value => typeof value !== 'string' || !value.trim() || value.length > 191) ||
          new Set(userIds).size !== userIds.length) {
        return badRequest('اختر من مشترك واحد إلى 500 مشترك دون تكرار.');
      }
    } else if (!id?.trim()) return badRequest('رقم المشترك مطلوب.');

    const confirmPassword = body?.confirmPassword;
    if (typeof confirmPassword !== 'string' || !confirmPassword.trim()) {
      return badRequest('كلمة مرور المسؤول الأعلى مطلوبة لحذف المشترك.');
    }

    // Verify the logged-in admin's password
    const adminId = (session.user as any)?.id;
    if (!adminId) return unauthorized();

    const admin = await prisma.adminUser.findUnique({ where: { id: adminId } });
    if (!admin?.isActive) return unauthorized();

    // Only SUPER_ADMIN can delete customers
    if (admin.role !== 'SUPER_ADMIN') {
      return badRequest('حذف المشتركين متاح للمدير العام فقط.');
    }

    const isValid = await bcrypt.compare(confirmPassword, admin.password);
    if (!isValid) {
      return badRequest('كلمة مرور المدير العام غير صحيحة. تم إلغاء حذف المشترك.');
    }

    // Only a single id uses the existing all-status path. A batch always
    // rechecks the stopped state, even when it contains only one subscriber.
    if (Array.isArray(userIds)) {
      const results = [];
      for (const userId of userIds) {
        try {
          await deletePppoeUser(userId, session, request, true);
          results.push({ id: userId, deleted: true });
        } catch (error) {
          results.push({ id: userId, deleted: false, error: error instanceof SubscriberDeletionConflict
            ? error.message : 'تعذّر حذف المشترك. راجع حالته وحدّث القائمة.' });
        }
      }
      const deleted = results.filter(row => row.deleted).length;
      return ok({ success: true, deleted, failed: results.length - deleted, results });
    }
    const result = await deletePppoeUser(id!, session, request);
    return ok({ success: true, message: 'User deleted successfully', ...result });
  } catch (error: unknown) {
    const err = error as { code?: string; message?: string };
    if (error instanceof SubscriberDeletionConflict) return conflict(error.message);
    if (err.code === 'NOT_FOUND') return notFound(err.message);
    console.error('Delete PPPoE user error:', error);
    return serverError();
  }
}
