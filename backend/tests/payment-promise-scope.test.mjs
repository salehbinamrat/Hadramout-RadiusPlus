// Real promise handlers. In-memory transaction snapshots and synthetic transports only.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { registerHooks } from 'node:module';

const admin = { id: 'operator', role: 'SUPER_ADMIN', isActive: true };
const staff = { ...admin, role: 'ADMIN', areaId: 'one', collectorRouterIds: ['west'] };
const west = { id: 'west', nasname: '192.0.2.1', ipAddress: '192.0.2.1', port: 8728, authMode: 'radius', isActive: true };
const subscriber = { id: 'u', username: 'alice', password: 'private', routerId: 'west', router: west, areaId: 'one',
  status: 'active', approvalStatus: 'approved', syncedToRadius: false, connectionType: 'PPPOE',
  ipAddress: '192.0.2.10', profile: { groupName: 'basic' }, updatedAt: new Date(1), createdAt: new Date(0) };
const existing = { id: 'p', pppoeUserId: 'u', createdByAdminId: 'private', createdByRole: 'admin', status: 'active',
  promiseDate: new Date(100), notes: 'note', latitude: 12, longitude: 43 };
const input = { promiseDate: '2099-12-31', notes: 'note', latitude: 12, longitude: 43 };
let operator, state, transports, locked, fail, ambiguous, stale, localSuccess, grant;
export const NextResponse = Response;
export const requirePermission = async key => !grant || grant === key
  ? { authorized: true, userId: 'operator', session: { user: admin } }
  : { authorized: false, response: new Response(null, { status: 403 }) };
export const sendDisconnectRequest = async () => { throw Error('Unexpected direct disconnect'); };
export const disconnectSessions = async (user, send, current) => {
  if (send === sendDisconnectRequest && await current()) transports.push(['verified', user.routerId, state.user.status]);
};
export const managePppSecret = async (id, action, options) => {
  transports.push([id, action, options.profile, options.expected.host]);
  return { success: localSuccess };
};
export const kickPppoeSession = async (id, name) => transports.push(['kick', id, name]);
export const sendIsolationNotice = async id => transports.push(['notice', id, state.user.status]);
const select = (row, fields) => Object.fromEntries(Object.keys(fields).filter(k => fields[k]).map(k => [k, row[k]]));
const sessionPromise = { ...existing };
function adapter(snapshot) {
  const write = async args => {
    snapshot.radius.push(args.where || args.data);
    if (fail) throw Error('private');
  };
  const radius = { deleteMany: write, create: write };
  return {
    $queryRaw: async parts => { locked.push(parts[0]); },
    router: { findMany: async () => ambiguous ? [west, { ...west, id: 'second' }] : [snapshot.user.router] },
    invoice: { findFirst: async ({ where }) => where.id === 'wrong' ? null : { id: where.id, invoiceType: where.id === 'credit' ? 'TOPUP' : 'MONTHLY' } },
    suspendRequest: { findFirst: async () => snapshot.onLeave ? { id: 'leave' } : null },
    pppoeUser: {
      findFirst: async ({ where, select: fields }) => {
        const user = snapshot.user;
        if (where.id !== user.id || (where.areaId && where.areaId !== user.areaId) ||
            (where.routerId?.in && !where.routerId.in.includes(user.routerId)) || (where.updatedAt && stale)) return null;
        return select(user, fields);
      },
      update: async ({ data }) => {
        Object.assign(snapshot.user, data, { updatedAt: new Date(2) });
        return { updatedAt: snapshot.user.updatedAt };
      },
    },
    paymentPromise: {
      findMany: async ({ select: fields }) => [select(sessionPromise, fields)],
      findFirst: async () => snapshot.promise?.status === 'active' ? snapshot.promise : null,
      create: async ({ data, select: fields }) => {
        snapshot.promise = { id: 'p', ...data };
        return select(snapshot.promise, fields);
      },
      updateMany: async ({ where, data }) => {
        if (where.pppoeUserId !== 'u' || where.id !== snapshot.promise?.id || where.status !== 'active') return { count: 0 };
        Object.assign(snapshot.promise, data);
        return { count: 1 };
      },
    },
    radcheck: radius, radusergroup: radius, radreply: radius,
  };
}
export const prisma = {
  adminUser: { findUnique: async () => operator },
  get pppoeUser() { return adapter(state).pppoeUser; },
  get paymentPromise() { return adapter(state).paymentPromise; },
  get router() { return adapter(state).router; },
  $transaction: async fn => {
    const draft = structuredClone(state);
    const result = await fn(adapter(draft));
    state = draft;
    return result;
  },
};
const mocked = new Set(['next/server', '@/server/db/client', '@/server/middleware/api-auth',
  '@/server/services/mikrotik/ppp-secret.service', '@/server/services/radius/coa.service',
  '@/server/services/radius/verified-disconnect', '@/server/services/notifications/isolation-notice.service']);
const hooks = registerHooks({ resolve(name, context, next) {
  if (mocked.has(name)) return { shortCircuit: true, url: import.meta.url };
  if (name.startsWith('@/server/')) return { shortCircuit: true, url: new URL('../src/' + name.slice(2) + '.ts', import.meta.url).href };
  if (name === './tenant-scope') return { shortCircuit: true, url: new URL(name + '.ts', context.parentURL).href };
  return next(name, context);
} });
after(() => hooks.deregister());
let api;
before(async () => { api = await import('../src/app/api/pppoe/users/[id]/promise/route.ts'); });
beforeEach(() => {
  operator = staff;
  state = { user: structuredClone(subscriber), promise: null, radius: [] };
  transports = [];
  locked = [];
  fail = ambiguous = stale = false;
  localSuccess = true;
  grant = null;
});
const run = (method, body = input) => api[method]({ json: async () => body }, { params: Promise.resolve({ id: 'u' }) });
async function read(method, status, body) {
  const res = await run(method, body);
  const text = await res.text();
  assert.doesNotMatch(text, /private|password|createdByAdminId/i);
  assert.equal(res.status, status, text);
  assert.match(res.headers.get('Cache-Control'), /no-store/);
  return JSON.parse(text);
}

test('permission, live operator, subscriber scope and approval must all pass before reading or mutating promises', async () => {
  for (const method of ['GET', 'POST', 'DELETE']) {
    operator = { ...admin, isActive: false };
    await read(method, 403);
    operator = { ...staff, areaId: 'two' };
    await read(method, 404);
    operator = { ...staff, collectorRouterIds: ['east'] };
    await read(method, 404);
    operator = staff;
    for (const status of ['pending', 'rejected']) {
      state.user.approvalStatus = status;
      await read(method, 409);
    }
    state.user.approvalStatus = null;
  }
  grant = 'customers.view';
  assert.equal((await run('POST')).status, 403);
  assert.equal((await run('DELETE')).status, 403);
  assert.deepEqual([state.promise, state.radius, transports], [null, [], []]);
});

test('history omits operator IDs and permits location only for a live global administrator', async () => {
  const [row] = (await read('GET', 200)).promises;
  assert.equal(row.notes, 'note');
  assert.ok(!('latitude' in row) && !('longitude' in row));
  operator = admin;
  assert.equal((await read('GET', 200)).promises[0].latitude, 12);
});

test('invoice ownership and active promise are checked under locks, receipts exclude notes and GPS', async () => {
  await read('POST', 400, { ...input, invoiceId: 'wrong' });
  assert.equal(state.promise, null);
  assert.match(locked[0], /invoices/);
  assert.match(locked[1], /pppoe_users/);
  const created = await read('POST', 201);
  assert.deepEqual(Object.keys(created.promise).sort(), ['id','promiseDate','status']);
  await read('POST', 409);
  await read('DELETE', 200);
  assert.equal(state.user.status, 'isolated');
  assert.equal(state.promise.status, 'broken');
  assert.deepEqual(transports, [['verified','west','isolated'], ['notice','u','isolated']]);
  assert.ok(state.radius.length > 0 && state.radius.every(row => row.username === 'alice' && row.nas_identifier === 'west'));
  await read('DELETE', 404);
});

test('a wallet promise never changes service on creation or cancellation', async () => {
  for (const status of ['active', 'isolated']) {
    state.user.status = status;
    await read('POST', 201, { ...input, invoiceId: 'credit' });
    assert.equal(state.user.status, status);
    await read('DELETE', 200);
    assert.equal(state.user.status, status);
    assert.equal(state.promise.status, 'broken');
    assert.deepEqual([state.radius, transports], [[], []]);
  }
});

test('a service promise cannot override an approved suspension', async () => {
  state.user.status = 'isolated';
  state.onLeave = true;
  await read('POST', 201);
  assert.equal(state.user.status, 'isolated');
  assert.deepEqual([state.radius, transports], [[], []]);
});

test('failed RADIUS updates roll back creation and cancellation without external effects', async () => {
  fail = true;
  state.user.status = 'isolated';
  await read('POST', 500);
  assert.equal(state.user.status, 'isolated');
  assert.equal(state.promise, null);
  state.promise = structuredClone(existing);
  state.user.status = 'active';
  await read('DELETE', 500);
  assert.equal(state.promise.status, 'active');
  assert.equal(state.user.status, 'active');
  assert.deepEqual([state.radius, transports], [[], []]);
});

test('unassigned global restoration replaces only null NAS records and never falls back to a disconnect', async () => {
  operator = admin;
  Object.assign(state.user, { status: 'isolated', router: null, routerId: null });
  await read('POST', 201);
  assert.ok(state.radius.length > 0 && state.radius.every(row => row.nas_identifier === null));
  assert.deepEqual(transports, []);
});

test('ambiguous ownership denies writes, and stale versions prevent post-commit transport', async () => {
  state.user.status = 'isolated';
  ambiguous = true;
  await read('POST', 403);
  assert.equal(state.promise, null);
  ambiguous = false;
  stale = true;
  await read('POST', 201);
  assert.deepEqual(transports, []);
});

test('verified local profiles use only the assigned router and a rejected update never kicks a session', async () => {
  state.user.router.authMode = 'local';
  state.user.status = 'isolated';
  localSuccess = false;
  await read('POST', 201);
  assert.deepEqual(transports, [['west','enable','basic',west.ipAddress]]);
  localSuccess = true;
  await read('DELETE', 200);
  assert.deepEqual(transports.slice(1), [['west','enable','isolir',west.ipAddress],['kick','west','alice'],['notice','u','isolated']]);
  assert.deepEqual(state.radius, []);
});
