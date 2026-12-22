import { yemenMobile } from '@/lib/yemen-phone';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import bcrypt from 'bcryptjs';
import { requirePermission } from '@/server/middleware/api-auth';
import { cleanRouterIds, NO_SCOPE_ERROR } from '@/server/auth/collector-scope';
import { permissionRows } from '@/server/auth/permission-write';
import { isSuperAdmin } from '@/server/auth/permissions';
import { accountEmail, INVALID_ACCOUNT_EMAIL, isDuplicateAdminEmail } from '@/server/services/account-email';

/**
 * GET /api/admin/users - Get all admin users
 */
export async function GET(_request: NextRequest) {
  const authCheck = await requirePermission('users.view', 'global');
  if (!authCheck.authorized) return authCheck.response;

  try {
    const users = await prisma.adminUser.findMany({
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        username: true,
        email: true,
        name: true,
        role: true,
        isActive: true,
        phone: true,
        areaId: true,
        collectorRouterIds: true,
        createdAt: true,
        updatedAt: true,
        lastLogin: true,
        userPermissions: {
          select: {
            permission: {
              select: {
                key: true,
              },
            },
          },
        },
      },
    });

    // Transform to include permissions array
    const usersWithPermissions = users.map(user => ({
      ...user,
      permissions: user.userPermissions.map(up => up.permission.key),
      userPermissions: undefined,
    }));

    return NextResponse.json({
      success: true,
      users: usersWithPermissions,
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error: any) {
    console.error('Get admin users error:', error);
    return NextResponse.json(
      { success: false, error: 'Internal server error' },
      { status: 500 }
    );
  }
}

/**
 * POST /api/admin/users - Create new admin user
 */
export async function POST(request: NextRequest) {
  const authCheck = await requirePermission('users.create', 'global');
  if (!authCheck.authorized) return authCheck.response;

  try {
    const body = await request.json();
    const { username, email, password, name, role, phone, isActive, permissions, areaId, collectorRouterIds } = body;

    if (!username || !password) {
      return NextResponse.json(
        { success: false, error: 'Missing required fields' },
        { status: 400 }
      );
    }

    const address = accountEmail.safeParse(email);
    if (!address.success) {
      return NextResponse.json({ success: false, error: INVALID_ACCOUNT_EMAIL }, { status: 400 });
    }

    const formattedPhone = phone ? yemenMobile(phone) : phone;
    if (phone && !formattedPhone) {
      return NextResponse.json({ error: 'رقم الجوال اليمني غير صحيح' }, { status: 400 });
    }

    // Validate role against allowlist
    // The AdminRole enum; OPERATOR, the old default, is not in it and made
    // the insert fail. TECHNICIAN is no longer created here: technicians live
    // in the technicians table (Kelola Teknisi), which work orders reference.
    const allowedRoles = ['FINANCE', 'CUSTOMER_SERVICE', 'MARKETING', 'SUPER_ADMIN', 'VIEWER', 'COLLECTOR'];
    const finalRole = role || 'CUSTOMER_SERVICE';
    if (finalRole === 'TECHNICIAN') {
      return NextResponse.json({ success: false, error: 'يُنشأ حساب الفني من قائمة الفنيين (إدارة الفنيين) وليس من قائمة الإدارة والصلاحيات.' }, { status: 400 });
    }
    if (!allowedRoles.includes(finalRole)) {
      return NextResponse.json(
        { success: false, error: 'Invalid role' },
        { status: 400 }
      );
    }

    // Prevent SUPER_ADMIN escalation unless caller is SUPER_ADMIN
    if (finalRole === 'SUPER_ADMIN') {
      const callerIsSuper = await isSuperAdmin(authCheck.userId);
      if (!callerIsSuper) {
        return NextResponse.json(
          { success: false, error: 'Cannot grant SUPER_ADMIN role' },
          { status: 403 }
        );
      }
    }

    const existing = await prisma.adminUser.findUnique({
      where: { username },
    });

    if (existing) {
      return NextResponse.json(
        { success: false, error: 'Username already exists' },
        { status: 400 }
      );
    }

    // A collector works on an area, a set of routers/NAS, or both.
    const routerIds = finalRole === 'COLLECTOR' ? (await cleanRouterIds(collectorRouterIds)) ?? [] : [];
    if (finalRole === 'COLLECTOR' && !areaId && !routerIds.length) {
      return NextResponse.json({ success: false, error: NO_SCOPE_ERROR }, { status: 400 });
    }

    // Hash password
    const hashedPassword = await bcrypt.hash(password, 10);

    const grants = permissions === undefined ? undefined : await permissionRows(permissions);
    if (grants === null) {
      return NextResponse.json({ success: false, error: 'حدّد صلاحيات صالحة أو استخدم قالب الدور.' }, { status: 400 });
    }
    const user = await prisma.adminUser.create({
      data: {
        ...(grants && { userPermissions: { createMany: { data: grants } } }),
        username,
        email: address.data ?? null,
        password: hashedPassword,
        name: name || username,
        role: finalRole,
        phone: formattedPhone || null,
        areaId: areaId || null,
        ...(finalRole === 'COLLECTOR' ? { collectorRouterIds: routerIds } : {}),
        isActive: isActive !== undefined ? isActive : true,
      },
      select: {
        id: true,
        username: true,
        email: true,
        name: true,
        role: true,
        isActive: true,
        phone: true,
        areaId: true,
        createdAt: true,
      },
    });

    return NextResponse.json({
      success: true,
      user: { ...user, permissions: permissions || [] },
    });
  } catch (error: any) {
    if (isDuplicateAdminEmail(error)) {
      return NextResponse.json({ success: false, error: 'البريد الإلكتروني مستخدم بالفعل.' }, { status: 409 });
    }
    console.error('Create admin user error:', error);
    return NextResponse.json(
      { success: false, error: 'Internal server error' },
      { status: 500 }
    );
  }
}
