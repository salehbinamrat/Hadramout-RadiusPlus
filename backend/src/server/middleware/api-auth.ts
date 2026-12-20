import 'server-only'
import { getServerSession, Session } from 'next-auth';
import { authOptions } from '@/server/auth/config';
import { hasPermission, hasAnyPermission, isSuperAdmin } from '@/server/auth/permissions';
import { prisma } from '@/server/db/client';
import { NextResponse } from 'next/server';

// Type definitions for auth check results
type AuthorizedResult = {
  authorized: true;
  session: Session;
  userId: string;
  response?: never;
};

type UnauthorizedResult = {
  authorized: false;
  response: NextResponse;
  session?: never;
  userId?: never;
};

export type AuthCheckResult = AuthorizedResult | UnauthorizedResult;

/**
 * Check if user is authenticated
 */
export async function checkAuth(): Promise<AuthCheckResult> {
  const session = await getServerSession(authOptions);
  
  const id = session?.user?.id;
  if (!session?.user || typeof id !== 'string' || !id.trim()) {
    return { authorized: false, response: NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 }) };
  }

  // An authenticated cookie identifies the caller, but staff access, including
  // checkAuth-only endpoints, ends on deactivation or a change of role.
  try {
    const account = await prisma.adminUser.findUnique({
      where: { id }, select: { id: true, username: true, name: true, email: true, isActive: true, role: true },
    });
    if (account?.id !== id || !account.isActive || account.role !== session.user.role) {
      return denied();
    }
    const { username, role, name, email } = account;
    return {
      authorized: true, userId: id,
      session: { ...session, user: { ...session.user, id, username, role, name, email } },
    };
  } catch {
    return { authorized: false, response: NextResponse.json(
      { success: false, error: 'تعذّر التحقق من الحساب.' }, { status: 503 },
    ) };
  }
}

function denied(): UnauthorizedResult {
  return { authorized: false, response: NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 }) };
}

// Permission check result types
type PermissionGrantedResult = {
  authorized: true;
  response?: never;
};

type PermissionDeniedResult = {
  authorized: false;
  response: NextResponse;
};

type PermissionCheckResult = PermissionGrantedResult | PermissionDeniedResult;

/**
 * Check if user has required permission
 * Super Admin bypasses all permission checks
 */
export async function checkPermission(userId: string, permissionKey: string): Promise<PermissionCheckResult> {
  // Check if Super Admin (has all permissions)
  const isSuper = await isSuperAdmin(userId);
  if (isSuper) {
    return { authorized: true };
  }

  const hasAccess = await hasPermission(userId, permissionKey);
  
  if (!hasAccess) {
    return {
      authorized: false,
      response: NextResponse.json(
        { success: false, error: 'Forbidden: Insufficient permissions' },
        { status: 403 }
      ),
    };
  }

  return { authorized: true };
}

/**
 * Combined check: Auth + Permission
 * Usage in API routes:
 * 
 * const authCheck = await requirePermission('users.create');
 * if (!authCheck.authorized) return authCheck.response;
 */
export async function requirePermission(permissionKey: string, scope?: 'global'): Promise<AuthCheckResult> {
  // First check authentication
  const authCheck = await checkAuth();
  if (!authCheck.authorized) {
    return authCheck;
  }

  if (authCheck.session.user.role === 'SUPER_ADMIN') return authCheck;
  // A menu grant cannot give branch staff access to an unpartitioned resource.
  if (scope === 'global' || !(await hasPermission(authCheck.userId, permissionKey))) return denied();
  return authCheck;
}

/**
 * Combined check: Auth + ANY of the given permissions
 * Useful for routes shared by roles with different permission sets
 * (e.g. sync router-list: network.view for TECHNICIAN, customers.view for CUSTOMER_SERVICE).
 *
 * Usage in API routes:
 *
 * const authCheck = await requireAnyPermission(['network.view', 'customers.view']);
 * if (!authCheck.authorized) return authCheck.response;
 */
export async function requireAnyPermission(permissionKeys: string[]): Promise<AuthCheckResult> {
  // First check authentication
  const authCheck = await checkAuth();
  if (!authCheck.authorized) {
    return authCheck;
  }

  // Super Admin bypasses all permission checks
  const isSuper = authCheck.session.user.role === 'SUPER_ADMIN';
  if (!isSuper) {
    const hasAccess = await hasAnyPermission(authCheck.userId, permissionKeys);
    if (!hasAccess) {
      return {
        authorized: false,
        response: NextResponse.json(
          { success: false, error: 'Forbidden: Insufficient permissions' },
          { status: 403 }
        ),
      };
    }
  }

  return {
    authorized: true,
    session: authCheck.session,
    userId: authCheck.userId,
  };
}
