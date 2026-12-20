// No provider or network adapters. Exercise the real queue, claim, worker and session checks.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

function load(name, mocks) {
  const source = readFileSync(new URL('../src/server/services/' + name + '.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
  }});
  const exports = {};
  new Function('exports', 'require', outputText)(exports, key => {
    if (!(key in mocks)) throw Error('Unexpected adapter ' + key);
    return mocks[key];
  });
  return exports;
}

const lab = (operation = 'sync_mikrotik_create', payload = {}) => {
  const router = { id: 'assigned', ipAddress: '192.0.2.1', nasname: '192.0.2.2', authMode: 'local',
    port: 8728, isActive: true, type: 'mikrotik', updatedAt: new Date(100), secret: 'lab' };
  const user = { id: 'owner', username: 'account', password: 'fresh', areaId: 'a', status: 'active',
    profile: { groupName: 'current' }, approvalStatus: null, syncedToRadius: false, routerId: router.id,
    createdAt: new Date(50), updatedAt: new Date(100), connectionType: 'PPPOE', router };
  const task = { id: 'pppoe_user:owner:' + operation, entityId: user.id, entityType: 'pppoe_user', operation,
    payload: { routerId: router.id, username: user.username, password: 'stale', ...payload },
    createdAt: new Date(200), status: 'PENDING', retryCount: 0, maxRetries: 5, nextRetryAt: new Date(100) };
  const state = { calls: [], router, user, task, reviews: [], sessions: [], peers: [router], exists: true, ack: true };
  const matches = where => (!where.id || where.id === task.id) &&
    (!where.status || typeof where.status === 'string' && where.status === task.status || where.status?.not && where.status.not !== task.status) &&
    (!where.lastAttemptAt || +where.lastAttemptAt === +task.lastAttemptAt);
  const db = {
    externalTask: {
      findMany: ({ where }) => where.status === 'PENDING' && !where.entityType && task.status === 'PENDING' &&
        task.nextRetryAt <= new Date() ? [task] : [],
      findFirst: ({ where }) => matches(where) ? { ...task } : null,
      updateMany: ({ where, data }) => {
        if (!matches(where)) return { count: 0 };
        Object.assign(task, data);
        return { count: 1 };
      },
      upsert: () => ({ ...task }),
      create: ({ data }) => state.reviews.push({ ...data, id: 'held-' + state.reviews.length, updatedAt: new Date() }),
    },
    pppoeUser: {
      findFirst: ({ where }) => state.exists && (!where.id || where.id === user.id) ? user : null,
      findUnique: ({ where }) => state.exists && (!where.id || where.id === user.id) &&
        (!where.username || where.username === user.username) ? user : null,
    },
    router: { findUnique: () => router, findMany: () => state.peers },
    hotspotVoucher: { findUnique: () => null },
    radcheck: { findFirst: () => null },
    radacct: {
      findMany: ({ where }) => state.sessions.filter(s => !s.acctstoptime && s.username === where.username &&
        (!where.acctsessionid || where.acctsessionid === s.acctsessionid) &&
        (!where.nasipaddress || where.nasipaddress === s.nasipaddress || where.nasipaddress.in?.includes(s.nasipaddress)) &&
        (!where.radacctid?.in || where.radacctid.in.includes(s.radacctid))),
      updateMany: ({ where, data }) => {
        const row = state.sessions.find(s => s.radacctid === where.radacctid && s.acctuniqueid === where.acctuniqueid);
        if (row) Object.assign(row, data);
        return { count: row ? 1 : 0 };
      },
    },
  };
  const device = async (...args) => {
    state.calls.push(args);
    if (state.error) throw Error(state.error);
    return { success: state.ack, message: 'private-device-reply' };
  };
  const mocks = {
    'server-only': {}, '@prisma/client': {}, '@/server/db/client': { prisma: db },
    '@/server/crypto/secret-vault': { decryptSecret: s => s },
    './mikrotik/ppp-secret.service': { managePppSecret: device },
    './mikrotik/arp-hotspot.service': { manageHotspotUser: device, manageArpEntry: device },
    './radius/coa-handler.service': { disconnectPPPoEUser: device },
    './radius/coa.service': { sendDisconnectRequest: device },
    'node:net': { isIP: s => s.startsWith('192.0.2.') ? 4 : 0 },
  };
  mocks['./radius/access-policy'] = load('radius/access-policy', mocks);
  mocks['./radius/verified-disconnect'] = load('radius/verified-disconnect', mocks);
  const service = mocks['./external-task.service'] = load('external-task.service', mocks);
  const worker = load('external-task-processor.service', mocks);
  state.db = db;
  state.service = service;
  state.run = worker.processExternalTasks;
  return state;
};

test('a queued isolation cannot kick or re-isolate a subscriber after payment', async () => {
  const local = lab('sync_mikrotik_update', { accessStatus: 'isolated', accessRevision: new Date(100).toISOString() });
  const radius = await queueDisconnect();
  radius.task.payload.accessStatus = 'isolated';
  for (const s of [local, radius]) {
    assert.equal((await s.run()).failed, 1);
    assert.equal(s.calls.length, 0);
  }
});

test('a delayed sync never follows a transferred, removed or unapproved account, inactive router or ambiguous address', async () => {
  for (const change of [
    s => { s.user.routerId = 'other'; }, s => { s.exists = false; }, s => { s.user.approvalStatus = 'pending'; },
    s => { s.router.isActive = false; }, s => { s.router.authMode = 'radius'; }, s => { s.user.syncedToRadius = true; },
    s => { s.peers.push({ ...s.router, id: 'duplicate' }); }, s => { s.user.id = 'replacement'; },
  ]) {
    const s = lab();
    change(s);
    const summary = await s.run();
    assert.equal(s.calls.length, 0);
    assert.equal(summary.failed, 1);
    assert.equal(s.task.status, 'FAILED');
  }
});

test('legacy payload is a locator only, use the current credentials, isolation and profile', async () => {
  const s = lab();
  s.user.status = 'isolated';
  assert.equal((await s.run()).succeeded, 1);
  assert.equal(s.calls[0][2].password, 'fresh');
  assert.equal(s.calls[0][2].profile, 'isolir');
  assert.equal(s.calls[0][2].disabled, false);
  assert.doesNotMatch(s.task.result, /private|account|fresh/);
  assert.equal((await s.run()).processed, 0);
});

test('a negative reply or exception must retry without persisting device details', async () => {
  for (const error of [null, 'already exists private-device-reply']) {
    const s = lab();
    s.error = error;
    s.ack = false;
    assert.equal((await s.run()).failed, 1);
    assert.equal(s.task.status, 'PENDING');
    assert.equal(s.task.retryCount, 1);
    assert.doesNotMatch(s.task.lastError, /private|account|stale/);
    assert.equal((await s.run()).processed, 0);
    s.ack = true;
    s.error = null;
    s.task.nextRetryAt = new Date(0);
    assert.equal((await s.run()).succeeded, 1);
  }
});

test('a username-only legacy disconnect cannot target a replacement session', async () => {
  const s = lab('coa_disconnect');
  s.task.payload = { username: 'account' };
  assert.equal((await s.run()).failed, 1);
  assert.equal(s.calls.length, 0);
});

function session(n = 1) {
  return { username: 'account', nasipaddress: '192.0.2.2', radacctid: BigInt(n),
    acctstarttime: new Date(150), acctsessionid: 'session-' + n, acctuniqueid: 'unique-' + n,
    framedipaddress: '192.0.2.201', acctstoptime: null };
}
async function queueDisconnect(remove = false) {
  const s = lab('coa_disconnect');
  s.router.authMode = 'radius';
  s.sessions.push(session(), { ...session(2), nasipaddress: '192.0.2.55' });
  s.task.payload = JSON.parse(JSON.stringify(await s.service.snapshotDisconnect(s.db, s.user, remove ? null : s.user)));
  if (remove) s.exists = false;
  s.sessions.push(session(3));
  return s;
}

test('failed CoA keeps accounting open, retry reaches only the captured session and requires ACK', async () => {
  const s = await queueDisconnect();
  s.ack = false;
  assert.equal((await s.run()).failed, 1);
  assert.equal(s.task.status, 'PENDING');
  assert.equal(s.calls.length, 1);
  assert.ok(s.sessions.every(row => !row.acctstoptime));
  s.ack = true;
  s.task.nextRetryAt = new Date(0);
  assert.equal((await s.run()).succeeded, 1);
  assert.deepEqual(s.calls.map(([req]) => [req.acctSessionId, req.nasIpAddress]), [
    ['session-1', '192.0.2.2'], ['session-1', '192.0.2.2'],
  ]);
  assert.deepEqual(s.sessions.map(row => !!row.acctstoptime), [true, false, false]);
  s.task.status = 'PENDING';
  s.task.nextRetryAt = new Date(0);
  assert.equal((await s.run()).succeeded, 1);
  assert.equal(s.calls.length, 2);
});

test('captured sessions cannot cross concurrent ownership, branch, approval or NAS changes', async () => {
  for (const change of [
    s => { s.user.areaId = 'b'; }, s => { s.user.approvalStatus = 'rejected'; },
    s => { s.user.updatedAt = new Date(101); }, s => { s.user.routerId = 'later'; },
    s => { s.router.authMode = 'local'; }, s => { s.router.isActive = false; },
    s => { s.router.updatedAt = new Date(101); }, s => { s.sessions[0].acctuniqueid = 'replacement'; },
    s => { s.peers.push({ ...s.router, id: 'another' }); }, s => { s.exists = false; },
  ]) {
    const s = await queueDisconnect();
    change(s);
    assert.equal((await s.run()).failed, 1);
    assert.equal(s.calls.length, 0);
    assert.ok(s.sessions.every(row => !row.acctstoptime));
  }
});

test('deletion cannot disconnect a recycled login or a session started after the delete', async () => {
  const replaced = await queueDisconnect(true);
  replaced.user.id = 'replacement';
  replaced.exists = true;
  assert.equal((await replaced.run()).failed, 1);
  assert.equal(replaced.calls.length, 0);
  const removed = await queueDisconnect(true);
  assert.equal((await removed.run()).succeeded, 1);
  assert.deepEqual(removed.sessions.map(row => !!row.acctstoptime), [true, false, false]);
});

test('a second transfer preserves the first pending disconnect for review without following the new owner', async () => {
  const s = await queueDisconnect();
  s.task.payload.expected.routerId = 'second';
  s.task.payload.password = 'private-old-password';
  const source = s.router.id;
  Object.assign(s.router, { id: 'second', ipAddress: '192.0.2.40', nasname: '192.0.2.41' });
  const previous = { ...s.user, routerId: 'second' };
  s.user.routerId = 'third';
  const next = await s.service.snapshotDisconnect(s.db, previous, s.user);
  assert.deepEqual(next.sessions, []);
  await s.service.enqueueTask(s.db, 'pppoe_user', s.user.id, 'coa_disconnect', next);
  assert.equal(s.reviews.length, 1);
  const review = s.reviews[0];
  assert.deepEqual(review.payload, { ownerId: s.user.id, routerId: source, radacctIds: ['1'] });
  assert.equal(review.entityType, 'disconnect_review');
  assert.equal(review.status, 'FAILED');
  assert.equal(review.maxRetries, 0);
  assert.equal(review.nextRetryAt, null);
  assert.doesNotMatch(JSON.stringify(review), /private-old-password|account|session-1|192\.0\.2/);
  s.task.nextRetryAt = new Date(0);
  assert.equal((await s.run()).succeeded, 1);
  assert.equal(s.calls.length, 0);
  assert.ok(s.sessions.every(row => !row.acctstoptime));

  s.db.externalTask.findMany = ({ select }) => s.reviews.map(row =>
    Object.fromEntries(Object.keys(select).map(key => [key, row[key]])));
  const [visible] = await s.service.getFailedTasks();
  assert.equal(visible.entityId, s.user.id);
  assert.equal(visible.routerId, source);
  assert.equal(visible.canRetry, false);
  assert.equal('payload' in visible, false);
  Object.assign(s.task, review, { status: 'DEAD', maxRetries: 5 });
  assert.equal(await s.service.manualRetryTask(review.id), false);
  s.db.externalTask.updateMany = ({ where }) => {
    assert.ok(where.NOT.entityType.in.includes('disconnect_review'));
    return { count: 0 };
  };
  assert.equal(await s.service.claimTask(s.db, review.id), null);
});

test('a replacement must cover each original session, and cannot replace a worker claim', async () => {
  const s = await queueDisconnect();
  const queue = payload => s.service.enqueueTask(s.db, 'pppoe_user', s.user.id, 'coa_disconnect', payload);
  const next = await s.service.snapshotDisconnect(s.db, s.user, s.user);
  assert.equal(next.sessions.length, 2);
  await queue(next);
  assert.equal(s.reviews.length, 0);
  s.task.status = 'PROCESSING';
  await assert.rejects(queue({ ...next, sessions: [] }), { code: 'EXTERNAL_TASK_BUSY' });
  assert.equal(s.task.status, 'PROCESSING');
  assert.deepEqual(s.task.payload, next);
  assert.equal(s.reviews.length, 0);
  s.task.status = 'FAILED';
  await queue({ ...next, sessions: next.sessions.slice(1) });
  assert.deepEqual(s.reviews[0].payload.radacctIds, ['1', '3']);
  s.task.status = 'SUCCESS';
  await queue({ ...next, sessions: [] });
  assert.equal(s.reviews.length, 1);
});

test('legacy static IP updates read the bound IP and new values from the owner, never the queued MAC', async () => {
  const s = lab('sync_mikrotik_arp_update', { newIpAddress: '192.0.2.30', macAddress: 'stale' });
  Object.assign(s.user, { connectionType: 'STATIC_IP', ipAddress: '192.0.2.30', macAddress: 'current' });
  assert.equal((await s.run()).succeeded, 1);
  const args = s.calls[0][2];
  assert.equal(args.macAddress, 'current');
  assert.equal(args.ownerId, 'owner');
  s.user.updatedAt = new Date(500);
  assert.equal(await args.current(), false);
});

test('a welcome notification cannot follow a changed address or revoked subscriber', async () => {
  const s = lab('send_email', { template: 'admin_create_user', data: { username: 'account', email: 'old@example.invalid' },
    idempotencyKey: 'create_user_email_owner' });
  s.user.email = 'new@example.invalid';
  assert.equal((await s.run()).failed, 1);
  assert.equal(s.task.status, 'FAILED');
  assert.equal(s.task.lastError, 'NOTICE_TARGET_CHANGED');
});

test('device ownership is rechecked after polling and before every change to a static IP', async () => {
  const writes = [];
  let binding = null;
  class RouterOSAPI {
    on() {}
    async connect() {}
    async close() {}
    async write(command, args) {
      if (command === '/ip/arp/print') {
        if (binding instanceof Error) throw binding;
        return binding ? [binding] : [];
      }
      writes.push([command, args]);
    }
  }
  const { manageArpEntry } = load('mikrotik/arp-hotspot.service', {
    'server-only': {}, 'node-routeros': { RouterOSAPI }, 'node:net': { isIPv4: value => value === '192.0.2.8' },
    '@/server/crypto/secret-vault': { decryptSecretSafe: () => 'fixture' },
    '@/lib/mikrotik-voucher-guard': {},
    '@/server/db/client': { prisma: { router: { findUnique: () => ({
      id: 'target', ipAddress: '192.0.2.1', port: 8728, isActive: true, username: 'lab', password: 'lab',
    }) } } },
  });
  const options = { ownerId: 'owner', host: '192.0.2.1', port: 8728, ipAddress: '192.0.2.8',
    macAddress: '02:00:00:00:00:01', current: async () => true };
  binding = { address: options.ipAddress, '.id': '*1', comment: 'foreign' };
  assert.equal((await manageArpEntry('target', 'update', options)).success, false);
  binding = Object.assign(Error('unexpected reply'), { errno: 'UNKNOWNREPLY' });
  assert.equal((await manageArpEntry('target', 'create', options)).success, false);
  binding = null;
  let checks = 0;
  assert.equal((await manageArpEntry('target', 'create', { ...options, current: async () => ++checks === 1 })).success, false);
  assert.equal(writes.length, 0);
  assert.equal((await manageArpEntry('target', 'create', options)).success, true);
  assert.equal(writes.length, 1);
  assert.ok(writes[0][1].includes('=comment=hadramout:local:arp:owner'));
});

test('the queued router revision survives serialization and blocks later endpoint changes', async () => {
  const s = lab();
  await s.service.enqueueTask(s.db, 'pppoe_user', s.user.id, 'sync_mikrotik_create',
    { routerId: s.router.id, username: s.user.username });
  assert.equal(s.task.payload.routerRevision, s.router.updatedAt.toISOString());
  s.router.updatedAt = new Date(9999);
  s.task.nextRetryAt = new Date(0);
  assert.equal((await s.run()).failed, 1);
  assert.equal(s.calls.length, 0);
  assert.equal(s.task.status, 'FAILED');
});

test('manual replay never resets review holds, unsafe deletes, uncertain deliveries or unbound legacy jobs', async () => {
  for (const operation of ['sync_mikrotik_delete', 'sync_mikrotik_arp_delete', 'send_email', 'coa_disconnect',
    'sync_radius', 'sync_mikrotik_create', 'reload_radius']) {
    const s = lab(operation);
    s.task.status = 'DEAD';
    assert.equal(await s.service.manualRetryTask(s.task.id),false);
    assert.equal(s.task.status,'DEAD');
  }
  const s = lab('sync_mikrotik_create',{routerRevision:new Date(100).toISOString()});
  Object.assign(s.task,{updatedAt:new Date(333),status:'FAILED'});
  assert.equal(await s.service.manualRetryTask(s.task.id),false);
  s.task.status = 'DEAD';
  assert.equal(await s.service.manualRetryTask(s.task.id,new Date(331).toISOString()),false);
  assert.equal(await s.service.manualRetryTask(s.task.id,s.task.updatedAt.toISOString()),true);
  assert.equal(s.task.status,'PENDING');
  assert.equal(s.calls.length,0);
});

test('stale welcome and delete claims go to review instead of being replayed', async () => {
  for (const operation of ['send_wa','send_email','sync_mikrotik_delete']) {
    const s = lab(operation);
    Object.assign(s.task,{status:'PROCESSING',lastAttemptAt:new Date(1)});
    s.db.externalTask.findMany = () => [s.task];
    assert.equal(await s.service.recoverStaleDeviceClaims(),1);
    assert.equal(s.task.status,'FAILED');
    assert.equal(s.task.nextRetryAt,null);
    assert.equal(await s.service.manualRetryTask(s.task.id),false);
  }
});
