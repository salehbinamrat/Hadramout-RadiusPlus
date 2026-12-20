import { NextRequest, NextResponse } from 'next/server';
import { assignedPermissionsForEditor, getUserPermissions, setUserPermissions, resetUserPermissionsToRole } from '@/server/auth/permissions';
import { checkAuth, requirePermission } from '@/server/middleware/api-auth';

/**
 * GET /api/admin/users/[id]/permissions - Get user's permissions
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;

    // Everyone may read their own permissions: the sidebar and the admin
    // app build their menus from them. Requiring users.view here gave
    // Keuangan, Customer Service and Marketing a 403 and an empty sidebar.
    // Reading someone else's still needs users.view.
    const self = await checkAuth();
    if (!self.authorized) return self.response;
    if (self.userId !== id) {
      const auth = await requirePermission('users.view', 'global');
      if (!auth.authorized) return auth.response;
    }
    
    if (!id || id === 'undefined' || id === 'null') {
      return NextResponse.json({
        success: false,
        error: 'Invalid user ID',
        permissions: []
      }, { status: 400 });
    }

    const permissions = self.userId === id ? await getUserPermissions(id) : await assignedPermissionsForEditor(id);
    const identity = self.userId === id
      ? { userId: id, global: self.session.user.role === 'SUPER_ADMIN', role: self.session.user.role }
      : { userId: self.userId, subjectId: id };

    return NextResponse.json({
      success: true,
      permissions, ...identity,
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error: any) {
    console.error('Get user permissions error:', error);
    return NextResponse.json({ success: false, permissions: [], error: 'تعذّر تحميل الصلاحيات.' }, { status: 503 });
  }
}

/**
 * PUT /api/admin/users/[id]/permissions - Update user's custom permissions
 */
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requirePermission('users.permissions', 'global');
    if (!auth.authorized) return auth.response;

    const { id } = await params;
    const body = await request.json();
    const { permissions } = body;

    if (!Array.isArray(permissions)) {
      return NextResponse.json(
        { success: false, error: 'Permissions must be an array' },
        { status: 400 }
      );
    }

    if (!await setUserPermissions(id, permissions)) {
      return NextResponse.json({ success: false, error: 'قائمة الصلاحيات فارغة أو غير صالحة.' }, { status: 400 });
    }

    return NextResponse.json({
      success: true,
      message: 'Permissions updated successfully',
    });
  } catch (error: any) {
    console.error('Update user permissions error:', error);
    return NextResponse.json(
      { success: false, error: 'Internal server error' },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/admin/users/[id]/permissions - Reset to role template
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requirePermission('users.permissions', 'global');
    if (!auth.authorized) return auth.response;

    const { id } = await params;
    await resetUserPermissionsToRole(id);

    return NextResponse.json({
      success: true,
      message: 'Permissions reset to role template',
    });
  } catch (error: any) {
    console.error('Reset user permissions error:', error);
    return NextResponse.json(
      { success: false, error: 'Internal server error' },
      { status: 500 }
    );
  }
}
