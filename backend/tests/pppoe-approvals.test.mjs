import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import * as tenant from '../src/server/auth/tenant-scope.ts';

// Exercise the live scope resolver, routes and service. All writes and queued work
// use synthetic adapters. No application bootstrap, router or network connection.
const admin = { id: 'op', role: 'ADMIN', areaId: 'west', collectorRouterIds: ['r1'] };
const pending = { id: 'user', name: 'name', username: 'fixture', password: 'hidden',
  updatedAt: new Date(0), approvalStatus: 'pending', profile: { name: 'profile', groupName: 'g' } };
const expectedScope = { areaId: 'west', routerId: { in: ['r1'] } };
let operator, canEdit, listing, changed, found, decision;
const effects = [];
const radius = { create: () => effects.push('radius'), deleteMany: () => effects.push('delete') };
const db = {
  adminUser: { findUnique: ({ where }) => where.id === admin.id ? operator : null },
  pppoeUser: {
    findMany(args) { listing = args; return []; },
    findFirst({ where }) {
      assert.deepEqual(where, { id: pending.id, ...expectedScope });
      return found;
    },
    updateMany(args) { decision = args; return { count: changed }; },
  },
  $transaction: fn => fn({ ...db, radcheck: radius, radusergroup: radius, radreply: radius }),
};
const stubs = {
  'next/server': { NextResponse: Response },
  '@/server/auth/tenant-scope': tenant,
  './tenant-scope': tenant,
  '@/server/db/client': { prisma: db },
  '@/server/middleware/api-auth': {
    requirePermission: key => key === 'customers.view' || (key === 'customers.edit' && canEdit)
      ? { authorized: true, userId: admin.id, session: { user: { id: admin.id, role: 'SUPER_ADMIN' } } }
      : { authorized: false, response: new Response(null, { status: 403 }) },
    checkPermission: (id, key) => ({ authorized: id === admin.id && key === 'customers.edit' && canEdit }),
  },
  '@/server/services/activity-log.service': { logActivity: () => effects.push('audit') },
  './external-task.service': { enqueueTask: (_tx, _type, _id, task) => effects.push(task) },
};
function load(path) {
  const source = readFileSync(new URL('../src/' + path + '.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  const exports = {};
  new Function('exports', 'require', outputText)(exports, key => stubs[key] ?? {});
  return exports;
}
stubs['@/server/auth/resolve-operator-scope'] = load('server/auth/resolve-operator-scope');
stubs['@/server/services/pppoe.service'] = load('server/services/pppoe.service');
stubs['@/lib/api-response'] = load('lib/api-response');
const { GET, POST } = load('app/api/pppoe/approvals/route');
const submit = (action, reason = 'reason', userId = 'user') =>
  POST({ json: async () => ({ action, reason, userId }) });

test('registration list uses live assignments despite stale JWT and restricts documents to editors', async () => {
  operator = admin;
  for (canEdit of [false, true]) {
    const response = await GET();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(listing.where, { ...expectedScope, approvalStatus: 'pending' });
    assert.deepEqual(listing.select.router, { select: { name: true } });
    for (const field of ['password', 'fcmTokens', 'balance']) assert.ok(!listing.select[field]);
    for (const field of ['idCardNumber', 'idCardPhoto', 'installationPhotos']) {
      assert.equal(Boolean(listing.select[field]), canEdit);
    }
  }
  operator = { ...admin, isActive: false };
  listing = null;
  assert.equal((await GET()).status, 403);
  assert.equal(listing, null);
});

test('inactive, malformed, missing or stale approvals cannot issue RADIUS writes or notifications', async () => {
  canEdit = false;
  assert.equal((await submit('approve')).status, 403);
  canEdit = true;
  operator = null;
  assert.equal((await submit('approve')).status, 403);
  operator = admin;
  for (const args of [['reject', ' '], ['reject', 1], ['approve', null, {}], ['other']]) {
    assert.equal((await submit(...args)).status, 400);
  }
  for (const action of ['approve', 'reject']) {
    found = null;
    assert.equal((await submit(action)).status, 404);
    found = pending;
    changed = 0;
    assert.equal((await submit(action)).status, 409);
    assert.deepEqual(decision.where, { ...expectedScope, id: pending.id,
      updatedAt: pending.updatedAt, approvalStatus: 'pending' });
  }
  assert.deepEqual(effects, []);
});

test('only the winning registration decision returns a minimal current receipt', async () => {
  canEdit = true;
  operator = admin;
  found = pending;
  changed = 1;
  for (const action of ['approve', 'reject']) {
    effects.length = 0;
    const response = await submit(action);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const { user } = await response.json();
    assert.deepEqual(user, { id: pending.id, username: pending.username,
      ...(action === 'approve' ? { status: 'active', approvalStatus: 'approved', syncedToRadius: true }
        : { status: 'rejected', approvalStatus: 'rejected' }) });
    assert.equal(decision.data.approvedBy, admin.id);
    assert.equal(decision.data.status, user.status);
    assert.equal(effects.includes('reload_radius'), action === 'approve');
    assert.equal(effects.includes('audit'), true);
  }
});
