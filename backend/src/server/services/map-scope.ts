import { createHash } from 'node:crypto';
import type { OperatorScope } from '@/server/auth/tenant-scope';

/** A change detector for joining pages. Never used in place of live permission checks. */
export function mapScopeToken(scope: OperatorScope, routerId: string | null = null): string {
  return createHash('sha256').update(JSON.stringify([
    scope.userId, scope.role, scope.isGlobal, scope.allowedAreaId,
    scope.allowedRouterIds ? [...scope.allowedRouterIds].sort() : null,
    routerId && routerId !== 'all' ? routerId.trim() : '',
  ])).digest('base64url');
}

// The stored (0,0) pair marks an unset location. A single zero is valid.
export const located = {
  latitude: { gte: -90, lte: 90 },
  longitude: { gte: -180, lte: 180 },
  NOT: { latitude: 0, longitude: 0 },
};

export function mapPagination(page: number, limit: number, total: number) {
  const totalPages = Math.ceil(total / limit);
  return { page, limit, total, totalPages, hasMore: page < totalPages };
}
