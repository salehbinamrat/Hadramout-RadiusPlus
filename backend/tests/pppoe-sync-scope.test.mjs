// Real handlers, operator resolution and local-write guard. All I/O uses synthetic fixtures.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

export const NextResponse = Response;
export const decryptSecret = value => value;
export const generateUniqueReferralCode = async () => 'fixture';
export const nowWIB = () => new Date('2026-01-01T00:00:00Z');
export const reloadFreeRadius = async () => { reloads++; };
const superAdmin = { id: 'operator', role: 'SUPER_ADMIN', isActive: true };
const staff = { ...superAdmin, role: 'ADMIN', collectorRouterIds: ['west'] };
const branch = { ...staff, areaId: 'one' };
let operator, grant, conflict, unavailable, changed, events, writes, queries, reloads, opened, closed;
export const requirePermission = async key => (!grant || grant === key)
  ? { authorized: true, session: { user: superAdmin } } // stale session role
  : { authorized: false, response: new Response(null, { status: 403 }) };
export const requireAnyPermission = async keys => requirePermission(keys.includes(grant) ? grant : keys[0]);

const west = { id: 'west', name: 'West', type: 'mikrotik', isActive: true, authMode: 'local',
  ipAddress: '192.0.2.1', nasname: '192.0.2.1', username: 'device-login', password: 'fixture-device', port: 8728 };
const east = { ...west, id: 'east', ipAddress: '192.0.2.2', nasname: '192.0.2.2' };
const profile = { name: 'Plan', groupName: 'basic', price: 1, validityValue: 30 };
const user = { id: 'a', username: 'alice', routerId: 'west', areaId: 'one', password: 'fixture-db',
  updatedAt: new Date(1), status: 'active', profile, connectionType: 'PPPOE', syncedToRadius: false };
const people = [user, { ...user, username: 'absent', id: 'b' }, { ...user, username: 'other-branch', id: 'c', areaId: 'two' },
  { ...user, username: 'other-router', id: 'd', routerId: 'east' }, { ...user, username: 'global', id: 'e', routerId: null }];
const remote = ['alice', 'other-branch', 'other-router', 'orphan'].map(name =>
  ({ '.id': '*1', name, profile: 'basic', service: 'pppoe', password: 'fixture-remote', disabled: 'false',
    comment: name === 'alice' ? 'hadramout:local:ppp:a' : 'Salfanet-fixture-private' }));

export class RouterOSAPI {
  constructor(options) { opened++; events.push(options.host); }
  on() {}
  async connect() {}
  async close() { closed++; }
  async write(command, args) {
    queries.push([command, args]);
    if (unavailable) throw new Error('fixture-provider');
    return command === '/ppp/secret/print' ? remote : [];
  }
}

function subscribers(where) {
  return people.filter(row => Object.entries(where).every(([key, value]) =>
    value?.in ? value.in.includes(row[key]) : row[key] === value));
}
const insert = async ({ data }) => { writes.push(data); return { ...data, updatedAt: user.updatedAt }; };
const deleteMany = async ({ where }) => { queries.push(['deleteMany', where]); };
export const prisma = {
  adminUser: { findUnique: async () => operator },
  company: { findFirst: async () => null },
  pppoeProfile: { findUnique: async () => profile },
  hotspotVoucher: { findUnique: async () => null },
  router: {
    findUnique: async ({ where }) => { events.push('router'); return where.id === 'west' ? west : east; },
    findMany: async ({ where }) => {
      events.push('routers');
      if (where.OR && conflict) return [west, { ...west, id: 'retired', isActive: false }];
      return [west, east].filter(row => !where.id || where.id.in.includes(row.id));
    },
  },
  pppoeUser: {
    findMany: async ({ where }) => { events.push('people'); return subscribers(where); },
    findFirst: async ({ where }) => subscribers(where)[0] ?? null,
    findUnique: async ({ where }) => changed && where.username ? { ...user, updatedAt: new Date(2) } : subscribers(where)[0] ?? null,
    create: insert,
    updateMany: async ({ where }) => ({
      count: changed ? 0 : subscribers(where).length + writes.filter(row => row.id === where.id).length,
    }),
  },
  radcheck: { findFirst: async () => null, create: insert, deleteMany },
  radusergroup: { create: insert, deleteMany },
  radreply: { create: insert, deleteMany },
  $transaction: async fn => fn(prisma),
  $executeRaw: async (parts, ...args) => { queries.push([parts.join('?'), args]); },
};

const fakes = new Set(['next/server', 'server-only', 'node-routeros', '@/server/db/client', '@/lib/timezone',
  '@/server/middleware/api-auth', '@/server/services/referral.service', '@/server/crypto/secret-vault',
  '@/server/services/radius/freeradius.service']);
const hooks = registerHooks({ resolve(name, ctx, next) {
  if (fakes.has(name)) return { shortCircuit: true, url: import.meta.url };
  if (name.startsWith('@/')) return { shortCircuit: true, url: new URL('../src/' + name.slice(2) + '.ts', import.meta.url).href };
  if (name === '../_sync' || name === './tenant-scope') return { shortCircuit: true, url: new URL(name + '.ts', ctx.parentURL).href };
  return next(name, ctx);
} });
after(() => hooks.deregister());
let audit, check, preview, radius;
before(async () => {
  audit = await import('../src/app/api/pppoe/users/sync-audit/route.ts');
  check = await import('../src/app/api/pppoe/users/sync-check/route.ts');
  preview = await import('../src/app/api/pppoe/users/sync-mikrotik/route.ts');
  radius = await import('../src/app/api/pppoe/users/[id]/sync-radius/route.ts');
});
beforeEach(() => {
  operator = staff;
  grant = null;
  conflict = unavailable = changed = false;
  events = [];
  writes = [];
  queries = [];
  reloads = opened = closed = 0;
});
const request = (body = {}, routerId = 'west') => ({ url: 'http://localhost/?routerId=' + routerId, json: async () => body });
const fix = (username, action = 'update_password') => ({ username, action });
const sync = id => radius.POST(request(), { params: Promise.resolve({ id }) });
const importOptions = { routerId: 'west', profileId: 'plan', selectedUsernames: ['orphan'], syncToRadius: false };
async function read(response, status = 200) {
  const text = await response.text();
  assert.doesNotMatch(text, /fixture-(device|db|remote|private|provider)|"password":|device-login/i);
  assert.equal(response.status, status, text);
  return JSON.parse(text);
}

test('stale global role never grants unassigned, inactive or area-only accounts router access', async () => {
  for (operator of [{ ...staff, collectorRouterIds: [] }, { ...superAdmin, isActive: false },
      { ...branch, collectorRouterIds: [] }, null]) {
    for (const response of [await audit.GET(request()), await preview.GET(request()), await check.GET(request()),
      await audit.POST(request({ routerId: 'west', fixes: [fix('alice')] })),
      await preview.POST(request(importOptions)), await check.POST(request({ usernames: ['alice'] })), await sync('a')]) {
      assert.equal(response.status, 403);
    }
  }
  assert.deepEqual([events, writes, queries], [[], [], []]);
});

test('explicit foreign targets and absent permission are denied before contacting a router', async () => {
  for (const route of [preview, audit]) {
    assert.equal((await route.GET(request({}, 'east'))).status, 403);
    assert.equal((await route.POST(request({ ...importOptions, routerId: 'east', fixes: [fix('alice')] }))).status, 403);
  }
  grant = 'customers.view';
  for (const route of [preview, audit, check, radius]) assert.equal((await route.POST(request(), {})).status, 403);
  assert.deepEqual(events, []);
});

test('audit compares passwords internally and limits both differences and totals to the assigned branch', async () => {
  operator = branch;
  const response = await audit.GET(request());
  assert.match(response.headers.get('Cache-Control'), /no-store/);
  const { differences, stats } = await read(response);
  assert.deepEqual(differences.map(d => [d.username, d.type]), [['alice','password_mismatch'], ['absent','missing_in_mikrotik']]);
  assert.deepEqual([stats.dbCount, stats.mtCount, stats.missingInDb], [2,1,0]);
  const checkResult = await read(await check.GET(request()));
  assert.deepEqual(checkResult.missing.map(u => u.username), ['absent']);
  assert.deepEqual(checkResult.nasChecked, [{ routerId: 'west', routerName: 'West', dbCount: 2, mtCount: 1 }]);
  assert.deepEqual(queries.at(-1)[1], ['=.proplist=name']);
  assert.equal((await preview.GET(request())).status, 403);
  assert.equal((await preview.POST(request(importOptions))).status, 403);
  assert.equal((await audit.POST(request({ routerId: 'west', fixes: [fix('orphan','delete_secret')] }))).status, 403);
});

test('router-only audit and preview omit foreign accounts and private fields, import uses only explicit selection', async () => {
  const result = await read(await audit.GET(request()));
  const orphan = result.differences.find(d => d.type === 'missing_in_db');
  assert.equal(orphan.username, 'orphan');
  assert.equal(orphan.deletable, false);
  assert.doesNotMatch(JSON.stringify(result), /other-router/);
  const previewed = await read(await preview.GET(request()));
  assert.deepEqual(previewed.data.secrets.map(s => s.username), ['alice','other-branch','orphan']);
  assert.equal(previewed.data.new, 1);
  assert.doesNotMatch(queries.at(-1)[1][0], /password|comment|caller-id/);
  await read(await preview.POST(request({ ...importOptions, selectedUsernames: [] })), 400);
  const imported = await read(await preview.POST(request(importOptions)));
  assert.equal(imported.stats.imported, 1);
  assert.deepEqual(writes.map(u => [u.username, u.routerId]), [['orphan','west']]);
  assert.equal(writes[0].password, 'fixture-remote');
  assert.equal(opened, closed);
});

test('optional RADIUS import only writes the selected NAS, stale rows never trigger credential replacement', async () => {
  const run = () => preview.POST(request({ ...importOptions, syncToRadius: true }));
  changed = true;
  const partial = await read(await run());
  assert.equal(partial.stats.imported, 1);
  assert.equal(partial.errors.length, 1);
  assert.equal(reloads, 0);
  assert.equal(queries.filter(q => q[0] === 'deleteMany').length, 0);
  changed = false;
  writes = [];
  assert.deepEqual((await read(await run())).errors, []);
  assert.equal(reloads, 1);
  const deletes = queries.filter(q => q[0] === 'deleteMany');
  assert.equal(deletes.length, 3);
  for (const row of [...deletes.map(q => q[1]), ...writes.slice(1)]) {
    assert.equal(row.nas_identifier, 'west');
    assert.equal(row.username, 'orphan');
  }
});

test('failed device reads cannot become suggested fixes or reveal provider errors', async () => {
  unavailable = true;
  await read(await audit.GET(request()), 502);
  await read(await preview.GET(request()), 500);
  const result = await read(await check.GET(request()));
  assert.deepEqual(result.missing, []);
  assert.ok(result.nasChecked[0].error);
  const fixed = await read(await audit.POST(request({ routerId: 'west', fixes: [fix('alice')] })));
  assert.equal(fixed.stats.failed, 1);
  assert.equal(opened, closed);
});

test('ambiguous router addresses cannot be used for audits, imports, or writes', async () => {
  conflict = true;
  await read(await audit.GET(request()), 404);
  await read(await preview.POST(request(importOptions)), 404);
  const result = await read(await check.POST(request({ usernames: ['alice'] })));
  assert.equal(result.failed, 1);
  assert.equal(opened, 0);
  assert.deepEqual(writes, []);
});

test('both repair handlers enforce current branch, username, router, and unchanged row before a write', async () => {
  operator = branch;
  const targets = ['other-router', 'other-branch', 'alice'];
  const repair = () => audit.POST(request({ routerId: 'west', fixes: targets.map(name => fix(name)) }));
  assert.deepEqual((await read(await repair())).stats, { total: 3, success: 1, failed: 2 });
  assert.equal((await read(await check.POST(request({ usernames: targets })))).failed, 2);
  assert.equal(queries.filter(q => q[0] === '/ppp/secret/set').length, 2);
  changed = true;
  assert.equal((await read(await repair())).stats.success, 0);
  assert.equal(opened, 2);
});

test('single RADIUS sync is transactional, rejects concurrent changes and isolates null NAS entries', async () => {
  operator = branch;
  for (const id of ['c', 'd', 'e']) await read(await sync(id), 404);
  changed = true;
  await read(await sync('a'), 404);
  assert.deepEqual([writes, queries, reloads], [[], [], 0]);
  changed = false;
  await read(await sync('a'));
  operator = superAdmin;
  await read(await sync('e'));
  assert.equal(queries.length, 6);
  for (const [sql, [name, nas]] of queries) {
    assert.match(sql, /nas_identifier <=> \?/);
    assert.equal(nas, name === 'alice' ? 'west' : null);
  }
  assert.equal(reloads, 2);
});

test('a sync never reactivates a blocked, stopped, rejected, pending or non-PPPoE account', async () => {
  operator = superAdmin;
  for (const patch of [{ status: 'stop' }, { status: 'blocked' }, { approvalStatus: 'pending' },
    { approvalStatus: 'rejected' }, { connectionType: 'STATIC_IP' }]) {
    people.push({ ...user, id: 'test', ...patch });
    try { await read(await sync('test'), 404); }
    finally { people.pop(); }
  }
  assert.deepEqual([writes, queries, reloads], [[], [], 0]);
});
