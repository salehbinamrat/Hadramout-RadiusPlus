// Node 24. Run the real GET handler and scope logic with local fixture adapters.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { buildOperatorScope } from '../src/server/auth/tenant-scope.ts';

let account, permissions, calls;
export const checkAuth = async () => ({authorized: true, userId: 'viewer', session: {}});
export const isSuperAdmin = async () => account.isGlobal;
export const resolveSessionOperatorScope = async () => account;
export const getUserPermissions = async () => permissions;
export const NextResponse = Response;
export const prisma = {
  pppoeUser: { findMany: async args => { calls.customers = args; return []; } },
  invoice: { findMany: async args => { calls.invoices = args; return []; } },
};
const adapters = new Set([
  'next/server', '@/server/db/client', '@/server/middleware/api-auth',
  '@/server/auth/permissions', '@/server/auth/resolve-operator-scope',
]);
const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === '@/server/auth/tenant-scope') {
      return { shortCircuit: true, url: new URL('../src/server/auth/tenant-scope.ts', import.meta.url).href };
    }
    if (adapters.has(name)) return { shortCircuit: true, url: import.meta.url };
    return next(name, context);
  },
});
// Import outside of module initialization to avoid a dependency cycle.
async function search(scope, roles, suffix = '') {
  const { GET } = await import('../src/app/api/admin/search/route.ts');
  calls = {};
  permissions = roles;
  account = buildOperatorScope({ id: 'viewer', ...scope });
  const response = await GET(new Request('https://search.test/api/admin/search?q=INV' + suffix));
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).tickets, []);
  return calls;
}

test('M24 global search respects invoice permission, area and router', async t => {
  t.after(() => hooks.deregister());
  const both = ['customers.view', 'invoices.view'];
  const branch = { areaId: 'A', collectorRouterIds: ['east', 'west'] };
  await t.test('same area and selected router in both queries', async () => {
    const { customers, invoices } = await search(branch, both, '&routerId=east');
    assert.deepEqual(invoices.where.user, { areaId: 'A', routerId: 'east' });
    assert.equal(customers.where.areaId, 'A');
    assert.equal(customers.where.routerId, 'east');
    assert.ok(invoices.select.status && invoices.select.invoiceNumber);
    assert.equal(invoices.take, 5);
  });
  await t.test('area-only assignment remains available', async () => {
    const { customers, invoices } = await search({ areaId: 'A' }, ['invoices.view']);
    assert.equal(customers, undefined);
    assert.deepEqual(invoices.where.user, { areaId: 'A' });
  });
  await t.test('permissions and network selection trim the offered results', async () => {
    assert.deepEqual(await search(branch, both, '&routerId=north'), {});
    assert.deepEqual(await search(branch, []), {});
    assert.deepEqual(await search({}, both), {});
    assert.equal((await search(branch, ['customers.view'])).invoices, undefined);
  });
  await t.test('global account can also select a single network', async () => {
    const admin = { role: 'SUPER_ADMIN' };
    assert.deepEqual((await search(admin, [], '&routerId=east')).invoices.where.user, { routerId: 'east' });
    assert.equal((await search(admin, [])).invoices.where.user, undefined);
  });
});
