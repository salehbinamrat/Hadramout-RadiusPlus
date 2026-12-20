// Synthetic customer register. Resolve the actual operator and execute the route predicates in memory.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { registerHooks } from 'node:module';

const admin = { id: 'operator', isActive: true, role: 'SUPER_ADMIN' };
const staff = { ...admin, role: 'ADMIN', collectorRouterIds: ['west'], areaId: 'one' };
const area = { ...staff, collectorRouterIds: [] };
const router = { ...staff, areaId: null };
const west = { id: 'west', nasname: '192.0.2.1', ipAddress: '192.0.2.1', authMode: 'radius', isActive: true };
const east = { ...west, id: 'east', nasname: '192.0.2.2', ipAddress: '192.0.2.2' };
const user = { id: 'user', username: 'alice', areaId: 'one', routerId: 'west', router: west, password: 'sensitive' };
const other = { ...user, id: 'peer', username: 'peer', routerId: 'east', router: east };
const branch = { ...user, id: 'branch', username: 'branch', areaId: 'two' };
const base = { name: 'Test', areaId: 'one', phone: '+967700000001', idCardNumber: 'sensitive',
  idCardPhoto: 'sensitive', createdAt: new Date(1), updatedAt: new Date(2), isActive: true };
const rows = [
  { ...base, id: 'owned', name: 'Owned', pppoeUsers: [user] },
  { ...base, id: 'shared', name: 'Shared', pppoeUsers: [{ ...user, username: 'shared' }, other, branch] },
  { ...base, id: 'standalone', pppoeUsers: [] },
  { ...base, id: 'foreign', pppoeUsers: [other] },
  { ...base, id: 'wrong-area', areaId: 'two', pppoeUsers: [user] },
  { ...base, id: 'wrong-link', pppoeUsers: [branch] },
  { ...base, id: 'unknown-link', pppoeUsers: [user, { ...other, routerId: null, areaId: null }] },
];
let operator, access, writes, reads, failCreate, changed, sessions;
export const NextResponse = Response;
export const requirePermission = async key => (!access || key === access)
  ? { authorized: true, session: { user: admin } }
  : { authorized: false, response: new Response(null, { status: 403 }) };
export const RateLimitPresets = { strict: {} };
export const rateLimit = async () => null;
export const formatWIB = () => 'date';
export const generateExcelBuffer = async (data, columns) => Buffer.from(JSON.stringify({ data, columns }));
export default {};

function matches(row, where = {}) {
  return Object.entries(where).every(([key, value]) => {
    if (key === 'AND') return value.every(condition => matches(row, condition));
    if (key === 'OR') return value.some(condition => matches(row, condition));
    if (key === 'NOT') return !matches(row, value);
    if (key === 'pppoeUsers') {
      return (!value.some || row.pppoeUsers.some(u => matches(u, value.some))) &&
        (!value.none || !row.pppoeUsers.some(u => matches(u, value.none)));
    }
    if (value?.in) return value.in.includes(row[key]);
    if (value?.notIn) return row[key] !== null && !value.notIn.includes(row[key]);
    if (value?.not) return row[key] !== null && value.not !== row[key];
    if (value?.contains) return row[key]?.includes(value.contains);
    return row[key] === value;
  });
}

function project(row, select) {
  return Object.fromEntries(Object.entries(select).map(([key, value]) => {
    if (key === '_count') {
      const visible = row.pppoeUsers.filter(u => matches(u, value.select.pppoeUsers.where));
      return [key, { pppoeUsers: visible.length }];
    }
    if (key === 'pppoeUsers') {
      const visible = row.pppoeUsers.filter(u => matches(u, value.where));
      return [key, visible.map(u => project(u, value.select))];
    }
    return [key, row[key]];
  }));
}
function findMany({ where, select }) {
  reads++;
  return rows.filter(row => matches(row, where)).map(row => project(row, select));
}
function mutate({ where, select, data }) {
  const row = rows.find(r => r.id === where.id);
  const current = changed ? { ...row, pppoeUsers: [...row.pppoeUsers, other] } : row;
  if (!matches(current, where)) throw Object.assign(Error('sensitive'), { code: 'P2025' });
  writes.push({ id: current.id, data });
  return project({ ...current, ...data }, select);
}
export const prisma = {
  adminUser: { findUnique: async () => operator },
  company: { findFirst: async () => null },
  pppoeCustomer: {
    findMany,
    findFirst: args => findMany(args)[0] ?? null,
    findUnique: () => null,
    update: mutate, delete: mutate,
    create: ({ data, select }) => {
      if (failCreate) throw Error('sensitive');
      writes.push(data);
      return project(data, select);
    },
  },
  router: { findMany: () => [west, east] },
  radacct: { findMany: () => sessions },
};

const fakes = new Set(['next/server', 'exceljs', '@/lib/utils/export', '@/lib/timezone', '@/server/db/client',
  '@/server/middleware/api-auth', '@/server/middleware/rate-limit']);
const hooks = registerHooks({ resolve(name, context, next) {
  if (fakes.has(name)) return { shortCircuit: true, url: import.meta.url };
  if (name.startsWith('@/')) return { shortCircuit: true, url: new URL('../src/' + name.slice(2) + '.ts', import.meta.url).href };
  if (name === './tenant-scope') return { shortCircuit: true, url: new URL(name + '.ts', context.parentURL).href };
  return next(name, context);
} });
after(() => hooks.deregister());
let register, bulk, download;
before(async () => {
  register = await import('../src/app/api/pppoe/customers/route.ts');
  bulk = await import('../src/app/api/pppoe/customers/bulk/route.ts');
  download = await import('../src/app/api/pppoe/customers/export/route.ts');
});
beforeEach(() => {
  operator = staff;
  access = null;
  writes = [];
  reads = 0;
  failCreate = changed = false;
  sessions = [{ username: 'alice', nasipaddress: east.ipAddress }, { username: 'shared', nasipaddress: west.ipAddress }];
});
const create = { name: 'Customer', phone: '700000002', idCardNumber: 'sensitive' };
const req = (query = '', body = {}) => ({ url: 'http://localhost/?' + query, json: async () => body });
const csv = (areaId = '') => ({ formData: async () => ({
  get: () => new File(['name,phone,areaid\nCustomer,700000002,' + areaId], 'fixture.csv'),
}) });
async function read(response, status = 200) {
  const text = await response.text();
  assert.doesNotMatch(text, /sensitive|idCardNumber|idCardPhoto|password|nasname|ipAddress/);
  assert.equal(response.status, status, text);
  return JSON.parse(text);
}

test('disabled, missing and unassigned operators are denied despite stale global claims', async () => {
  for (operator of [null, { ...admin, isActive: false }, { ...area, areaId: null }]) {
    for (const response of [await register.GET(req()), await register.PUT(req('', { id: 'owned' })),
      await register.DELETE(req('id=owned')), await register.POST(req('', create)), await bulk.GET(req('type=template')),
      await bulk.POST(csv()), await download.GET(req())]) assert.equal(response.status, 403);
  }
  assert.equal(reads, 0);
  assert.deepEqual(writes, []);
});

test('customer list, detail and export intersect both assignments and expose only visible counts and NAS sessions', async () => {
  const response = await register.GET(req());
  assert.match(response.headers.get('Cache-Control'), /no-store/);
  const { customers } = await read(response);
  assert.deepEqual(customers.map(c => [c.id, c._count.pppoeUsers, c.onlineCount]),
    [['owned',1,0],['shared',1,1],['unknown-link',1,0]]);
  assert.deepEqual(customers[1].pppoeUsers, [{ username: 'shared' }]);
  const detail = await read(await register.GET(req('id=shared')));
  assert.deepEqual(detail.customer.pppoeUsers.map(u => u.username), ['shared']);
  await read(await register.GET(req('id=foreign')), 404);
  const exportResponse = await download.GET(req());
  assert.match(exportResponse.headers.get('Cache-Control'), /no-store/);
  const exported = await read(exportResponse);
  assert.deepEqual(exported.data.map(c => [c.name, c.pppoeCount]), [['Owned',1],['Shared',1],['Test',1]]);
});

test('standalone creation is denied when a linked router is required, branch-only creation is pinned to that branch', async () => {
  for (operator of [staff, router]) {
    await read(await register.POST(req('', create)), 403);
    await read(await bulk.POST(csv()), 403);
  }
  operator = area;
  await read(await register.POST(req('', { ...create, areaId: 'two' })), 403);
  await read(await bulk.POST(csv('two')), 403);
  await read(await register.POST(req('', create)), 201);
  assert.equal((await read(await bulk.POST(csv()))).results.success, 1);
  assert.deepEqual(writes.map(w => w.areaId), ['one', 'one']);
  failCreate = true;
  assert.equal((await read(await bulk.POST(csv()))).results.failed, 1);
});

test('shared, unassigned and newly linked records cannot be changed through a scoped update or delete', async () => {
  const update = id => register.PUT(req('', { id, name: 'Updated' }));
  for (const id of ['shared', 'unknown-link', 'standalone', 'foreign', 'wrong-area', 'wrong-link']) {
    await read(await update(id), 404);
    await read(await register.DELETE(req('id=' + id)), 404);
  }
  await read(await register.PUT(req('', { id: 'owned', areaId: null })), 403);
  changed = true;
  await read(await update('owned'), 404);
  operator = area;
  await read(await register.DELETE(req('id=standalone')), 404);
  assert.deepEqual(writes, []);
  changed = false;
  await read(await update('owned'));
  assert.deepEqual(writes[0].data, { name: 'Updated' });
  await read(await register.DELETE(req('id=standalone')));
  assert.equal(writes[1].id, 'standalone');
});

test('active global operators retain all records and reassignment, but receive no identity documents', async () => {
  operator = admin;
  assert.equal((await read(await register.GET(req()))).customers.length, rows.length);
  const shared = await read(await register.GET(req('id=shared')));
  assert.equal(shared.customer.pppoeUsers.length, 3);
  await read(await register.PUT(req('', { id: 'shared', areaId: 'two' })));
  assert.equal(writes[0].data.areaId, 'two');
  await read(await register.POST(req('', create)), 201);
  assert.equal((await read(await download.GET(req()))).data.length, rows.length);
  await read(await register.DELETE(req('id=shared')), 400);
  access = 'customers.view';
  assert.equal((await register.POST(req('', create))).status, 403);
});
