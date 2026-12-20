// Exercise the activity GET handler with the real account scope and synthetic NAS ownership.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { buildOperatorScope } from '../src/server/auth/tenant-scope.ts';

export const NextRequest = Request;
export const NextResponse = Response;
export const requirePermission = async key => ({ authorized: key === 'customers.view', session: {} });
export const checkPermission = async () => ({ authorized: false });
export const resolveSessionOperatorScope = async () => buildOperatorScope({ id: 'staff', areaId: 'west' });

const assigned = { id: 'west', nasname: '192.0.2.1', ipAddress: '192.0.2.11', shortname: '192.0.2.2', authMode: 'radius', isActive: true };
const other = { id: 'east', nasname: '192.0.2.2', ipAddress: '192.0.2.12', authMode: 'radius', isActive: true };
let router, historyReads;
export const prisma = {
  pppoeUser: { findFirst: async () => ({ username: 'moved', routerId: router?.id ?? null, router }) },
  router: { findMany: async ({ where }) => [router, other].filter(r => r && where.OR.some(
    c => c.nasname === r.nasname || c.ipAddress === r.ipAddress)) },
  radacct: { findMany: async ({ where, take }) => {
    historyReads++;
    assert.equal(where.username, 'moved');
    return ['192.0.2.2','192.0.2.11','192.0.2.1'].filter(ip => !where.nasipaddress || where.nasipaddress.in.includes(ip))
      .slice(0, take).map((nasipaddress, i) => ({ nasipaddress, radacctid: BigInt(i + 1) }));
  } },
};
const adapters = new Set(['next/server', '@/server/db/client', '@/server/middleware/api-auth', '@/server/auth/resolve-operator-scope']);

test('subscriber history uses unique NAS aliases only, never a short name or a fallback across routers', async t => {
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (adapters.has(name)) return { shortCircuit: true, url: import.meta.url };
      if (name.startsWith('@/server/')) return { shortCircuit: true, url: new URL('../src/' + name.slice(2) + '.ts', import.meta.url).href };
      return next(name, context);
    },
  });
  t.after(() => hooks.deregister());
  const { GET } = await import('../src/app/api/pppoe/users/[id]/activity/route.ts');
  const read = async target => {
    router = target;
    const response = await GET({ nextUrl: new URL('http://localhost/?type=sessions&limit=2') }, {params: Promise.resolve({id: 'customer'})});
    assert.equal(response.status, 200);
    return (await response.json()).data.map(s => s.nasIp);
  };
  historyReads = 0;
  assert.deepEqual(await read(assigned), ['192.0.2.11','192.0.2.1']);
  assert.deepEqual(await read({ ...assigned, ipAddress: other.nasname }), ['192.0.2.1']);
  assert.deepEqual(await read(null), []);
  assert.deepEqual(await read({ ...assigned, authMode: 'local' }), []);
  assert.deepEqual(await read({ ...assigned, isActive: false }), []);
  assert.equal(historyReads, 2);
});
