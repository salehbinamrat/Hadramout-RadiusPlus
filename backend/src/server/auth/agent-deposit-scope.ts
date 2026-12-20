import type { Prisma } from '@prisma/client';
import type { OperatorScope } from './tenant-scope';

/** Agent accounts have a router, but no reliable area. An area constraint
 * cannot be satisfied by guessing from subscribers sharing that router. */
export function manualDepositScope(scope: OperatorScope): Prisma.agentDepositWhereInput | null {
  if (scope.isDenied) return null;
  if (scope.isGlobal) return { paymentGateway: 'manual' };
  if (scope.allowedAreaId || !scope.allowedRouterIds?.length) return null;
  return { paymentGateway: 'manual', agent: { routerId: { in: scope.allowedRouterIds } } };
}
