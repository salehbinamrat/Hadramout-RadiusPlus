import type { Prisma } from '@prisma/client';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { buildPppoeScopeWhere, canAccessPppoeRecord, canAccessRouter } from '@/server/auth/tenant-scope';
import { prisma } from '@/server/db/client';
import { onlineRouterSelect, subscriberRouterEvidence } from './radius/access-policy';
import { sendDisconnectRequest } from './radius/coa.service';
import { disconnectSessions } from './radius/verified-disconnect';

export class BulkScopeError extends Error {
  status: number;
  constructor(status = 403) {
    super('Subscriber selection unavailable');
    this.status = status;
  }
}

export function validBulkIds(ids: unknown): ids is string[] {
  return Array.isArray(ids) && ids.length > 0 &&
    ids.every(id => typeof id === 'string' && id.length > 0 && id.trim() === id && id.length <= 191);
}

export async function preparePppoeBulk(
  session: Parameters<typeof resolveSessionOperatorScope>[0],
  ids: string[],
  change: { routerId?: string | null; status?: string },
) {
  const scope = await resolveSessionOperatorScope(session);
  const filter = buildPppoeScopeWhere(scope);
  const moves = change.routerId !== undefined;
  const devices = moves || change.status !== undefined;
  if (!filter.allowed || (moves && !canAccessRouter(scope, change.routerId))) throw new BulkScopeError();
  const requested = new Set(ids);
  const where = { ...filter.where, id: { in: [...requested] },
    OR: [{ approvalStatus: null }, { approvalStatus: 'approved' }] };
  const users = await prisma.pppoeUser.findMany({
    where,
    select: {
      id: true, username: true, areaId: true, routerId: true, updatedAt: true, createdAt: true,
      status: true, approvalStatus: true, connectionType: true, password: devices, ipAddress: devices,
      profile: { select: { groupName: true } }, router: { select: onlineRouterSelect },
    },
  });
  // A mixed selection fails as a unit. SQL collations can return differently cased keys.
  if (users.length !== requested.size || users.some(user => !requested.has(user.id) ||
      (user.approvalStatus !== null && user.approvalStatus !== 'approved') ||
      !canAccessPppoeRecord(scope, user) || (devices && (!canAccessRouter(scope, user.routerId) ||
        (user.routerId !== null && user.router?.id !== user.routerId))))) throw new BulkScopeError();

  const destination = change.routerId ? await prisma.router.findUnique({
    where: { id: change.routerId }, select: onlineRouterSelect,
  }) : null;
  if (change.routerId && (destination?.id !== change.routerId || !destination.isActive)) throw new BulkScopeError();
  if (devices) {
    const routers = users.flatMap(u => u.router ? [u.router] : []);
    if (destination) routers.push(destination);
    const evidence = await subscriberRouterEvidence(prisma, routers);
    if (routers.some(r => !evidence.get(r.id)?.liveHost)) throw new BulkScopeError();
  }

  // Recheck every original assignment on the write. Roll back partial matches before any device calls.
  async function commit(data: Prisma.pppoeUserUncheckedUpdateManyInput, radius: (tx: Prisma.TransactionClient) => Promise<void>) {
    if (!Object.keys(data).length) return;
    await prisma.$transaction(async tx => {
      const result = await tx.pppoeUser.updateMany({
        where: { ...where, OR: users.map(({id, areaId, routerId, updatedAt, approvalStatus}) =>
          ({id, areaId, routerId, updatedAt, approvalStatus})) },
        data,
      });
      if (result.count !== users.length) throw new BulkScopeError(409);
      await radius(tx);
    });
  }

  // A move disconnects only the original router's sessions, never an arbitrary active NAS.
  async function disconnect() {
    let disconnected = 0;
    const targets = users.filter(u => !moves || u.routerId !== change.routerId);
    for (const user of targets) {
      if (!user.routerId || user.router?.authMode !== 'radius') continue;
      const confirmed = await disconnectSessions(user, sendDisconnectRequest, async () => {
        const current = await prisma.pppoeUser.findFirst({
          where: { ...filter.where, id: user.id, username: user.username, createdAt: user.createdAt,
            approvalStatus: user.approvalStatus,
            routerId: moves ? change.routerId : user.routerId, status: change.status ?? user.status },
          select: { username: true },
        });
        return current?.username === user.username;
      });
      if (confirmed) disconnected++;
    }
    return { total: targets.length, disconnected, failed: targets.length - disconnected };
  }
  return { users, destination, where, commit, disconnect };
}
