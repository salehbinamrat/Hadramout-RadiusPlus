// Exercise the activity GET handler with the real account scope and synthetic NAS ownership.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { buildOperatorScope } from '../src/server/auth/tenant-scope.ts';

export const NextRequest = Request;
export const NextResponse = Response;
export const requirePermission = async key => ({ authorized: key === 'customers.view', session: {} });
export const checkPermission = async () => ({ authorized: false });
const scoped = { id: 'staff', areaId: 'west' };
let operator = scoped;
export const resolveSessionOperatorScope = async () => buildOperatorScope(operator);

const assigned = { id: 'west', nasname: '192.0.2.1', ipAddress: '192.0.2.11', shortname: '192.0.2.2', authMode: 'radius', isActive: true };
const other = { id: 'east', nasname: '192.0.2.2', ipAddress: '192.0.2.12', authMode: 'radius', isActive: true };
let router, historyReads;
const authReads = [];
const matches = (filter, value) => filter === value || filter?.in?.includes(value);
export const prisma = {
  pppoeUser: { findFirst: async ({ where }) => where.id === 'customer'
    ? { username: 'moved', routerId: router?.id ?? null, router } : null },
  radpostauth: { findMany: async query => {
    authReads.push(query);
    return [{ id: 7, username: 'moved', reply: 'Access-Reject', authdate: '2026-12-17T03:00:00Z' }];
  } },
  router: { findMany: async ({ where }) => [router, other].filter(r => r && where.OR.some(
    c => matches(c.nasname, r.nasname) || matches(c.ipAddress, r.ipAddress))) },
  radacct: { findMany: async ({ where, take }) => {
    historyReads++;
    assert.equal(where.username, 'moved');
    return ['192.0.2.2','192.0.2.11','192.0.2.1'].filter(ip => !where.nasipaddress || where.nasipaddress.in.includes(ip))
      .slice(0, take).map((nasipaddress, i) => ({ nasipaddress, radacctid: BigInt(i + 1) }));
  } },
};
const adapters = new Set(['next/server', '@/server/db/client', '@/server/middleware/api-auth', '@/server/auth/resolve-operator-scope']);

async function loadHandler(t) {
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (adapters.has(name)) return { shortCircuit: true, url: import.meta.url };
      if (name.startsWith('@/server/')) return { shortCircuit: true, url: new URL('../src/' + name.slice(2) + '.ts', import.meta.url).href };
      return next(name, context);
    },
  });
  t.after(() => hooks.deregister());
  const { GET } = await import('../src/app/api/pppoe/users/[id]/activity/route.ts');
  return GET;
}

test('subscriber history uses unique NAS aliases only, never a short name or a fallback across routers', async t => {
  const GET = await loadHandler(t);
  const read = async target => {
    router = target;
    const response = await GET({ nextUrl: new URL('http://localhost/?type=sessions&limit=2') }, {params: Promise.resolve({id: 'customer'})});
    assert.equal(response.status, 200);
    return (await response.json()).data.map(s => s.nasIp);
  };
  historyReads = 0;
  assert.deepEqual(await read(assigned), ['192.0.2.11','192.0.2.1']);
  assert.deepEqual(await read({ ...assigned, ipAddress: other.nasname }), ['192.0.2.1']);
  assert.deepEqual(await read({ ...assigned, nasname: other.ipAddress, ipAddress: other.nasname }), []);
  assert.deepEqual(await read({ ...assigned, nasname: assigned.ipAddress }), ['192.0.2.11']);
  assert.deepEqual(await read(null), []);
  assert.deepEqual(await read({ ...assigned, authMode: 'local' }), []);
  assert.deepEqual(await read({ ...assigned, isActive: false }), []);
  assert.equal(historyReads, 3);
});

test('authentication history without a NAS stays unavailable to branch and router scopes, even after a demotion', async t => {
  const GET = await loadHandler(t);
  t.after(() => { operator = scoped; });
  const read = async (account, id = 'customer') => {
    operator = account;
    return GET({ nextUrl: new URL('http://localhost/?type=auth&limit=999&routerId=west') },
      { params: Promise.resolve({ id }) });
  };
  const admin = { id: 'staff', role: 'SUPER_ADMIN' };
  const global = await read(admin);
  assert.equal(global.status, 200);
  assert.deepEqual(await global.json(), { success: true, data: [
    { id: 7, username: 'moved', reply: 'Access-Reject', authdate: '2026-12-17T03:00:00Z', success: false },
  ] });
  assert.deepEqual(authReads, [{
    where: { username: 'moved' }, orderBy: { authdate: 'desc' }, take: 500,
    select: { id: true, username: true, reply: true, authdate: true },
  }]);
  for (const account of [scoped, { id: 'staff', collectorRouterIds: ['west'] }]) {
    const response = await read(account);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { success: true, data: [], unavailableReason: 'AUTH_NAS_UNVERIFIABLE' });
    assert.match(response.headers.get('cache-control'), /no-store/);
  }
  assert.match(global.headers.get('cache-control'), /no-store/);
  assert.equal((await read(scoped, 'unknown')).status, 404);
  assert.equal((await read({ ...admin, isActive: false })).status, 403);
  assert.equal(authReads.length, 1);
});
