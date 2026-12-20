import { NextRequest, NextResponse } from 'next/server';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { buildPppoeScopeWhere } from '@/server/auth/tenant-scope';
import { requirePermission } from '@/server/middleware/api-auth';
import { allowFleetStatus } from '@/server/services/subscriber-register';
import { serverError } from '@/lib/api-response';
import { prisma } from '@/server/db/client';
import { onlineRouterSelect } from '@/server/services/radius/access-policy';
import { resolveOnlineUsernames } from '@/server/services/radius/online-status.service';

/**
 * GET /api/pppoe/users/online-status
 * Lightweight endpoint — returns online usernames + status map for realtime polling.
 * Used for realtime polling on admin/pppoe/users page so online/offline status
 * and isolated/active/stop status update without full page reload.
 *
 * Query params:
 *   usernames (optional, comma-separated) — restrict to specific usernames
 *
 * Response:
 *   {
 *     online: string[],
 *     onlineCount: number,
 *     total: number,
 *     statusMap: Record<username, status>,  // active | isolated | blocked | stop
 *     timestamp: string
 *   }
 */
export async function GET(request: NextRequest) {
  const authCheck = await requirePermission('customers.view');
  if (!authCheck.authorized) return authCheck.response;

  try {
    const { searchParams } = new URL(request.url);
    const usernamesParam = searchParams.get('usernames');

    const routerId = searchParams.get('routerId');
    const operator = await resolveSessionOperatorScope(authCheck.session);
    const scope = buildPppoeScopeWhere(operator, routerId === 'global' ? null : routerId);
    if (!scope.allowed || (routerId === 'global' && !operator.isGlobal)) {
      return NextResponse.json({ error: 'ليست لديك صلاحية عرض هذه الشبكة.' }, { status: 403 });
    }
    const usernames = usernamesParam?.split(',').map(name => name.trim()).filter(Boolean);
    const users = await prisma.pppoeUser.findMany({
      where: {
        AND: [scope.where],
        ...(routerId === 'global' ? { routerId: null } : {}),
        ...(usernames ? { username: { in: usernames } } : {}),
      },
      select: { username: true, status: true, router: { select: onlineRouterSelect } },
    });
    const statusMap = Object.fromEntries(users.map(row => [row.username, row.status]));
    const online = [...await resolveOnlineUsernames(users.filter(row => row.status !== 'stop'), allowFleetStatus(operator.isGlobal, routerId))];
    return NextResponse.json({
      online,
      onlineCount: online.length,
      total: users.length,
      statusMap,
      timestamp: new Date().toISOString(),
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    console.error('Online status error:', error);
    return serverError();
  }
}
