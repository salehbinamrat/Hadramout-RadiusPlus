// Exercise the four management handlers. Substitute storage and framework adapters only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

export const NextRequest = Request;
export const NextResponse = Response;
export const requirePermission = async () => ({ authorized: true, userId: 'supervisor', session: {} });
export const isSuperAdmin = async () => true;
export const areasByTechnician = async () => new Map();
export const logActivity = async () => {};
export default { hash: async () => 'fixture' };

const writes = [];
function model(technician = false) {
  const save = async ({ data }) => {
    if (!technician && data.email === 'used@example.org') {
      throw Object.assign(new Error('duplicate'), { code: 'P2002', meta: { target: 'admin_users_email_key' } });
    }
    writes.push(data);
    return { id: 'account', email: 'previous@example.org', ...data };
  };
  return {
    findFirst: async () => null,
    findUnique: async ({ where }) => where.id ? { id: where.id, username: 'worker', role: 'VIEWER' } : null,
    create: save,
    update: save,
  };
}
export const prisma = { adminUser: model(), technician: model(true) };
const adapters = new Set([
  'next/server', 'server-only', 'bcryptjs', '@/server/middleware/api-auth', '@/server/db/client',
  '@/server/auth/permissions', '@/server/services/technician-area.service', '@/server/services/activity-log.service',
]);

const submit = (handler, body) => handler({ json: async () => body }, { params: Promise.resolve({ id: 'account' }) });
const employee = { username: 'worker', password: 'fixture', name: 'موظف' };
const technician = { ...employee, phoneNumber: '711111111' };

test('optional contact email in administration and roles', async t => {
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (adapters.has(name)) return { shortCircuit: true, url: import.meta.url };
      if (name.startsWith('@/')) {
        return { shortCircuit: true, url: new URL('../src/' + name.slice(2) + '.ts', import.meta.url).href };
      }
      return next(name, context);
    },
  });
  t.after(() => hooks.deregister());
  const { POST: add } = await import('../src/app/api/admin/users/route.ts');
  const { PUT: edit } = await import('../src/app/api/admin/users/[id]/route.ts');
  const { POST: addTech } = await import('../src/app/api/admin/technicians/route.ts');
  const { PATCH: editTech } = await import('../src/app/api/admin/technicians/[id]/route.ts');

  await t.test('each office role and an assigned collector can be created without an address', async () => {
    for (const role of ['CUSTOMER_SERVICE', 'MARKETING', 'FINANCE', 'VIEWER', 'SUPER_ADMIN', 'COLLECTOR']) {
      const res = await submit(add, { ...employee, role, areaId: role === 'COLLECTOR' ? 'east' : null });
      assert.equal(res.status, 200, role);
      assert.equal(writes.at(-1).email, null);
      assert.equal(writes.at(-1).role, role);
    }
    assert.equal((await submit(add, { ...employee, role: 'COLLECTOR' })).status, 400);
    assert.equal((await submit(add, { username: 'worker' })).status, 400);
    assert.equal((await submit(addTech, employee)).status, 400);
  });

  for (const [label, create, update, fields] of [['admin', add, edit, employee], ['technician', addTech, editTech, technician]]) {
    await t.test(label + ' accepts missing, blank or null and trims supplied addresses', async () => {
      for (const email of [undefined, '', '  ', null, '  team+1@example.org  ']) {
        const res = await submit(create, email === undefined ? fields : { ...fields, email });
        assert.equal(res.status, 200);
        assert.equal(writes.at(-1).email, email?.trim() || null);
      }
    });
    await t.test(label + ' preserves the address on a status edit and supports explicit clearing', async () => {
      assert.equal((await submit(update, { isActive: false })).status, 200);
      assert.equal(Object.hasOwn(writes.at(-1), 'email'), false);
      for (const email of [null, '', '   ', '  team@example.org ']) {
        assert.equal((await submit(update, { email })).status, 200);
        assert.equal(writes.at(-1).email, email?.trim() || null);
      }
    });
    await t.test(label + ' rejects invalid values before writing', async () => {
      const count = writes.length;
      for (const email of ['wrong', false, [], 'a'.repeat(190) + '@example.org']) {
        assert.equal((await submit(create, { ...fields, email })).status, 400);
        assert.equal((await submit(update, { email })).status, 400);
      }
      assert.equal(writes.length, count);
    });
  }
  await t.test('duplicate nonempty admin email is a conflict on both writes', async () => {
    for (const handler of [add, edit]) {
      assert.equal((await submit(handler, { ...employee, email: 'used@example.org' })).status, 409);
    }
  });
});
