import type { Prisma } from '@prisma/client';
import { enqueueTask, snapshotDisconnect } from '@/server/services/external-task.service';
import { processSingleTask } from '@/server/services/external-task-processor.service';

type AccessStatus = 'active' | 'isolated' | 'stop';

/**
 * Call only after changing the subscriber in this transaction. No network I/O
 * while holding the row lock. The revision and original NAS fence any retry.
 */
export async function recordAccessTransition(tx: Prisma.TransactionClient, id: string, status: AccessStatus) {
  const user = await tx.pppoeUser.findUniqueOrThrow({
    where: { id, status },
    select: {
      id: true, username: true, createdAt: true, updatedAt: true, password: true, ipAddress: true,
      routerId: true, areaId: true, connectionType: true, syncedToRadius: true,
      router: { select: { id: true, authMode: true, updatedAt: true } },
      profile: { select: { groupName: true } },
    },
  });
  let operation: 'sync_mikrotik_update' | 'sync_mikrotik_hotspot_update' | 'coa_disconnect' | undefined;
  if (user.router?.authMode === 'local') {
    if (user.syncedToRadius) throw Error('Ambiguous subscriber ownership');
    if (user.connectionType === 'PPPOE') operation = 'sync_mikrotik_update';
    if (user.connectionType === 'HOTSPOT') operation = 'sync_mikrotik_hotspot_update';
    if (operation) await enqueueTask(tx, 'pppoe_user', id, operation, {
      username: user.username, areaId: user.areaId, routerId: user.routerId,
      routerRevision: user.router.updatedAt.toISOString(), accessStatus: status, accessRevision: user.updatedAt.toISOString(),
    });
  } else {
    if (user.routerId && user.router?.authMode !== 'radius') throw Error('Unknown NAS ownership');
    // MariaDB allows duplicate null keys. Replace the exact attribute under
    // the account lock instead of upserting a wildcard or null NAS.
    const target = { username: user.username, nas_identifier: user.routerId };
    const stopping = status === 'stop';
    await tx.radcheck.deleteMany({ where: stopping ? target : { ...target, attribute: 'Cleartext-Password' } });
    await tx.radusergroup.deleteMany({ where: target });
    await tx.radreply.deleteMany({ where: stopping ? target : { ...target, attribute: 'Framed-IP-Address' } });
    if (!stopping) {
      const groupname = status === 'isolated' ? 'isolir' : user.profile?.groupName;
      if (!groupname) throw Error('Missing subscriber profile');
      await tx.radcheck.create({ data: { ...target, attribute: 'Cleartext-Password', op: ':=', value: user.password } });
      await tx.radusergroup.create({ data: { ...target, groupname, priority: 1 } });
      if (status === 'active') {
        await tx.radcheck.deleteMany({ where: { ...target, attribute: 'Auth-Type', value: 'Reject' } });
        await tx.radreply.deleteMany({ where: { ...target, attribute: 'Reply-Message' } });
        if (user.ipAddress) await tx.radreply.create({ data: {
          ...target, attribute: 'Framed-IP-Address', op: ':=', value: user.ipAddress,
        } });
      }
    }
    if (user.routerId) {
      const disconnect = await snapshotDisconnect(tx, user, user);
      if (disconnect.requiresReview || (Array.isArray(disconnect.sessions) && disconnect.sessions.length)) {
        operation = 'coa_disconnect';
        await enqueueTask(tx, 'pppoe_user', id, operation, { ...disconnect, accessStatus: status });
      }
    }
  }
  // If the server stops after commit, the central worker can still pick up
  // the operation, with the same session snapshot and no saved credentials.
  const taskId = operation ? `pppoe_user:${id}:${operation}` : null;
  if (taskId) await tx.externalTask.update({ where: { id: taskId }, data: { nextRetryAt: new Date() } });
  return { id, username: user.username, status, updatedAt: user.updatedAt, taskId };
}

export async function deliverAccessTransition({ taskId }: { taskId: string | null }) {
  if (!taskId) return;
  try { await processSingleTask(taskId); }
  catch { console.warn('[SUBSCRIBER] Device task awaiting retry'); }
}
