// No device access. Exercise all three legacy handlers with the real live-scope
// resolver and synthetic DB, reload and disconnect adapters.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import * as tenant from '../src/server/auth/tenant-scope.ts';

const admin = { id: 'operator', role: 'SUPER_ADMIN', isActive: true };
const router = { id: 'nas', authMode: 'local', isActive: true, updatedAt: new Date(0) };
const account = { id: 'account', username: 'customer', approvalStatus: null, status: 'active',
  password: 'private', createdAt: new Date(0), updatedAt: new Date(1), routerId: router.id };
let current, authorized, failWrite, reads;
const effects = [];
const radius = {
  deleteMany: ({ where }) => effects.push(['delete', where]),
  create: ({ data }) => effects.push(['insert', data.nas_identifier]),
};
const db = {
  adminUser: { findUnique: ({ where }) => where.id === admin.id ? current : null },
  router: {
    findMany: () => { reads++; return [router]; },
    findUnique: () => { reads++; return router; },
    updateMany: ({ where }) => { effects.push(['mode', where]); return { count: 1 }; },
  },
  pppoeUser: {
    findMany: ({ where }) => {
      reads++;
      assert.deepEqual(where.OR, [{ approvalStatus: null }, { approvalStatus: 'approved' }]);
      assert.ok(where.status.in.every(status => ['active', 'isolated', 'blocked', 'stop'].includes(status)));
      assert.equal(where.connectionType, 'PPPOE');
      return [account];
    },
    update: ({ where }) => {
      assert.equal(where.routerId, account.routerId);
      assert.equal(where.updatedAt, account.updatedAt);
      assert.equal(where.approvalStatus, null);
      if (failWrite) throw Error('private credentials inside database error');
      return { updatedAt: new Date(2) };
    },
    findFirst: ({ where }) => where.updatedAt.getTime() === 2 && where.routerId === router.id ? account : null,
  },
  $transaction: fn => fn({ ...db, radcheck: radius, radusergroup: radius, radreply: radius }),
};
const mocks = {
  'next/server': { NextResponse: Response },
  './tenant-scope': tenant,
  '@/server/db/client': { prisma: db },
  '@/server/middleware/api-auth': {
    requirePermission: key => authorized && key === 'customers.edit'
      ? { authorized: true, session: { user: admin } }
      : { authorized: false, response: new Response(null, { status: 403 }) },
  },
  '@/server/services/radius/freeradius.service': { reloadFreeRadius: () => effects.push(['reload']) },
  '@/server/services/radius/coa.service': {},
  '@/server/services/radius/verified-disconnect': {
    disconnectSessions: async (u, _send, valid) => {
      assert.equal(await valid(), true);
      effects.push(['disconnect', u.routerId]);
      return 1;
    },
  },
  '@/server/services/radius/access-policy': { subscriberRouterEvidence: () => new Map([[router.id, { liveHost: 'host' }]]) },
  '@/server/services/mikrotik/ppp-secret.service': {
    shouldCreatePppSecret: () => ({ shouldCreate: true, disabled: false }),
    managePppSecret: (id, action, params) => {
      effects.push([action, id, params.expected.id, params.expected.host]);
      return { success: true };
    },
  },
};
function load(path) {
  const source = readFileSync(new URL('../src/' + path + '.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  const exports = {};
  new Function('exports', 'require', outputText)(exports, name => {
    assert.ok(mocks[name], 'unmocked adapter ' + name);
    return mocks[name];
  });
  return exports;
}
mocks['@/server/auth/resolve-operator-scope'] = load('server/auth/resolve-operator-scope');
mocks['../_radius-maintenance'] = load('app/api/pppoe/users/_radius-maintenance');
const routes = ['bulk-sync-radius', 'bulk-migrate-radius', 'migrate-local-auth']
  .map(path => load('app/api/pppoe/users/' + path + '/route').POST);
const request = (body = { routerId: router.id }) => new Request('http://localhost', {
  method: 'POST', body: JSON.stringify(body),
});

test('maintenance refuses inactive, missing and scoped operators despite a global JWT before fleet reads', async () => {
  reads = 0;
  for (const handler of routes) {
    authorized = false;
    current = admin;
    assert.equal((await handler(request())).status, 403);
    authorized = true;
    for (current of [null, { ...admin, isActive: false },
      { ...admin, role: 'ADMIN', areaId: 'west', collectorRouterIds: [router.id] }]) {
      assert.equal((await handler(request())).status, 403);
    }
    current = admin;
    for (const body of [null, [], { routerId: '' }, { routerId: { in: ['nas'] } }, { id: 'typo' }]) {
      assert.equal((await handler(request(body))).status, 400);
    }
    assert.equal((await handler(new Request('http://localhost', { method: 'POST', body: '{' }))).status, 400);
  }
  assert.equal((await routes[1](request({}))).status, 400);
  assert.equal(reads, 0);
  assert.deepEqual(effects, []);
});

test('RADIUS writes and disconnects stay on the assigned NAS, only verified local accounts get secrets', async () => {
  authorized = true;
  current = admin;
  for (const handler of routes) {
    effects.length = 0;
    const response = await handler(request());
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const body = await response.json();
    assert.doesNotMatch(JSON.stringify(body), /private|customer/);
    if (handler === routes[2]) {
      assert.deepEqual(effects, [['create', router.id, account.id, 'host']]);
    } else {
      const identity = { username: account.username, nas_identifier: router.id };
      assert.deepEqual(effects.slice(0, 4), [['delete', identity], ['delete', identity], ['delete', identity], ['insert', router.id]]);
      assert.equal(effects.some(([kind]) => kind === 'mode'), handler === routes[1]);
      assert.deepEqual(effects.slice(-2), [['reload'], ['disconnect', router.id]]);
      assert.equal(body.summary.synced, 1);
    }
  }
});

test('a failed account write cannot switch authentication or disclose database errors', async () => {
  effects.length = 0;
  authorized = true;
  current = admin;
  failWrite = true;
  const response = await routes[1](request());
  assert.equal(response.status, 409);
  assert.doesNotMatch(await response.text(), /private|customer/);
  assert.deepEqual(effects, []);
});
