import { NextRequest, NextResponse } from 'next/server';
import { getRolePermissions } from '@/server/auth/permissions';
import { requirePermission } from '@/server/middleware/api-auth';
import { AdminRole } from '@prisma/client';

/**
 * GET /api/permissions/role/[role] - Get permissions template for a role
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ role: string }> }
) {
  try {
    const auth = await requirePermission('users.permissions', 'global');
    if (!auth.authorized) return auth.response;
    const { role } = await params;
    const roleUpper = role.toUpperCase() as AdminRole;

    const validRoles = Object.values(AdminRole);
    if (!validRoles.includes(roleUpper)) {
      return NextResponse.json(
        { success: false, error: 'Invalid role' },
        { status: 400 }
      );
    }

    const permissions = await getRolePermissions(roleUpper);

    return NextResponse.json({
      success: true,
      role: roleUpper,
      permissions,
    });
  } catch (error: any) {
    console.error('Get role permissions error:', error);
    return NextResponse.json(
      { success: false, error: 'تعذّر تحميل الصلاحيات.' },
      { status: 500 }
    );
  }
}
