// Real handlers with a synthetic operator, SQL rows and a non-networking socket guard.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, before, beforeEach, test } from 'node:test';
import { buildOperatorScope } from '../src/server/auth/tenant-scope.ts';

export class RouterOSAPI {
  constructor() { sockets++; throw Error('A changed router must not be contacted'); }
}
export const evaluateLocalPppSecretWriteGuard = () => { throw Error('Unexpected write'); };
export const isExplicitLocalAuthMode = mode => mode === 'local';
export const NextRequest = Request;
export const NextResponse = Response;
export const decryptSecretSafe = value => value;
export const refreshTimezoneFromDB = async () => {};
export const getTimezoneOffsetMs = () => 0;
export const todayWIBStr = () => '2026-12-20';
const staff = { id: 'staff', role: 'COLLECTOR', collectorRouterIds: ['west'] };
const superAdmin = { id: 'admin', role: 'SUPER_ADMIN' };
let newStart, operator, grant, logReads, accounting, routerReads, sockets, conflict, stale, evidence;
export const resolveSessionOperatorScope = async () => buildOperatorScope(operator);
export const requirePermission = async key => grant === key
  ? { authorized: true, session: { user: superAdmin } } // stale role in session
  : { authorized: false, response: new Response(null, { status: 403 }) };
export default { Socket: class { constructor() { sockets++; throw Error('Unexpected socket'); } } };

const west = { id: 'west', name: 'West', nasname: '192.0.2.1', ipAddress: '192.0.2.11',
  authMode: 'radius', isActive: true, secret: 'synthetic', username: 'fixture', password: 'synthetic' };
const east = { ...west, id: 'east', name: 'East', nasname: '192.0.2.2', ipAddress: '192.0.2.22' };
const authdate = new Date('2026-12-19T10:00Z');
export const prisma = {
  $queryRaw: async (sql,routerId) => {
    if (sql[0].includes('SELECT UTC_TIMESTAMP(3) AS now')) return [{now:new Date()}];
    assert.match(sql.join('?'),/FROM radius_attempts WHERE router_id=/);
    return evidence.filter(row=>row.routerId===routerId);
  },
  radpostauth: {
    findFirst: async () => { logReads++; return { authdate, reply: 'Access-Accept' }; },
    findMany: async ({select, where, take, skip}) => {
      logReads++;
      assert.deepEqual(Object.keys(select).sort(), ['authdate','id','reply','username']);
      assert.equal(where.reply, 'Access-Reject');
      assert.equal(where.OR[0].username.contains, 'fixture');
      assert.deepEqual([take,skip],[100,0]);
      return [{ id: 3, username: 'fixture', reply: 'Access-Reject', authdate }];
    },
    count: async () => { logReads++; return 1; },
  },
  router: { findUnique: async () => west, findMany: async ({where}) => {
    routerReads++;
    const routers = [west, east];
    if (conflict) routers.push({ ...east, id: 'old', isActive: false, ipAddress: west.ipAddress,
      nasname: conflict === 'both' ? west.nasname : '192.0.2.31' });
    return routers.filter(r => (!where.isActive || r.isActive) && (!where.id || where.id.in.includes(r.id)));
  } },
  radacct: {
    count: async ({where}) => {
      accounting.push(where.nasipaddress.in);
      assert.equal(where.acctstoptime,null);
      return where.OR ? stale : 1;
    },
    findFirst: async ({where}) => {
      accounting.push(where.nasipaddress.in);
      assert.deepEqual(where.NOT.map(w=>w.acctsessionid.startsWith),['mt-sync-','hs-sync-']);
      if (where.acctupdatetime===null) return {acctstarttime:newStart};
      return {acctupdatetime:newStart?new Date(0):new Date()};
    },
  },
};

const adapters = new Set(['next/server', 'net', 'node-routeros', 'server-only', '@/lib/mikrotik-voucher-guard', '@/lib/timezone', '@/server/db/client', '@/server/middleware/api-auth',
  '@/server/crypto/secret-vault', '@/server/auth/resolve-operator-scope']);
const hooks = registerHooks({ resolve(name, ctx, next) {
  if (adapters.has(name)) return { shortCircuit: true, url: import.meta.url };
  if (name.startsWith('@/server/')) return { shortCircuit: true, url: new URL('../src/' + name.slice(2) + '.ts', import.meta.url).href };
  return next(name, ctx);
} });
after(() => hooks.deregister());
let auth, status;
before(async () => {
  auth = (await import('../src/app/api/freeradius/auth-log/route.ts')).GET;
  status = (await import('../src/app/api/radius/connection-status/route.ts')).GET;
});
const request = { url: 'http://localhost/?reply=reject&search=fixture&limit=999', nextUrl: new URL('http://localhost/?probe=false') };
beforeEach(() => {
  newStart = null;
  stale = 0;
  evidence = [];
  operator = staff;
  grant = 'settings.view';
  logReads = routerReads = sockets = 0;
  accounting = [];
  conflict = false;
});

test('global authentication history and counts require both permission and active global scope', async () => {
  for (operator of [staff, { id:'area', areaId:'west' }, {}, { ...superAdmin, isActive:false }]) {
    const denied = await auth(request);
    assert.equal(denied.status, 403);
    assert.match(denied.headers.get('Cache-Control'), /no-store/);
  }
  operator = superAdmin;
  grant = 'network.view';
  const noPermission = await auth(request);
  assert.equal(noPermission.status, 403);
  assert.match(noPermission.headers.get('Cache-Control'), /no-store/);
  assert.equal(logReads, 0);
});

test('a global operator can still search and page through the original redacted history', async () => {
  operator = superAdmin;
  const response = await auth(request);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('Cache-Control'), /no-store/);
  const body = await response.json();
  assert.equal(body.total, 1);
  assert.deepEqual(body.entries, [{ id: 3, username: 'fixture', reply: 'Access-Reject', authdate: authdate.toISOString() }]);
});

test('connection status cannot infer a NAS authentication from the global log, even for global admins', async () => {
  grant = 'network.view';
  for (operator of [staff, superAdmin]) {
    const response = await status(request);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('Cache-Control'), /no-store/);
    const result = await response.json();
    assert.equal(logReads, 0);
    assert.deepEqual(result.routers.map(r => r.routerId), operator === staff ? ['west'] : ['west','east']);
    for (const r of result.routers) {
      assert.equal(r.planes.radiusAuth.status, 'unverified');
      assert.equal(r.planes.radiusAuth.lastActivityAt, null);
      assert.equal(r.planes.radiusAccounting.status, 'online');
      assert.equal(r.planes.mikrotikApi.status, 'unverified');
      assert.equal(r.planes.coaDisconnect.status, 'unverified');
    }
    assert.equal(JSON.stringify(result).includes('synthetic'), false);
    assert.equal(sockets, 0);
  }
});

test('an explicit decision only proves admission while stale accounting and CoA await confirmation', async () => {
  grant = 'network.view';
  stale = 1;
  evidence.push({routerId:'west',source:west.nasname,declared:east.nasname,outcome:'ACCEPT',
    id:'0123456789abcdef0123456789abcdef',time:new Date(),elapsed:7,card:1n,disconnectAck:1n,stopped:null});
  const [r] = (await (await status(request)).json()).routers;
  assert.equal(r.planes.radiusAuth.status,'online');
  assert.equal(r.planes.radiusAccounting.labelAr,'قراءة متأخرة');
  assert.equal(r.planes.coaDisconnect.status,'degraded');
  assert.equal(r.attempts[0].ref,'89abcdef');
  assert.equal(r.attempts[0].source,west.nasname);
  assert.equal(logReads,0);
  conflict = 'both';
  const [ambiguous] = (await (await status(request)).json()).routers;
  assert.deepEqual(ambiguous.attempts,[]);
  assert.equal(ambiguous.planes.radiusAuth.status,'unverified');
});

test('a reused NAS address gives no accounting evidence, even when the other router is out of scope', async () => {
  grant = 'network.view';
  const withProbe = { nextUrl: new URL('http://localhost/') };
  conflict = 'both';
  const result = await (await status(withProbe)).json();
  assert.equal(result.routers[0].planes.radiusAccounting.status, 'unverified');
  assert.deepEqual(accounting, []);
  conflict = 'host';
  const partial = await (await status(withProbe)).json();
  assert.equal(partial.routers[0].planes.radiusAccounting.status, 'online');
  assert.deepEqual(accounting, Array(4).fill([west.nasname]));
  assert.equal(logReads, 0);
  assert.equal(sockets, 0);
});

test('disabled operators cannot read router configuration', async () => {
  grant = 'network.view';
  operator = { ...superAdmin, isActive:false };
  assert.equal((await status(request)).status, 403);
  assert.equal(routerReads, 0);
  assert.equal(sockets, 0);
});

test('a stale management endpoint or mode is rejected before starting a live read', async () => {
  const { listPppActive } = await import('../src/server/services/mikrotik/ppp-secret.service.ts');
  await assert.rejects(listPppActive(west.id, {host: east.ipAddress, authMode: 'radius'}), /changed before polling/);
  await assert.rejects(listPppActive(west.id, {host: west.ipAddress, authMode: 'local'}), /changed before polling/);
  assert.equal(sockets, 0);
});

test('a fresh Start supersedes an old Interim from another session', async () => {
  grant = 'network.view';
  newStart = new Date();
  const [r] = (await (await status(request)).json()).routers;
  assert.equal(r.planes.radiusAccounting.status,'online');
  assert.equal(r.planes.radiusAccounting.lastActivityAt,newStart.toISOString());
});

test('field rounds require the current scope and a unique registered NAS and never make a live probe', async () => {
  const { GET }=await import('../src/app/api/radius/field-check/route.ts');
  const read = query=>GET(new Request('http://localhost/?'+query));
  assert.equal((await read('routerId=west')).status,403);
  grant='network.view';
  assert.equal((await read('routerId=east')).status,403);
  assert.equal((await read('routerId=west&routerId=east')).status,400);
  assert.equal(routerReads,0);
  conflict='both';
  assert.equal((await read('routerId=west')).status,409);
  conflict=false;
  const opened=await read('routerId=west');
  assert.equal(opened.status,200);
  assert.match(opened.headers.get('Cache-Control'),/no-store/);
  const {start,samples}=await opened.json();
  assert.deepEqual(samples,[]);
  for (const bad of ['x','','1000000000000','9999999999999']) {
    assert.equal((await read('routerId=west&since='+bad)).status,400);
  }
  const query='routerId=west&since='+Date.parse(start);
  const result=await read(query);
  assert.equal(result.status,200);
  assert.equal((await result.json()).start,start);
  operator={...superAdmin,isActive:false};
  assert.equal((await read(query)).status,403);
  assert.equal(sockets,0);
  assert.equal(logReads,0);
});
