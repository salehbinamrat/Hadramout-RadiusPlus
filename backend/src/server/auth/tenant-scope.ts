/**
 * Network-Owner / Tenant Scope Isolation — Hadramout RADIUS
 *
 * Enforces strict fail-closed data, router, branch, and revenue isolation for
 * scoped operators (network owners, branch managers, collectors, regional
 * admins, viewers) while preserving global visibility strictly for active
 * `SUPER_ADMIN` accounts.
 *
 * Uses existing `adminUser.areaId` (branch) and `adminUser.collectorRouterIds`
 * (assigned router/network IDs) so zero schema redesign or parallel auth model
 * is required.
 */

export interface OperatorScope {
  userId: string;
  username: string;
  role: string;
  isGlobal: boolean;
  isDenied: boolean;
  allowedRouterIds: string[] | null; // null ONLY when isGlobal === true; [] when denied/unassigned
  allowedAreaId: string | null;      // null when global or unassigned
}

export function createDeniedScope(
  userId = 'denied',
  role = 'VIEWER',
  username = '',
): OperatorScope {
  return {
    userId,
    username,
    role: String(role || 'VIEWER').toUpperCase(),
    isGlobal: false,
    isDenied: true,
    allowedRouterIds: [],
    allowedAreaId: null,
  };
}

export function parseRouterIdList(raw: unknown): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return [
      ...new Set(
        raw
          .map((item) => (typeof item === 'string' ? item.trim() : ''))
          .filter((id) => id.length > 0),
      ),
    ];
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return [
          ...new Set(
            parsed
              .map((item) => (typeof item === 'string' ? item.trim() : ''))
              .filter((id) => id.length > 0),
          ),
        ];
      }
    } catch {
      return [
        ...new Set(
          trimmed
            .split(',')
            .map((s) => s.trim())
            .filter((id) => id.length > 0),
        ),
      ];
    }
  }
  return [];
}

/**
 * Pure fail-closed scope evaluator from an admin user record (easy to unit-test without DB).
 *
 * Security invariants (Order 02 — P0):
 *  1. Only an active `SUPER_ADMIN` receives `isGlobal: true` and `allowedRouterIds: null`.
 *  2. Inactive accounts (`isActive === false`) or missing/anonymous IDs are ALWAYS denied.
 *  3. Any non-SUPER_ADMIN (`ADMIN`, `OPERATOR`, `COLLECTOR`, `VIEWER`, etc.) NEVER receives
 *     `isGlobal: true` or `allowedRouterIds: null`. If they have no assigned routers,
 *     `allowedRouterIds` is `[]` (fail-closed for router-scoped resources), even if `areaId`
 *     is set.
 */
export function buildOperatorScope(user: {
  id?: string | null;
  username?: string | null;
  role?: string | null;
  isActive?: boolean | null;
  areaId?: string | null;
  collectorRouterIds?: unknown;
}): OperatorScope {
  const userId = typeof user.id === 'string' ? user.id.trim() : '';
  const username = user.username ? String(user.username).trim() : '';
  const role = String(user.role || 'VIEWER').toUpperCase();

  // Fail closed on missing/anonymous user or disabled account
  if (!userId || userId === 'anonymous' || user.isActive === false) {
    return createDeniedScope(userId || 'anonymous', role, username);
  }

  // Only active SUPER_ADMIN retains global visibility across all networks/branches
  if (role === 'SUPER_ADMIN') {
    return {
      userId,
      username,
      role,
      isGlobal: true,
      isDenied: false,
      allowedRouterIds: null,
      allowedAreaId: null,
    };
  }

  const routerIds = parseRouterIdList(user.collectorRouterIds);
  const areaId = user.areaId ? String(user.areaId).trim() || null : null;
  const hasAnyScope = routerIds.length > 0 || Boolean(areaId);

  return {
    userId,
    username,
    role,
    isGlobal: false,
    isDenied: !hasAnyScope,
    allowedRouterIds: routerIds,
    allowedAreaId: areaId,
  };
}

/**
 * Returns true if the operator is authorized to access a specific router/network.
 */
export function canAccessRouter(scope: OperatorScope, routerId: string | null | undefined): boolean {
  if (scope.isDenied) return false;
  if (scope.isGlobal) return true;
  if (!routerId) return false;
  if (!scope.allowedRouterIds || scope.allowedRouterIds.length === 0) return false;
  return scope.allowedRouterIds.includes(routerId);
}

/**
 * Returns true if the operator is authorized to access a specific area/branch.
 */
export function canAccessArea(scope: OperatorScope, areaId: string | null | undefined): boolean {
  if (scope.isDenied) return false;
  if (scope.isGlobal) return true;
  if (!areaId || !scope.allowedAreaId) return false;
  return scope.allowedAreaId === areaId;
}

/**
 * Returns true if the operator is authorized to access a PPPoE/customer record.
 * When BOTH `allowedRouterIds` and `allowedAreaId` are assigned to an operator,
 * BOTH constraints must match (strict intersection — never widens access).
 */
export function canAccessPppoeRecord(
  scope: OperatorScope,
  record: { routerId?: string | null; areaId?: string | null } | null | undefined,
): boolean {
  if (scope.isDenied) return false;
  if (scope.isGlobal) return true;
  if (!record) return false;

  const hasRouters = Array.isArray(scope.allowedRouterIds) && scope.allowedRouterIds.length > 0;
  const hasArea = Boolean(scope.allowedAreaId);

  if (hasRouters && hasArea) {
    return canAccessRouter(scope, record.routerId) && canAccessArea(scope, record.areaId);
  }
  if (hasRouters) {
    return canAccessRouter(scope, record.routerId);
  }
  if (hasArea) {
    return canAccessArea(scope, record.areaId);
  }
  return false;
}

/**
 * Builds a Prisma `where` constraint for router-scoped tables (`hotspotVoucher`, `router`, etc.).
 * If a requested `routerId` is outside the operator's allowed list (or the operator has no
 * authorized routers), returns `{ allowed: false, where: { [field]: '__DENIED__' } }`
 * so callers fail closed (empty result or 403) instead of widening access.
 */
export function intersectRouterScope(
  scope: OperatorScope,
  requestedRouterId?: string | null,
  field: 'id' | 'routerId' = 'routerId',
): { allowed: boolean; where: Record<string, unknown> } {
  const cleanRequested = requestedRouterId && requestedRouterId !== 'all' ? requestedRouterId.trim() : null;

  if (scope.isDenied) {
    return { allowed: false, where: { [field]: '__DENIED__' } };
  }

  if (scope.isGlobal) {
    return {
      allowed: true,
      where: cleanRequested ? { [field]: cleanRequested } : {},
    };
  }

  if (!scope.allowedRouterIds || scope.allowedRouterIds.length === 0) {
    return { allowed: false, where: { [field]: '__DENIED__' } };
  }

  if (cleanRequested) {
    if (!scope.allowedRouterIds.includes(cleanRequested)) {
      return { allowed: false, where: { [field]: '__DENIED__' } };
    }
    return { allowed: true, where: { [field]: cleanRequested } };
  }

  return {
    allowed: true,
    where: { [field]: { in: scope.allowedRouterIds } },
  };
}

/**
 * Builds a Prisma `where` constraint for PPPoE-scoped tables (`pppoeUser`, or nested `user` on `invoice`).
 * - Global SUPER_ADMIN: unrestricted (or filtered by optional `requestedRouterId`).
 * - Both `allowedRouterIds` AND `allowedAreaId`: strict intersection (`routerId` AND `areaId`).
 * - Router-only operator: restricted to `allowedRouterIds` (intersected with `requestedRouterId`).
 * - Area-only operator (e.g., branch manager with `areaId` and no explicit router list): restricted to `areaId`
 *   (unless a specific `requestedRouterId` is requested, which is denied).
 * - Denied/unassigned operator: fails closed with `{ id: '__DENIED__' }`.
 */
export function buildPppoeScopeWhere(
  scope: OperatorScope,
  requestedRouterId?: string | null,
): { allowed: boolean; where: Record<string, unknown> } {
  const cleanRequested =
    requestedRouterId && requestedRouterId !== 'all' ? requestedRouterId.trim() : null;

  if (scope.isDenied) {
    return { allowed: false, where: { id: '__DENIED__' } };
  }

  if (scope.isGlobal) {
    return {
      allowed: true,
      where: cleanRequested ? { routerId: cleanRequested } : {},
    };
  }

  const hasRouters = Array.isArray(scope.allowedRouterIds) && scope.allowedRouterIds.length > 0;
  const areaConstraint = scope.allowedAreaId ? { areaId: scope.allowedAreaId } : {};

  if (cleanRequested) {
    if (!hasRouters || !scope.allowedRouterIds!.includes(cleanRequested)) {
      return { allowed: false, where: { id: '__DENIED__' } };
    }
    return { allowed: true, where: { routerId: cleanRequested, ...areaConstraint } };
  }

  if (hasRouters) {
    return {
      allowed: true,
      where: { routerId: { in: scope.allowedRouterIds }, ...areaConstraint },
    };
  }

  if (scope.allowedAreaId) {
    return { allowed: true, where: { areaId: scope.allowedAreaId } };
  }

  return { allowed: false, where: { id: '__DENIED__' } };
}

/**
 * Sanitizes a CSV cell value against spreadsheet formula injection (=, +, -, @, TAB, CR)
 * and quotes it safely per RFC 4180.
 */
export function sanitizeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}
