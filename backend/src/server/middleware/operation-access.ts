import { NextResponse } from 'next/server';
import type { AuthCheckResult } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { canAccessRouter } from '@/server/auth/tenant-scope';

type OperationResult =
  | Extract<AuthCheckResult, { authorized: false }>
  | (Extract<AuthCheckResult, { authorized: true }> & { isGlobal: boolean });

// Machine-wide services, archives and shared topologies have no reliable branch
// key. A permission alone must never grant access to another operator's data.
async function operation(check: Promise<AuthCheckResult>, router?: Promise<{ id: string }>): Promise<OperationResult> {
  const auth = await check;
  if (!auth.authorized) return auth;
  const scope = await resolveSessionOperatorScope(auth.session);
  const allowed = !scope.isDenied && scope.userId === auth.userId && auth.session.user.id === auth.userId &&
    scope.role === auth.session.user.role &&
    (router ? canAccessRouter(scope, (await router).id) : scope.isGlobal);
  if (allowed) return { ...auth, isGlobal: scope.isGlobal };
  return {
    authorized: false,
    response: NextResponse.json(
      { success: false, error: 'ليست لديك صلاحية لهذه العملية ضمن نطاقك الحالي.' },
      { status: 403, headers: { 'Cache-Control': 'private, no-store' } },
    ),
  };
}

export function requireGlobalOperation(check: Promise<AuthCheckResult>) {
  return operation(check);
}

export function requireRouterOperation(check: Promise<AuthCheckResult>, params: Promise<{ id: string }>) {
  return operation(check, params);
}
