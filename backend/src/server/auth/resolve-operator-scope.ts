import { prisma } from '@/server/db/client';
import { buildOperatorScope, createDeniedScope, type OperatorScope } from './tenant-scope';

/**
 * Resolves the authoritative OperatorScope from the live adminUser database
 * record for a NextAuth session, ensuring disabled accounts, revoked roles,
 * or narrowed scopes take effect immediately without relying on stale JWT claims.
 *
 * Security invariant (Order 02 — P0):
 *  - Missing session / missing DB user / `isActive === false` / DB error
 *    ALWAYS fails closed to `createDeniedScope` (never widens to global).
 */
export async function resolveSessionOperatorScope(
  session: { user?: { id?: string; username?: string; role?: string } } | null | undefined,
): Promise<OperatorScope> {
  const userId = session?.user?.id;
  if (!userId) {
    return createDeniedScope('anonymous', 'VIEWER');
  }

  try {
    const dbUser = await prisma.adminUser.findUnique({
      where: { id: userId },
      select: {
        id: true,
        username: true,
        role: true,
        isActive: true,
        areaId: true,
        collectorRouterIds: true,
      },
    });
    if (!dbUser || dbUser.isActive === false) {
      return createDeniedScope(userId, dbUser?.role || session?.user?.role || 'VIEWER', dbUser?.username || session?.user?.username || '');
    }
    return buildOperatorScope(dbUser);
  } catch (err) {
    console.error('[OperatorScope] Failed to resolve operator scope from DB — failing closed:', err);
    return createDeniedScope(userId, session?.user?.role || 'VIEWER', session?.user?.username || '');
  }
}
