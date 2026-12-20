import type { Prisma } from '@prisma/client';
import { buildOperatorScope, buildPppoeScopeWhere, type OperatorScope } from './tenant-scope';

// Once linked, the current subscriber assignment supersedes the original
// application address. An unassigned application has no router to match.
export function registrationScope(scope: OperatorScope): Prisma.registrationRequestWhereInput {
  const access = buildPppoeScopeWhere(scope);
  if (!access.allowed || scope.isDenied) return { id: { in: [] } };
  if (scope.isGlobal) return {};
  const conditions: Prisma.registrationRequestWhereInput[] = [
    { pppoeUser: { is: access.where } },
  ];
  if (scope.allowedAreaId && scope.allowedRouterIds?.length === 0) {
    conditions.push({ pppoeUserId: null, areaId: scope.allowedAreaId, status: { in: ['PENDING', 'REJECTED'] } });
  }
  return { OR: conditions };
}

// Serializable transactions keep this assignment stable through the decision.
export async function sameReviewer(tx: Prisma.TransactionClient, expected: OperatorScope) {
  const account = await tx.adminUser.findUnique({
    where: { id: expected.userId },
    select: { id: true, role: true, areaId: true, collectorRouterIds: true, isActive: true },
  });
  if (!account || !account.isActive || expected.isDenied) return false;
  const current = buildOperatorScope(account);
  return !current.isDenied && current.userId === expected.userId && current.role === expected.role &&
    current.allowedAreaId === expected.allowedAreaId &&
    JSON.stringify(current.allowedRouterIds) === JSON.stringify(expected.allowedRouterIds);
}
