import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { logActivity } from '@/server/services/activity-log.service';
import { requirePermission } from '@/server/middleware/api-auth';
import { cacheAside, invalidateKey, CACHE_KEYS, CACHE_TTL } from '@/server/cache/redis';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { buildPppoeScopeWhere } from '@/server/auth/tenant-scope';
import { requireGlobalOperation } from '@/server/middleware/operation-access';

const privateHeaders = { 'Cache-Control': 'private, no-store' };

export async function GET() {
  const authCheck = await requirePermission('customers.view');
  if (!authCheck.authorized) return authCheck.response;
  try {
    const scope = await resolveSessionOperatorScope(authCheck.session);
    const visible = buildPppoeScopeWhere(scope);
    if (!visible.allowed || scope.userId !== authCheck.userId || scope.role !== authCheck.session.user.role) {
      return NextResponse.json({ error: 'تعذّر الوصول إلى المناطق ضمن نطاق الحساب.' },
        { status: 403, headers: privateHeaders });
    }

    // Keep assigned areas visible even when empty. Router-only staff see
    // areas with a visible subscriber. Both count fields use that same scope.
    const load = async () => {
      const result = await prisma.pppoeArea.findMany({
        where: scope.isGlobal ? {} : scope.allowedAreaId
          ? { id: scope.allowedAreaId }
          : { users: { some: visible.where } },
        include: { _count: { select: { users: { where: visible.where } } } },
        orderBy: { name: 'asc' },
      });
      return result.map(area => ({ ...area, userCount: area._count.users }));
    };
    const areas = scope.isGlobal ? await cacheAside(CACHE_KEYS.areas, CACHE_TTL.static, load) : await load();
    return NextResponse.json({ areas, count: areas.length }, { headers: privateHeaders });
  } catch (error) {
    console.error('Get areas error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

// POST - Create new area
export async function POST(request: NextRequest) {
  try {
    const authCheck = await requireGlobalOperation(requirePermission('customers.edit'));
    if (!authCheck.authorized) return authCheck.response;
    const session = authCheck.session;
    const body = await request.json();
    const { name, description, isActive } = body;

    if (!name) {
      return NextResponse.json({ error: 'اسم المنطقة مطلوب' }, { status: 400 });
    }

    const existingArea = await prisma.pppoeArea.findUnique({
      where: { name },
    });

    if (existingArea) {
      return NextResponse.json({ error: `المنطقة "${name}" موجودة مسبقاً` }, { status: 400 });
    }

    const area = await prisma.pppoeArea.create({
      data: {
        id: crypto.randomUUID(),
        name,
        description: description || null,
        isActive: isActive !== false,
      },
    });

    // Log activity
    await logActivity({
      username: session?.user?.name || 'System',
      userRole: session?.user?.role,
      action: 'CREATE_AREA',
      description: `تم إنشاء المنطقة "${area.name}"`,
      module: 'pppoe',
      status: 'success',
      metadata: { areaId: area.id, areaName: area.name },
      request,
    });

    await invalidateKey(CACHE_KEYS.areas);
    return NextResponse.json({ area, success: true });
  } catch (error) {
    console.error('Create area error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

// PUT - Update area
export async function PUT(request: NextRequest) {
  try {
    const authCheck = await requireGlobalOperation(requirePermission('customers.edit'));
    if (!authCheck.authorized) return authCheck.response;
    const session = authCheck.session;
    const body = await request.json();
    const { id, name, description, isActive } = body;

    if (!id) {
      return NextResponse.json({ error: 'ID area مطلوب' }, { status: 400 });
    }

    if (!name) {
      return NextResponse.json({ error: 'اسم المنطقة مطلوب' }, { status: 400 });
    }

    const existingArea = await prisma.pppoeArea.findUnique({
      where: { id },
    });

    if (!existingArea) {
      return NextResponse.json({ error: 'Area غير موجود' }, { status: 404 });
    }

    if (name !== existingArea.name) {
      const conflictArea = await prisma.pppoeArea.findUnique({
        where: { name },
      });
      if (conflictArea) {
        return NextResponse.json({ error: `المنطقة "${name}" موجودة مسبقاً` }, { status: 400 });
      }
    }

    const area = await prisma.pppoeArea.update({
      where: { id },
      data: {
        name,
        description: description || null,
        isActive: isActive !== false,
      },
    });

    // Log activity
    await logActivity({
      username: session?.user?.name || 'System',
      userRole: session?.user?.role,
      action: 'UPDATE_AREA',
      description: `تم تحديث المنطقة "${area.name}"`,
      module: 'pppoe',
      status: 'success',
      metadata: { areaId: area.id, areaName: area.name },
      request,
    });

    await invalidateKey(CACHE_KEYS.areas);
    return NextResponse.json({ area, success: true });
  } catch (error) {
    console.error('Update area error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

// DELETE - Delete area
export async function DELETE(request: NextRequest) {
  try {
    const authCheck = await requireGlobalOperation(requirePermission('customers.delete'));
    if (!authCheck.authorized) return authCheck.response;
    const session = authCheck.session;
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json({ error: 'ID area مطلوب' }, { status: 400 });
    }

    const area = await prisma.pppoeArea.findUnique({
      where: { id },
      include: {
        _count: {
          select: { users: true, networkDevices: true, starlinkTerminals: true },
        },
      },
    });

    if (!area) {
      return NextResponse.json({ error: 'Area غير موجود' }, { status: 404 });
    }

    if (area._count.starlinkTerminals > 0) {
      return NextResponse.json({ error: 'انقل صحون ستارلينك المرتبطة قبل حذف المنطقة.' }, { status: 409 });
    }
    if (area._count.networkDevices > 0) {
      return NextResponse.json({ error: 'انقل الأجهزة المرتبطة من جرد الشبكة قبل حذف المنطقة.' }, { status: 409 });
    }
    if (area._count.users > 0) {
      return NextResponse.json(
        { error: `لا يمكن حذف المنطقة "${area.name}" لأنها لا تزال تضم ${area._count.users} مشترك` },
        { status: 400 }
      );
    }

    // A SetNull on an employee with both area and router assignments
    // would silently expand access. Recheck all links in the write itself.
    const removed = await prisma.pppoeArea.deleteMany({
      where: {
        id, users: { none: {} }, customers: { none: {} }, registrations: { none: {} },
        adminUsers: { none: {} }, technicianAreas: { none: {} },
        networkDevices: { none: {} }, starlinkTerminals: { none: {} },
      },
    });
    if (removed.count !== 1) {
      return NextResponse.json({ error: 'راجع ارتباطات الموظفين والفنيين والسجلات بالمنطقة قبل حذفها.' }, { status: 409 });
    }

    // Log activity
    await logActivity({
      username: session?.user?.name || 'System',
      userRole: session?.user?.role,
      action: 'DELETE_AREA',
      description: `تم حذف المنطقة "${area.name}"`,
      module: 'pppoe',
      status: 'success',
      metadata: { areaId: id, areaName: area.name },
      request,
    });

    await invalidateKey(CACHE_KEYS.areas);
    return NextResponse.json({ success: true, message: 'تم حذف المنطقة بنجاح' });
  } catch (error) {
    if ((error as {code?: string})?.code === 'P2003') {
      return NextResponse.json({ error: 'انقل السجلات المرتبطة بالمنطقة قبل حذفها.' }, { status: 409 });
    }
    console.error('Delete area error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
