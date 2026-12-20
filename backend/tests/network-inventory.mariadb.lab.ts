// Disposable MariaDB only. pnpm exec vitest run --config tests/network-inventory.lab.config.ts
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { prisma as db } from '@/server/db/client';
import { buildOperatorScope } from '@/server/auth/tenant-scope';
import { GET, PATCH, POST, PUT } from '@/app/api/network/inventory/route';
import { DELETE as removeArea, GET as listAreas, POST as addArea, PUT as editArea } from '@/app/api/pppoe/areas/route';

vi.mock('server-only', () => ({}));
vi.mock('@/server/cache/redis', () => ({ invalidateKey: vi.fn(), CACHE_KEYS: { areas: 'areas' }, CACHE_TTL: { static: 60 },
  cacheAside: vi.fn((_key, _ttl, load) => load()) }));
vi.mock('@/server/services/activity-log.service', () => ({ logActivity: vi.fn() }));
vi.mock('@/server/middleware/api-auth', () => ({
  requirePermission: (key: string) => view && ['routers.view', 'customers.view', 'customers.edit', 'customers.delete'].includes(key)
    ? { authorized: true, userId: actor, session: { user: { id: actor, role: scope.role } } }
    : { authorized: false, response: new Response(null, { status: 403 }) },
  checkPermission: (_id: string, key: string) => (key === 'routers.manage' ? manage : link)
    ? { authorized: true } : { authorized: false, response: new Response(null, { status: 403 }) },
}));
vi.mock('@/server/auth/resolve-operator-scope', () => ({ resolveSessionOperatorScope: () => scope }));

const uuid = () => crypto.randomUUID();
const actor = uuid(), area = uuid(), otherArea = uuid(), router = uuid(), otherRouter = uuid(), user = uuid();
const global = buildOperatorScope({ id: actor, role: 'SUPER_ADMIN' });
const scoped = buildOperatorScope({ id: actor, role: 'ADMIN', areaId: area, collectorRouterIds: [router] });
let scope = global;
let ready = false, view = true, manage = true, link = true;
const url = 'http://localhost/api/network/inventory';
const get = (query = '') => GET(new Request(url + '?' + query));
const send = (method: 'POST'|'PUT'|'PATCH', body: object) =>
  ({ POST, PUT, PATCH })[method](new Request(url, { method, body: JSON.stringify(body) }));
const loc = { areaId: area, routerId: router, port: 'ether1', linkType: 'إيثرنت' };
const tag = (label: string) => (actor + '-' + label).toUpperCase();
const ap = (label: string) => ({ ...loc, name: 'جهاز', kind: 'AP', assetTag: tag(label) });
async function create(body: object) {
  const res = await send('POST', body);
  expect(res.status).toBe(201);
  return (await res.json()).device as { id: string; assetTag: string; version: number };
}

beforeAll(async () => {
  const local = new URL(process.env.DATABASE_URL || 'file:/');
  if (process.env.V24_DISPOSABLE_DB !== 'yes' || process.env.TEST_DATABASE_URL !== process.env.DATABASE_URL ||
      local.protocol !== 'mysql:' || local.hostname !== '127.0.0.1' || local.search ||
      !['/phase5c_c04', '/radiusplus_network_inventory_lab'].includes(local.pathname)) {
    throw Error('A disposable local database is required');
  }
  ready = true;
  await db.router.createMany({ data: [router, otherRouter].map(id => ({
    id, name: 'اسم متطابق', shortname: id, nasname: '192.0.2.1', ipAddress: '192.0.2.1', secret: 'fixture-' + id,
  })) });
  await db.pppoeArea.createMany({ data: [area, otherArea].map(id => ({ id, name: id })) });
  await db.pppoeUser.create({ data: {
    id: user, name: 'مشترك', username: user, phone: '', password: 'fixture', areaId: area, routerId: router,
  } });
});

afterAll(async () => {
  if (ready) {
    const routerId = { in: [router, otherRouter] };
    await db.networkDevice.deleteMany({ where: { routerId, kind: 'CLIENT' } });
    await db.networkDevice.deleteMany({ where: { routerId } });
    await db.pppoeUser.deleteMany({ where: { id: user } });
    await db.router.deleteMany({ where: { id: routerId } });
    await db.pppoeArea.deleteMany({ where: { id: { in: [area, otherArea] } } });
  }
  await db.$disconnect();
});

test('same port, unique assets, exact account match, roaming with one identity and no transferred telemetry', async () => {
  const a = await create(ap('AP1')), b = await create(ap('AP2'));
  const client = { ...ap('C1'), kind: 'CLIENT', apTag: a.assetTag, customerUsername: user };
  const device = await create(client);
  await create({ ...client, assetTag: tag('C2') });
  expect((await send('POST', { ...client, assetTag: device.assetTag.toLowerCase() })).status).toBe(409);
  expect((await send('POST', { ...client, assetTag: tag('C3'), port: 'ether2' })).status).toBe(400);
  expect((await send('POST', { ...client, assetTag: tag('C3'), routerId: otherRouter, apTag: null })).status).toBe(400);
  expect((await send('PUT', { ...ap('AP1'), ...a, port: 'ether2' })).status).toBe(409);
  const initial = await (await get('kind=CLIENT&limit=1')).json();
  expect(initial).toMatchObject({ total: 2, linkedAccounts: 1, totalPages: 2, devices: [{ id: device.id, apTag: a.assetTag }] });
  const read = { id: device.id, version: 1, observedAt: '2025-01-01T00:00:00Z', status: 'ONLINE', signalDbm: -52 };
  expect((await send('PATCH', read)).status).toBe(200);
  const move = { ...client, ...device, version: 2, apTag: b.assetTag };
  expect((await send('PUT', { ...move, assetTag: tag('REPLACEMENT') })).status).toBe(400);
  const raced = await Promise.all([send('PUT', move), send('PUT', move)]);
  expect(raced.map(r => r.status).sort()).toEqual([200, 409]);
  expect((await send('PATCH', { ...read, version: 2 })).status).toBe(409);
  const moved = await (await get('q=' + device.assetTag)).json();
  expect(moved).toMatchObject({ total: 1, devices: [{ id: device.id, apTag: b.assetTag, lastSeenAt: null, reading: null, version: 3 }] });
});

test('passive, disconnected, zero and missing values are distinct. Time and source are checked', async () => {
  const passive = await create({ ...ap('ANT'), kind: 'ANTENNA' });
  const unit = await create(ap('TELEMETRY'));
  const sample = { id: unit.id, version: 1, status: 'ONLINE', observedAt: '2025-03-04T12:00:00.000Z', connectedClients: 0 };
  expect((await send('PATCH', { ...sample, id: passive.id })).status).toBe(400);
  for (const bad of [{ signalDbm: -300 }, { source: 'AUTO' }, { observedAt: '2199-01-01T00:00:00Z' }, { connectedClients: -1 }]) {
    expect((await send('PATCH', { ...sample, ...bad })).status).toBe(400);
  }
  expect((await send('PATCH', sample)).status).toBe(200);
  const find = async () => (await (await get('q=' + unit.assetTag)).json()).devices[0];
  expect(await find()).toMatchObject({ reading: { source: 'MANUAL', connectedClients: 0, signalDbm: null, frequencyMHz: null } });
  expect((await send('PATCH', { ...sample, version: 2 })).status).toBe(409);
  const offline = { id: unit.id, version: 2, status: 'OFFLINE', observedAt: '2025-03-04T13:00:00Z' };
  expect((await send('PATCH', offline)).status).toBe(200);
  expect(await find()).toMatchObject({ lastSeenAt: sample.observedAt, reading: { status: 'OFFLINE', connectedClients: null } });
});

test('area list and both count fields match the live scope even after a global read', async () => {
  const extra = uuid(), staff = uuid(), emptyArea = uuid();
  const readAreas = async () => {
    const res = await listAreas();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    return res.json();
  };
  try {
    await db.pppoeUser.create({ data: {
      id: extra, name: 'مشترك', username: extra, phone: '', password: 'fixture', areaId: area, routerId: otherRouter,
    } });
    await db.pppoeArea.create({ data: { id: emptyArea, name: emptyArea } });
    await db.adminUser.create({ data: {
      id: staff, username: staff, name: 'موظف', role: 'VIEWER', password: 'fixture',
      areaId: emptyArea, collectorRouterIds: [router],
    } });
    const removal = () => removeArea(new NextRequest(url + '?id=' + emptyArea, { method: 'DELETE' }));
    const all = await readAreas();
    expect(all.areas).toContainEqual(expect.objectContaining({ id: area, userCount: 2 }));
    expect((await removal()).status).toBe(409);
    expect((await db.adminUser.findUniqueOrThrow({where:{id:staff}})).areaId).toBe(emptyArea);
    scope = scoped;
    const visible = { count: 1, areas: [{ id: area, userCount: 1, _count: { users: 1 } }] };
    expect(await readAreas()).toMatchObject(visible);
    for (const mutation of [addArea, editArea]) {
      expect((await mutation(new NextRequest(url, { method: 'POST', body: '{}' }))).status).toBe(403);
    }
    expect((await removal()).status).toBe(403);
    scope = buildOperatorScope({ id: actor, role: 'ADMIN', collectorRouterIds: [router] });
    expect(await readAreas()).toMatchObject(visible);
    scope = buildOperatorScope({ id: actor, role: 'ADMIN', areaId: emptyArea });
    expect(await readAreas()).toMatchObject({ count: 1, areas: [{ id: emptyArea, userCount: 0, _count: { users: 0 } }] });
    scope = buildOperatorScope({ id: actor, role: 'ADMIN' });
    expect((await listAreas()).status).toBe(403);
    scope = global;
    await db.adminUser.delete({ where: { id: staff } });
    expect((await removal()).status).toBe(200);
  } finally {
    scope = global;
    await db.adminUser.deleteMany({ where: { id: staff } });
    await db.pppoeUser.deleteMany({ where: { id: extra } });
    await db.pppoeArea.deleteMany({ where: { id: emptyArea } });
  }
});

test('router and area scopes intersect. No cross-scope reads, moves, hidden customer names or secrets', async () => {
  const outside = await create({ ...ap('OUT'), areaId: otherArea });
  await create({ ...ap('ROUTER'), routerId: otherRouter });
  const inside = await create(ap('IN'));
  expect((await removeArea(new NextRequest(url + '?id=' + otherArea, { method: 'DELETE' }))).status).toBe(409);
  scope = scoped;
  const response = await (await get()).json();
  expect(response.routers).toEqual([{ id: router, name: 'اسم متطابق' }]);
  expect(response.areas).toEqual([{ id: area, name: area }]);
  expect(JSON.stringify(response)).not.toMatch(new RegExp(otherRouter + '|' + otherArea + '|fixture-|password|secret'));
  expect((await get('routerId=' + otherRouter)).status).toBe(403);
  expect((await get('areaId=' + otherArea)).status).toBe(403);
  expect((await send('PUT', { ...ap('OUT'), ...outside })).status).toBe(403);
  expect((await send('PUT', { ...ap('IN'), ...inside, areaId: otherArea })).status).toBe(403);
  expect((await send('POST', { ...ap('DENIED'), routerId: otherRouter })).status).toBe(403);
  expect((await get('limit=101')).status).toBe(400);
  link = false;
  const noCustomer = await (await get('kind=CLIENT')).json();
  expect(noCustomer).toMatchObject({ canLink: false, linkedAccounts: null });
  expect(JSON.stringify(noCustomer)).not.toContain(user);
  expect((await send('POST', { ...ap('C4'), kind: 'CLIENT', customerUsername: user })).status).toBe(403);
  manage = false;
  expect((await send('POST', ap('DENIED'))).status).toBe(403);
  scope = buildOperatorScope({ id: actor, role: 'ADMIN', areaId: area });
  expect((await get()).status).toBe(403);
  view = false;
  scope = global;
  expect((await get()).status).toBe(403);
});
