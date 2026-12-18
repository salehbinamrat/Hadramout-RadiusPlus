/**
 * Centralized Ownership & Auth-Mode Write Policy Guard
 * Hadramout RADIUS — P0 Core Central Policy
 *
 * Enforces strict separation between centralized RADIUS accounts and local MikroTik accounts:
 * 1. RADIUS vouchers & RADIUS PPPoE accounts MUST NEVER be created, copied, synced,
 *    or mutated inside MikroTik `/ip/hotspot/user`, `/ppp/secret`, or User Manager.
 * 2. Both the account's own ownership/auth type AND the target router's `authMode`
 *    must be verified before any local MikroTik write is permitted.
 * 3. Unknown / unclassified account types are REJECTED (Fail-Closed) for local writes.
 * 4. Unassigned vouchers (no explicit local routerId) MUST NEVER fan out to local routers.
 */

export type AccountAuthOwnership = 'radius' | 'local' | 'unknown';
export type LocalMikrotikTarget = 'hotspot_user' | 'ppp_secret' | 'user_manager';

export interface RouterAuthModeLike {
  id: string;
  name?: string | null;
  authMode?: string | null;
  isActive?: boolean | null;
}

export interface AccountOwnershipContext {
  accountId?: string | null;
  username?: string | null;
  /** Explicit ownership/auth classification of the account itself */
  accountAuthType?: AccountAuthOwnership | string | null;
  /** Assigned router ID on the account (required for local hotspot vouchers) */
  assignedRouterId?: string | null;
  /** Whether the account is known to exist in centralized RADIUS tables (hotspotVoucher / radcheck) */
  isRadiusManaged?: boolean;
}

export interface LocalRouterGuardDecision {
  allowed: boolean;
  reason?: string;
  code?:
    | 'ALLOWED_LOCAL'
    | 'TARGET_UNKNOWN'
    | 'ROUTER_MISSING'
    | 'ROUTER_INACTIVE'
    | 'ROUTER_NOT_LOCAL'
    | 'USER_MANAGER_FORBIDDEN'
    | 'ACCOUNT_RADIUS_OWNED'
    | 'ACCOUNT_TYPE_UNKNOWN'
    | 'ROUTER_SCOPE_MISMATCH';
}

export function isExplicitLocalAuthMode(authMode: string | null | undefined): boolean {
  return String(authMode || '').trim().toLowerCase() === 'local';
}

export function normalizeAccountAuthOwnership(
  value: string | null | undefined,
): AccountAuthOwnership {
  const normalized = String(value || '').trim().toLowerCase();
  if (normalized === 'radius') return 'radius';
  if (normalized === 'local') return 'local';
  return 'unknown';
}

/**
 * Unified central policy check for any local write to MikroTik
 * (`/ip/hotspot/user`, `/ppp/secret`, or `/tool/user-manager`).
 */
export function evaluateCentralAccountWritePolicy(params: {
  target: LocalMikrotikTarget;
  router: RouterAuthModeLike | null | undefined;
  account?: AccountOwnershipContext | null;
}): LocalRouterGuardDecision {
  const { target, router, account } = params;

  // User Manager copies of RADIUS accounts are strictly prohibited unconditionally
  if (target === 'user_manager') {
    return {
      allowed: false,
      code: 'USER_MANAGER_FORBIDDEN',
      reason: 'Blocked MikroTik User Manager write: Hadramout RADIUS is the sole central authority.',
    };
  }

  // Runtime callers must not bypass the guard with an unknown target.
  if (target !== 'hotspot_user' && target !== 'ppp_secret') {
    return { allowed: false, code: 'TARGET_UNKNOWN', reason: 'Unknown local MikroTik write target' };
  }

  if (!router || typeof router.id !== 'string' || !router.id.trim()) {
    return {
      allowed: false,
      code: 'ROUTER_MISSING',
      reason: 'Router not found',
    };
  }

  if (router.isActive === false) {
    return {
      allowed: false,
      code: 'ROUTER_INACTIVE',
      reason: `Router ${router.name || router.id} is inactive`,
    };
  }

  // Router must explicitly be configured as local mode (never default null/undefined to local)
  if (!isExplicitLocalAuthMode(router.authMode)) {
    return {
      allowed: false,
      code: 'ROUTER_NOT_LOCAL',
      reason: `Blocked local MikroTik ${target} write for RADIUS-mode router "${router.name || router.id}" (authMode=${router.authMode || 'radius'}). Accounts are managed centrally by FreeRADIUS.`,
    };
  }

  // Verify account ownership & auth type — never rely on router setting alone
  if (!account) {
    return { allowed: false, code: 'ACCOUNT_TYPE_UNKNOWN', reason: 'Account ownership is required for local writes' };
  }
  {
    const ownership = normalizeAccountAuthOwnership(account.accountAuthType);

    if (account.isRadiusManaged || ownership === 'radius') {
      return {
        allowed: false,
        code: 'ACCOUNT_RADIUS_OWNED',
        reason: `Blocked local MikroTik ${target} write for RADIUS-owned account "${account.username || account.accountId || 'unknown'}". RADIUS accounts must never be copied to MikroTik.`,
      };
    }

    if (ownership === 'unknown' || account.isRadiusManaged !== false) {
      return {
        allowed: false,
        code: 'ACCOUNT_TYPE_UNKNOWN',
        reason: `Blocked local MikroTik ${target} write for account "${account.username || account.accountId || 'unknown'}": account auth type is unknown (Fail-Closed).`,
      };
    }

    if (!account.assignedRouterId || account.assignedRouterId !== router.id) {
      return {
        allowed: false,
        code: 'ROUTER_SCOPE_MISMATCH',
        reason: `Blocked local MikroTik ${target} write: account "${account.username || account.accountId || 'unknown'}" is scoped to router ${account.assignedRouterId}, not ${router.id}.`,
      };
    }
  }

  return { allowed: true, code: 'ALLOWED_LOCAL' };
}

/**
 * Backward-compatible guard for local Hotspot writes.
 * Optionally accepts account ownership context for strict dual-check enforcement.
 */
export function evaluateLocalHotspotWriteGuard(
  router: RouterAuthModeLike | null | undefined,
  account?: AccountOwnershipContext | null,
): LocalRouterGuardDecision {
  return evaluateCentralAccountWritePolicy({
    target: 'hotspot_user',
    router,
    account,
  });
}

/**
 * Guard for local PPPoE `/ppp/secret` writes.
 */
export function evaluateLocalPppSecretWriteGuard(
  router: RouterAuthModeLike | null | undefined,
  account?: AccountOwnershipContext | null,
): LocalRouterGuardDecision {
  return evaluateCentralAccountWritePolicy({
    target: 'ppp_secret',
    router,
    account,
  });
}
