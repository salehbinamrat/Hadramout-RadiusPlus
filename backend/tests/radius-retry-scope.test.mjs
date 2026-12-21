// Real handlers, retry consumer and reconciliation. All side effects stay in memory.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const admin = { id: 'owner', role: 'SUPER_ADMIN', isActive: true };
const router = { type: 'mikrotik', id: 'west', authMode: 'radius', isActive: true, updatedAt: new Date(10),
  ipAddress: '192.0.2.1', nasname: '192.0.2.1', port: 8728 };
const account = { id: 'subscriber', username: 'alice', routerId: 'west', router,
  areaId: 'one', password: 'private-password', updatedAt: new Date(20), createdAt: new Date(0),
  status: 'active', connectionType: 'PPPOE', approvalStatus: null, autoIsolationEnabled: true, expiredAt: null,
  profile: { groupName: 'basic', mikrotikProfileName: 'local-basic', updatedAt: new Date(0) }, ipAddress: '192.0.2.111' };

let current, operator, jobs, changes, rows, error, rejected, failQueue, hardware;
export const NextResponse = Response;
export const NextRequest = Request;
export const requirePermission = async () => ({ authorized: true, session: { user: admin } });
export const logRadiusSyncSuccess = () => {};
export const logRadiusSyncFailure = logRadiusSyncSuccess;
export const logRadiusRetry = logRadiusSyncSuccess;
export const logRadiusDead = logRadiusSyncSuccess;
export const logRadiusBackpressure = logRadiusSyncSuccess;
export const sendDeadTaskAlert = async () => {};
export const sendDisconnectRequest = async () => { throw Error('Unexpected CoA'); };
export const disconnectPPPoEUser = async () => { hardware.push('unverified'); };
export const disconnectSessions = async (_user, _send, current) => {
  if (await current()) hardware.push('verified');
  return 0;
};
export const shouldManagePppSecretForSuspend = mode => mode === 'local';
export const listPppSecrets = async () => [{ name: 'alice', profile: 'isolir', disabled: 'no' }];
export const managePppSecret = async (id, action, params) => {
  hardware.push([id, action, params.profile, params.expected?.id]);
  return { success: !rejected };
};
export const kickPppoeSession = async () => { hardware.push('kick'); return 1; };

const radius = table => ({
  findMany: async ({ cursor }) => cursor ? [] : rows[table],
  deleteMany: async ({ where }) => { changes.push([table, 'delete', where]); },
  create: async ({ data }) => { changes.push([table, 'create', data]); },
});
const match = (job, where) => Object.entries(where).every(([key, expected]) => {
  if (expected?.in) return expected.in.includes(job[key]);
  if (expected?.lte) return job[key] && job[key] <= expected.lte;
  if (expected?.lt) return job[key] && job[key] < expected.lt;
  return expected instanceof Date ? +job[key] === +expected : job[key] === expected;
});
export const prisma = {
  $transaction: async fn => fn(prisma),
  $queryRaw: async (strings, username, nas) => strings[0].includes('FROM radusergroup')
    ? rows.radusergroup.filter(r => r.username === username && r.nas_identifier === nas)
    : current ? [{ id: current.id }] : [],
  $executeRaw: async () => { changes.push('raw'); },
  adminUser: { findUnique: async () => operator },
  paymentPromise: { findFirst: async () => null },
  router: { findMany: async () => [current.router] },
  hotspotVoucher: { findUnique: async () => null, findMany: async () => [{ code: 'voucher-private' }] },
  pppoeUser: {
    findMany: async ({ cursor, where }) => cursor || where?.id?.gt || !current ? [] : [current],
    findFirst: async () => current,
    findUnique: async () => current,
    update: async () => { if (error) throw error; return current; },
    updateMany: async () => { if (error) throw error; return { count: 1 }; },
  },
  radcheck: radius('radcheck'), radreply: radius('radreply'), radusergroup: radius('radusergroup'),
  radacct: { findMany: async () => [], updateMany: async () => { changes.push('close'); } },
  radiusSyncQueue: {
    findMany: async ({ where, select }) => jobs.filter(job => match(job, where))
      .map(job => Object.fromEntries(Object.keys(select).map(key => [key, job[key]]))),
    findUnique: async ({ where }) => jobs.find(job => match(job, where)),
    findFirst: async ({ where }) => jobs.find(job => match(job, where)),
    updateMany: async ({ where, data }) => {
      const found = jobs.filter(job => match(job, where));
      for (const job of found) Object.assign(job, data);
      return { count: found.length };
    },
    update: async ({ where, data }) => Object.assign(jobs.find(job => match(job, where)), data),
    create: async ({ data }) => {
      if (failQueue) throw Error('private-queue');
      const job = { ...data, updatedAt: new Date(), createdAt: new Date() };
      jobs.push(job);
      return job;
    },
    upsert: async ({ where, create }) => jobs.find(job => match(job, where)) ??
      prisma.radiusSyncQueue.create({ data: create }),
  },
};

const fakes = new Set(['next/server', 'server-only', '@/server/db/client', '@/server/middleware/api-auth',
  '@/server/services/monitoring.service', '../notifications/alert.service', '@/server/services/mikrotik/ppp-secret.service',
  '@/server/services/radius/coa-handler.service', '@/server/services/radius/verified-disconnect',
  '@/server/services/radius/coa.service']);
const hooks = registerHooks({ resolve(name, ctx, next) {
  if (fakes.has(name)) return { shortCircuit: true, url: import.meta.url };
  if (name.startsWith('@/')) return { shortCircuit: true, url: new URL('../src/' + name.slice(2) + '.ts', import.meta.url).href };
  if (name.startsWith('./') && !name.endsWith('.ts')) return { shortCircuit: true, url: new URL(name + '.ts', ctx.parentURL).href };
  return next(name, ctx);
} });
after(() => hooks.deregister());
let queue, fleet, status, review, repair;
before(async () => {
  queue = await import('../src/server/services/radius/radius-sync-queue.service.ts');
  fleet = await import('../src/app/api/admin/pppoe/sync-all-radius/route.ts');
  status = await import('../src/app/api/admin/pppoe/radius-sync/route.ts');
  review = await import('../src/server/services/radius/radius-reconciliation.service.ts');
  repair = await import('../src/server/services/radius/profile-sync-repair.service.ts');
});
beforeEach(() => {
  current = structuredClone(account);
  operator = admin;
  jobs = [];
  changes = [];
  hardware = [];
  rows = { radcheck: [], radusergroup: [], radreply: [] };
  error = undefined;
  failQueue = rejected = false;
});
const request = (data = {}) => new Request('http://localhost/', { method: 'POST', body: JSON.stringify(data) });
const inserted = () => changes.filter(([, op]) => op === 'create').map(([, , data]) => data);

test('fleet write, queue status, reconciliation and retry reject a narrowed or disabled session', async () => {
  for (operator of [null, { ...admin, isActive: false }, { ...admin, role: 'ADMIN', areaId: 'one' }]) {
    for (const result of [await fleet.POST(request()), await status.GET(request()),
      await status.GET(new Request('http://localhost/?action=reconcile')), await status.POST(request({ queueId: 'job' }))]) {
      assert.equal(result.status, 403);
    }
  }
  assert.deepEqual(changes, []);
});

test('stop and blocked remove only their own NAS credentials, isolation never restores the paid profile', async () => {
  for (current.status of ['stop', 'blocked', 'isolated', 'active']) {
    changes = [];
    await queue.syncSingleUserToRadius(current.id);
    assert.equal(changes.length >= 3, true);
    assert.ok(changes.every(([, , row]) => row.username === 'alice' && row.nas_identifier === 'west'));
    if (['stop', 'blocked'].includes(current.status)) assert.deepEqual(inserted(), []);
    else {
      const group = inserted().find(row => row.groupname);
      assert.equal(group.groupname, current.status === 'active' ? 'basic' : 'isolir');
      assert.equal(inserted().some(row => row.attribute === 'Framed-IP-Address'), current.status === 'active');
    }
    const checks = changes.find(([table, op]) => table === 'radcheck' && op === 'delete');
    assert.equal(checks[2].attribute, 'Cleartext-Password'); // retain independent rejection controls
  }
});

test('an expired prepaid account cannot regain its password through active-status retries', async () => {
  current.expiredAt = new Date(0);
  await queue.syncSingleUserToRadius(current.id);
  assert.deepEqual(inserted(), []);
});

test('wrong target, withdrawn approval, local or inactive router cannot receive queued credentials', async () => {
  for (const change of [{ routerId: null, router: null }, { routerId: 'east', router: { ...router, id: 'east' } },
    { approvalStatus: 'pending' }, { approvalStatus: 'rejected' }, { connectionType: 'HOTSPOT' },
    { router: { ...router, authMode: 'local' } }, { router: { ...router, isActive: false } },
    { updatedAt: new Date(21) }]) {
    current = { ...account, ...change };
    await assert.rejects(queue.syncSingleUserToRadius(current.id, account));
  }
  assert.deepEqual(changes, []);
});

test('an old delete without NAS provenance cannot remove a replacement login or close sessions', async () => {
  jobs.push({ id: 'old', pppoeUserId: 'removed', username: 'alice', status: 'PENDING', syncType: 'delete',
    retryCount: 0, maxRetries: 5, updatedAt: new Date(), nextRetryAt: new Date(0) });
  const result = await queue.processRetryQueue();
  assert.deepEqual(changes, []);
  assert.equal(result.succeeded, 0);
  assert.equal(jobs[0].status, 'DEAD');
  assert.equal((await status.POST(request({ queueId: jobs[0].id }))).status, 409);
});

test('invalid queue IDs and active claims are not reset by a manual retry', async () => {
  for (const queueId of [[], {}, ' ', 10]) assert.equal((await status.POST(request({ queueId }))).status, 400);
  jobs.push({ id: 'held', syncType: 'full', status: 'SYNCING' });
  assert.equal((await status.POST(request({ queueId: 'held' }))).status, 409);
  assert.equal(jobs[0].status, 'SYNCING');
});

test('failed fleet sync distinguishes durable scheduling from a failed enqueue and hides diagnostics', async () => {
  error = Error('private-driver');
  for (failQueue of [true, false]) {
    const response = await fleet.POST(request());
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const result = await response.json();
    assert.equal(result.success, false);
    assert.equal(result.failed, 1);
    assert.equal(result.queued, failQueue ? 0 : 1);
    assert.doesNotMatch(JSON.stringify([jobs, result]), /private-/);
  }
});

async function schedule() {
  error = Error('private-driver');
  await fleet.POST(request());
  error = undefined;
  changes = [];
  assert.equal(jobs.length, 1);
  jobs[0].nextRetryAt = new Date(0);
}

test('a delayed old-branch operation cannot write even if the username and timestamp match', async () => {
  await schedule();
  current.routerId = 'east';
  current.router.id = 'east';
  await queue.processRetryQueue();
  assert.deepEqual(changes, []);
  assert.equal(jobs[0].status, 'DEAD');
});

test('a retry applies once under concurrent claims and does not return old driver messages', async () => {
  await schedule();
  const results = await Promise.all([queue.processRetryQueue(), queue.processRetryQueue()]);
  assert.equal(results.reduce((sum, result) => sum + result.succeeded, 0), 1);
  assert.equal(jobs[0].status, 'SYNCED');
  assert.equal(inserted().filter(row => row.attribute === 'Cleartext-Password').length, 1);
  jobs.push({ status: 'DEAD', lastError: 'private-driver', username: 'private-legacy', syncType: 'delete' });
  const response = await status.GET(request());
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.doesNotMatch(await response.text(), /private-/);
});

test('reconciliation separates NAS rows, respects isolation, and never offers a voucher as a stale PPPoE user', async () => {
  current.status = 'isolated';
  rows.radcheck = [{ id: 1, username: 'alice', nas_identifier: 'east', attribute: 'Cleartext-Password', value: account.password },
    { id: 2, username: 'voucher-private', nas_identifier: null, attribute: 'Cleartext-Password', value: 'secret' }];
  rows.radusergroup = [{ id: 1, username: 'alice', nas_identifier: 'east', groupname: 'isolir' }];
  let report = await review.runReconciliation();
  assert.equal(report.missingInRadius.length, 1);
  assert.equal(report.staleInRadius.length, 1);
  assert.equal(report.staleInRadius[0].nasIdentifier, 'east');
  rows.radcheck.push({ ...rows.radcheck[0], id: 3, nas_identifier: 'west' });
  rows.radusergroup.push({ ...rows.radusergroup[0], id: 2, nas_identifier: 'west' });
  report = await review.runReconciliation();
  assert.equal(report.summary.criticalCount, 0);
  assert.deepEqual(report.mismatchProfile, []);
  assert.deepEqual(report.mismatchIp, []);
  assert.doesNotMatch(JSON.stringify(report), /private-|voucher-private/);
  current.status = 'stop';
  rows.radcheck = [];
  rows.radusergroup = [];
  assert.equal((await review.runReconciliation()).summary.totalIssues, 0);
});

test('daily repair ignores a foreign NAS group, fixes only confirmed drift on the assigned NAS', async () => {
  rows.radusergroup.push({ id: 1, username: 'alice', groupname: 'isolir', nas_identifier: 'east' });
  assert.equal((await repair.runProfileSyncRepair()).repaired, 0);
  assert.deepEqual([changes, hardware], [[], []]);
  rows.radusergroup.push({ id: 2, username: 'alice', groupname: 'isolir', nas_identifier: 'west' });
  const result = await repair.runProfileSyncRepair();
  assert.equal(result.repaired, 1);
  assert.deepEqual(hardware, ['verified']);
  assert.ok(changes.every(([, , row]) => row.nas_identifier === 'west'));
  assert.equal(result.repairedUsers[0].kicked, false);
});

test('daily local profile repair never mirrors to RADIUS or reports a refused write as success', async () => {
  current.router.authMode = 'local';
  current.syncedToRadius = false;
  rejected = true;
  let result = await repair.runProfileSyncRepair();
  assert.equal(result.repaired, 0);
  assert.equal(result.errors.length, 1);
  assert.deepEqual(changes, []);
  assert.deepEqual(hardware, [['west', 'update', 'local-basic', 'subscriber']]);
  rejected = false;
  result = await repair.runProfileSyncRepair();
  assert.equal(result.repaired, 1);
  assert.equal(result.repairedUsers[0].kicked, true);
  assert.deepEqual(changes, []);
  assert.equal(hardware.at(-1), 'kick');
});

test('manual retry binds the displayed queue revision and turns transferred or legacy items into review-only rows', async () => {
  await schedule();
  const job = jobs[0];
  job.status = 'DEAD';
  jobs.push({id:'private-code', pppoeUserId:'private-owner', username:'private-username', syncType:'delete',
    status:'DEAD', lastError:'private-provider', updatedAt:new Date()});
  const read = async () => (await (await status.GET(request())).json()).failedSyncs;
  const initial = await read();
  assert.equal(initial[0].canRetry, true);
  assert.equal(initial[1].canRetry, false);
  assert.match(initial[1].id, /^review-/);
  assert.doesNotMatch(JSON.stringify(initial), /private-/);
  const retry = () => status.POST(request({ queueId: job.id, updatedAt: initial[0].updatedAt }));
  const revision = job.updatedAt;
  job.updatedAt = new Date(+revision + 1);
  assert.equal((await retry()).status,409);
  job.updatedAt = revision;
  current.routerId = 'transferred';
  assert.equal((await read())[0].canRetry,false);
  assert.equal((await retry()).status,409);
  current.routerId = 'west';
  assert.equal((await (await retry()).json()).queued,true);
  assert.equal((await retry()).status,409);
  assert.deepEqual(changes,[]);
});

test('a RADIUS claim missing its timestamp is held for review without replaying data', async () => {
  await schedule();
  Object.assign(jobs[0], {status:'SYNCING', lastAttemptAt:null});
  await queue.processRetryQueue();
  assert.equal(jobs[0].status, 'DEAD');
  assert.equal(await queue.manualRetry(jobs[0].id),false);
  assert.deepEqual(changes,[]);
});
