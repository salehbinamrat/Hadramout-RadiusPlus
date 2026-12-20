// From backend with V24_DISPOSABLE_DB=yes and an empty, migrated phase5_radius:
// node --conditions=react-server --import tsx tests/radius-retry.mariadb.lab.mjs
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const url = new URL(process.env.DATABASE_URL || 'file:/');
if (process.env.V24_DISPOSABLE_DB !== 'yes' || url.protocol !== 'mysql:' || url.hostname !== '127.0.0.1' ||
    url.search || url.pathname !== '/phase5_radius') throw Error('Requires an isolated local phase5_radius');
const { prisma: db } = await import('../src/server/db/client.ts');
const { enqueueFailedSync, processRetryQueue, syncSingleUserToRadius } =
  await import('../src/server/services/radius/radius-sync-queue.service.ts');
const { runReconciliation } = await import('../src/server/services/radius/radius-reconciliation.service.ts');
const { claimTask, enqueueTask, getFailedTasks, manualRetryTask, snapshotDisconnect } =
  await import('../src/server/services/external-task.service.ts');

const id = randomUUID();
const west = id + '-west', east = id + '-east';
const username = id, password = 'synthetic';
const taskIds = ['pppoe_user:' + id + ':coa_disconnect'];
const read = () => db.pppoeUser.findUniqueOrThrow({ where: { id }, include: { router: true } });
const where = { username, attribute: 'Cleartext-Password', nas_identifier: west };
const count = () => db.radcheck.count({ where });
const schedule = async () => {
  const target = await read();
  await enqueueFailedSync(target);
  await enqueueFailedSync(target);
  const scheduled = await db.radiusSyncQueue.updateMany({
    where: { pppoeUserId: id, status: 'PENDING' }, data: { nextRetryAt: new Date(0) },
  });
  assert.equal(scheduled.count, 1);
};
try {
  assert.equal(await db.radiusSyncQueue.count(), 0);
  assert.equal(await db.externalTask.count(), 0);
  assert.equal(await db.pppoeUser.count(), 0);
  assert.equal(await db.telegramBackupSettings.count(), 0);
  await db.router.createMany({ data: [west, east].map((name, n) => ({
    id: name, name, shortname: name, secret: 'fixture', ipAddress: '192.0.2.' + (n + 1), nasname: '192.0.2.' + (n + 1),
  })) });
  await db.pppoeProfile.create({ data: { id, name: id, groupName: 'plan', price: 1, downloadSpeed: 1, uploadSpeed: 1 } });
  await db.pppoeUser.create({ data: { id, username, password, routerId: west, name: id, phone: '', profileId: id } });
  await db.radcheck.create({ data: { ...where, nas_identifier: east, value: 'foreign' } });
  await db.radcheck.create({ data: { ...where, attribute: 'Auth-Type', value: 'Reject' } });
  await schedule();
  const concurrent = await Promise.all([processRetryQueue(), processRetryQueue()]);
  assert.equal(concurrent.reduce((sum, task) => sum + task.succeeded, 0), 1);
  assert.equal(await count(), 1);
  assert.equal(await db.radcheck.count({ where: { ...where, attribute: 'Auth-Type', value: 'Reject' } }), 1);
  assert.equal((await runReconciliation(1)).staleInRadius[0].nasIdentifier, east);

  await db.pppoeUser.update({ where: { id }, data: { status: 'stop' } });
  await syncSingleUserToRadius(id);
  assert.equal(await count(), 0);
  await db.pppoeUser.update({ where: { id }, data: { status: 'isolated' } });
  const previous = await read();
  await enqueueFailedSync(previous);
  const queued = await db.radiusSyncQueue.findFirstOrThrow({ where: { pppoeUserId: id, status: 'PENDING' } });
  // Valid snapshot but a missing claim. The final compare-and-set must roll back
  // all three RADIUS tables and the subscription update in the same transaction.
  await assert.rejects(syncSingleUserToRadius(id, previous, { id: queued.id, lastAttemptAt: new Date() }));
  assert.equal(+(await read()).updatedAt, +previous.updatedAt);
  assert.equal(await db.radusergroup.count({ where: { username, nas_identifier: west } }), 0);
  await db.radiusSyncQueue.delete({ where: { id: queued.id } });
  assert.equal(await count(), 0);
  await syncSingleUserToRadius(id);
  assert.equal(await db.radusergroup.count({ where: { username, nas_identifier: west, groupname: 'isolir' } }), 1);
  await schedule();
  const original = await read();
  const session = await db.radacct.create({ data: {
    username, acctsessionid: id, acctuniqueid: id.replaceAll('-', ''), nasipaddress: '192.0.2.1',
    acctstarttime: new Date(+original.createdAt + 1000), framedipaddress: '192.0.2.30',
    calledstationid: '', callingstationid: '', acctterminatecause: '',
  } });
  const enqueue = (tx, payload) => enqueueTask(tx, 'pppoe_user', id, 'coa_disconnect', payload);
  const moved = await db.$transaction(async tx => {
    const updated = await tx.pppoeUser.update({ where: { id }, data: { routerId: east } });
    await enqueue(tx, await snapshotDisconnect(tx, original, updated));
    return updated;
  });
  assert.equal((await processRetryQueue()).dead, 1);
  assert.equal(await db.radcheck.count({ where: { ...where, nas_identifier: east, value: 'foreign' } }), 1);
  const replacement = await snapshotDisconnect(db, moved, null);
  assert.deepEqual(replacement.sessions, []);
  await assert.rejects(db.$transaction(async tx => {
    await enqueue(tx, replacement);
    throw Error('ROLLBACK_TEST');
  }), /ROLLBACK_TEST/);
  assert.equal(await db.externalTask.count(), 1);
  assert.equal((await db.externalTask.findFirstOrThrow()).payload.routerId, west);
  await enqueue(db, replacement);
  const hold = await db.externalTask.findFirstOrThrow({ where: { entityType: 'disconnect_review' } });
  taskIds.push(hold.id);
  assert.deepEqual(hold.payload, { ownerId: id, routerId: west, radacctIds: [String(session.radacctid)] });
  assert.equal(await claimTask(db, hold.id), null);
  assert.equal(await manualRetryTask(hold.id), false);
  const [display] = await getFailedTasks();
  assert.equal(display.entityId, id);
  assert.equal(display.routerId, west);
  assert.equal(display.canRetry, false);
  assert.equal(await db.radacct.count({ where: { username, acctstoptime: null } }), 1);
  console.log('PASS: atomic retry, isolation, independent controls, NAS transfer, disconnect supersession and cursor reconciliation');
} finally {
  await db.externalTask.deleteMany({ where: { id: { in: taskIds } } });
  await db.radacct.deleteMany({ where: { username } });
  await db.radiusSyncQueue.deleteMany({ where: { pppoeUserId: id } });
  for (const table of ['radcheck', 'radusergroup', 'radreply']) await db[table].deleteMany({ where: { username } });
  await db.pppoeUser.deleteMany({ where: { id } });
  await db.pppoeProfile.deleteMany({ where: { id } });
  await db.router.deleteMany({ where: { id: { in: [west, east] } } });
  await db.$disconnect();
}
