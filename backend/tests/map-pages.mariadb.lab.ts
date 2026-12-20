/** Local disposable migrated MariaDB only, with MAP_DISPOSABLE_DB=yes.
 * pnpm exec vitest run --config tests/map-pages.lab.config.ts
 */
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { prisma as db } from '@/server/db/client';
import { GET as nodes } from '@/app/api/network/nodes/route';
import { GET as customers } from '@/app/api/customers/with-location/route';
import { GET as lines } from '@/app/api/network/connections/route';

let adminId = '';
let allowed = true;
vi.mock('server-only', () => ({}));
vi.mock('@/server/middleware/api-auth', () => ({
  requirePermission: (permission: string) => allowed && ['network.view', 'customers.view'].includes(permission)
    ? { authorized: true, session: { user: { id: adminId } } }
    : { authorized: false, response: Response.json({}, { status: 403 }) },
}));

const prefix = 'lab-' + crypto.randomUUID().slice(0, 8) + '-';
const id = (n: number) => prefix + String(n).padStart(5, '0');
const position = (n: number) => ({ latitude: 0, longitude: -1 - n / 10000 });
const registered = new Date('2040-01-01T00:00:00Z');
const filter = { where: { id: { startsWith: prefix } } };
let started = false;

beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL || 'file:/');
  if (process.env.MAP_DISPOSABLE_DB !== 'yes' || !['localhost', '127.0.0.1'].includes(url.hostname) ||
      !['/radiusplus_map_lab', '/phase5c2_c08'].includes(url.pathname) || url.search) {
    throw Error('A disposable local map database is required.');
  }
  if (await db.router.count() || await db.pppoeUser.count()) throw Error('Expected an empty local lab.');
  started = true;
  adminId = id(0);
  await db.adminUser.create({ data: { id: adminId, name: prefix, username: prefix, password: 'fixture', role: 'SUPER_ADMIN' } });
  await db.pppoeArea.createMany({ data: [0, 1].map(n => ({ id: id(n), name: id(n) })) });
  await db.pppoeProfile.createMany({ data: [0, 1].map(n => ({
    id: id(n), name: 'باقة ' + n, price: 1, groupName: prefix, downloadSpeed: 5, uploadSpeed: 1,
  })) });
  const invalid = [{ latitude: 0, longitude: 0 }, { latitude: 91, longitude: 1 }, { latitude: 1, longitude: null }];
  await db.router.createMany({ data: Array.from({ length: 1999 + invalid.length }, (_, n) => ({
    id: id(n), name: prefix, nasname: id(n), shortname: prefix, ipAddress: '192.0.2.1', secret: 'fixture',
    ...(n < 1999 ? position(n) : invalid[n - 1999]),
  })) });
  await db.networkOLT.create({ data: { id: id(0), name: 'upstream', ipAddress: '192.0.2.2', ...position(1) } });
  await db.networkOLTRouter.create({ data: { id: id(0), routerId: id(0), oltId: id(0) } });
  await db.networkODC.create({ data: { id: id(0), name: 'child', oltId: id(0), ponPort: 1, ...position(2) } });
  await db.pppoeUser.createMany({ data: Array.from({ length: 2001 + invalid.length }, (_, n) => ({
    id: id(n), name: prefix, username: id(n), password: 'fixture', phone: '', createdAt: registered,
    routerId: id(n % 1999), areaId: id(n % 2), profileId: id(n % 2),
    ...(n < 2001 ? position(n) : invalid[n - 2001]),
  })) });
});
afterAll(async () => {
  if (started) {
    await db.pppoeUser.deleteMany(filter);
    await db.networkODP.deleteMany(filter);
    await db.networkOLT.deleteMany(filter);
    await db.router.deleteMany(filter);
    await db.adminUser.deleteMany(filter);
    await db.pppoeArea.deleteMany(filter);
    await db.pppoeProfile.deleteMany(filter);
  }
  await db.$disconnect();
});

async function read(handler: typeof nodes, query = '', status = 200) {
  const response = await handler(new NextRequest('http://localhost/api/map?' + query));
  expect(response.status).toBe(status);
  return response.json();
}

test('4,002 unique typed identities and all package names, including the last point of each source', async () => {
  const all = new Set<string>();
  let token = '';
  for (const handler of [nodes, customers]) {
    for (const page of [1, 2]) {
      const result = await read(handler, 'page=' + page + '&limit=2000');
      expect(result.pagination).toEqual({ page, total: 2001, totalPages: 2, limit: 2000, hasMore: page === 1 });
      expect(result.data).toHaveLength(page === 1 ? 2000 : 1);
      token ||= result.scopeToken;
      expect(result.scopeToken).toBe(token);
      for (const point of result.data) {
        all.add(point.type + ':' + point.id);
        if (handler === customers) {
          expect(point.package_name).toBe('باقة ' + (Number(point.id.slice(-5)) % 2));
          expect(point.pppoe_profiles).toBe(point.package_name);
        }
      }
    }
  }
  const expected = ['OLT:' + id(0), 'ODC:' + id(0),
    ...Array.from({ length: 1999 }, (_, i) => 'ROUTER:' + id(i)),
    ...Array.from({ length: 2001 }, (_, i) => 'CUSTOMER:' + id(i))];
  expect(all.size).toBe(4002);
  expect(expected.every(k => all.has(k))).toBe(true);
  const cables = await read(lines);
  expect(cables.scopeToken).toBe(token);
  expect(cables.connections).toMatchObject([{ from: { type: 'OLT', name: 'upstream' }, to: { type: 'ODC', name: 'child' } }]);
  expect((await read(nodes, 'limit=1&page=2')).data[0].type).toBe('OLT');
  expect((await read(nodes, 'search=child')).pagination.total).toBe(1);
});

test('live router and branch intersection, cross-site ODP, revoked scope and permissions', async () => {
  const prior = await read(nodes, 'limit=1');
  await db.networkODP.create({ data: { id: id(0), name: 'unassigned', ...position(4) } });
  await db.odpCustomerAssignment.create({ data: { id: id(0), customerId: id(0), odpId: id(0), portNumber: 1 } });
  await db.adminUser.update({ where: { id: adminId }, data: { role: 'VIEWER', collectorRouterIds: [id(0)], areaId: id(0) } });
  const infra = await read(nodes);
  const clients = await read(customers);
  expect(infra.scopeToken).not.toBe(prior.scopeToken);
  expect(infra.scopeToken).toBe(clients.scopeToken);
  expect(infra.capabilities.connections).toBe(false);
  expect(infra.data.map((p: { type: string }) => p.type)).toEqual(['ODC', 'OLT', 'ROUTER']);
  expect(clients.data).toMatchObject([{ id: id(0), odpId: null, odpName: null, odpCoordinates: null }]);
  expect((await read(customers, 'routerId=' + id(0))).scopeToken).not.toBe(infra.scopeToken);
  await read(lines, '', 403);
  for (const api of [customers, nodes]) await read(api, 'routerId=' + id(1), 403);
  allowed = false;
  for (const api of [customers, nodes, lines]) await read(api, '', 403);
  allowed = true;
  await db.adminUser.update({ where: { id: adminId }, data: { isActive: false } });
  for (const api of [customers, nodes, lines]) await read(api, '', 403);
});
