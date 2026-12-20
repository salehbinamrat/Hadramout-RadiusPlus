// Disposable MariaDB only. Every management socket and diagnostic transport is replaced.
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { prisma as db } from '@/server/db/client';
import { buildOperatorScope } from '@/server/auth/tenant-scope';
import { GET, PATCH, POST, PUT } from '@/app/api/network/starlink/route';

vi.mock('server-only', () => ({}));
vi.mock('@/server/middleware/api-auth', () => ({
  requirePermission: (key: string) => permitted(key)
    ? { authorized: true, userId: actor, session: { user: { id: actor } } }
    : { authorized: false, response: new Response(null, { status: 403 }) },
  checkPermission: (_user: string, key: string) => permitted(key)
    ? { authorized: true } : { authorized: false, response: new Response(null, { status: 403 }) },
}));
vi.mock('@/server/auth/resolve-operator-scope', () => ({ resolveSessionOperatorScope: () => scope }));
vi.mock('node:net', async importOriginal => ({
  ...await importOriginal<typeof import('node:net')>(),
  connect: ({ host, port }: { host: string; port: number }) => {
    contacts++;
    if (!routes.some(r => r.endpoint === host) || port !== 9200) throw Error('Unexpected simulated target');
    return {
      destroy() {}, setTimeout() {},
      once(event: string, fn: () => void) {
        if (event === (host === routes[1].endpoint ? 'timeout' : 'connect')) queueMicrotask(fn);
      },
    };
  },
}));
vi.mock('@/lib/network/starlink-diagnostics', async importOriginal => {
  const original = await importOriginal<typeof import('@/lib/network/starlink-diagnostics')>();
  return {
    ...original,
    diagnosticTools: async () => ({ grpcurl: true, definition: true }),
    readStarlinkDiagnostics: async (host: string, expected: string) => {
      contacts++;
      if (pending) await pending();
      if (host === routes[1].endpoint) return { state: 'diagnostics-failed' };
      if (!expected) return { state: 'identity-unconfigured' };
      const actual = routes.find(r => r.endpoint === host)?.deviceId;
      return original.parseStarlinkDiagnostics({
        dishGetDiagnostics: { id: mismatch ? routes[1].deviceId : actual, alerts, hardwareVersion: 'mock', disablementCode: 'OKAY' },
      }, expected);
    },
  };
});

const uuid = () => crypto.randomUUID();
const actor = uuid(), area = uuid(), otherArea = uuid(), router = uuid(), otherRouter = uuid();
const global = buildOperatorScope({ id: actor, role: 'SUPER_ADMIN' });
const restricted = buildOperatorScope({ id: actor, role: 'OPERATOR', areaId: area, collectorRouterIds: [router] });
const routes = ['first', 'down', 'new'].map((key, i) => ({ key, endpoint: '192.168.90.' + (i + 1), deviceId: 'utTEST_' + i }));
let ready = false, scope = global, manage = true, view = true, mismatch = false, contacts = 0;
let alerts: Record<string, boolean> | undefined;
let pending: (() => Promise<void>) | null;
const permitted = (key: string) => key === 'network.view' ? view : key === 'network.edit' && manage;
const url = 'http://localhost/api/network/starlink';
const get = (q = '') => GET(new Request(url + '?' + q));
const send = (method: 'POST'|'PUT'|'PATCH', body: object) =>
  ({ POST, PUT, PATCH })[method](new Request(url, { method, body: JSON.stringify(body) }));
const details = (i = 0) => ({
  name: actor + i, site: 'منطقة الاختبار', routerId: router, areaId: area, wanPort: 'wan' + i, kitNumber: actor + '-' + i,
  endpointKey: routes[i]?.key ?? null, latitude: null, longitude: null, notes: null,
});
type Ref = { id: string; updatedAt: string };
async function create(data = details()): Promise<Ref> {
  const res = await send('POST', data);
  expect(res.status).toBe(201);
  const { id, updatedAt } = (await res.json()).terminal;
  return { id, updatedAt };
}
const verify = (ref: Ref) => send('PATCH', { ...ref, action: 'diagnostics' });
const reading = async (ref: Ref) => {
  const result = await verify(ref);
  expect(result.status).toBe(200);
  return result.json();
};
const history = async (ref: Ref) => (await (await get()).json()).terminals.find((r: Ref) => r.id === ref.id).history;
async function clearFixtures() {
  const where = { name: { startsWith: actor } };
  await db.starlinkReading.deleteMany({ where: { terminal: where } });
  await db.starlinkTerminal.deleteMany({ where });
}

beforeAll(async () => {
  const local = new URL(process.env.DATABASE_URL || 'file:/');
  if (process.env.V24_DISPOSABLE_DB !== 'yes' || process.env.TEST_DATABASE_URL !== process.env.DATABASE_URL ||
      local.protocol !== 'mysql:' || local.hostname !== '127.0.0.1' || local.search ||
      !['/phase5c2_c06', '/radiusplus_starlink_links_lab'].includes(local.pathname)) {
    throw Error('A disposable local database is required');
  }
  ready = true;
  await db.router.createMany({ data: [router, otherRouter].map(id => ({
    id, name: 'راوتر', shortname: id, nasname: '192.0.2.10', ipAddress: '192.0.2.10', secret: 'synthetic-' + id,
  })) });
  await db.pppoeArea.createMany({ data: [area, otherArea].map(id => ({ id, name: id })) });
});
beforeEach(async () => {
  await clearFixtures();
  manage = view = true;
  scope = global;
  mismatch = false;
  contacts = 0;
  pending = null;
  alerts = { obstructed: true };
  vi.stubEnv('HADRAMOUT_STARLINK_ENDPOINTS', '');
  vi.stubEnv('HADRAMOUT_STARLINK_DEVICE_IDS', '');
  vi.stubEnv('HADRAMOUT_STARLINK_INVENTORY', JSON.stringify(routes));
});
afterAll(async () => {
  vi.unstubAllEnvs();
  if (ready) {
    await clearFixtures();
    await db.router.deleteMany({ where: { id: { in: [router, otherRouter] } } });
    await db.pppoeArea.deleteMany({ where: { id: { in: [area, otherArea] } } });
  }
  await db.$disconnect();
});

test('two dishes, offline path, management time, verified alerts, missing telemetry, recovery, no identity disclosure', async () => {
  const a = await create(), b = await create(details(1));
  const open = await (await send('PATCH', a)).json();
  expect(open).toMatchObject({ state: 'port-reachable', internetQuality: null });
  expect(open.elapsedMs).toBeGreaterThan(0);
  expect(await (await send('PATCH', b)).json()).toMatchObject({ state: 'port-unreachable', latencyMs: null });
  expect(await reading(b)).toMatchObject({ state: 'diagnostics-failed' });
  expect(await history(b)).toEqual([]);
  mismatch = true;
  expect(await reading(a)).toMatchObject({ state: 'identity-mismatch' });
  expect(await history(a)).toEqual([]);
  mismatch = false;
  const first = await reading(a);
  expect(first).toMatchObject({ state: 'diagnostics-verified', diagnostics: { activeAlerts: ['obstructed'] }, recoveredAlerts: null });
  expect(first.diagnostics.id).toBeUndefined();
  expect((await history(a))[0].checkedAt).toBe(first.checkedAt);
  alerts = undefined;
  expect(await reading(a)).toMatchObject({ diagnostics: { activeAlerts: null }, recoveredAlerts: null });
  alerts = {};
  const recovered = await reading(a);
  expect(recovered).toMatchObject({ diagnostics: { activeAlerts: [] }, recoveredAlerts: ['obstructed'] });
  const rows = await history(a);
  expect(rows).toHaveLength(3);
  expect(rows[0]).toMatchObject({ checkedAt: recovered.checkedAt, recoveredAlerts: ['obstructed'] });
  for (let n = 0; n < 3; n++) await reading(a);
  expect(await history(a)).toHaveLength(5);
  expect(await db.starlinkReading.count({ where: { terminalId: a.id } })).toBe(6);
  for (const output of [JSON.stringify(first), JSON.stringify(rows), await (await get()).text(), JSON.stringify(await db.starlinkReading.findMany())]) {
    expect(output).not.toMatch(/utTEST_|192\.168\.90\.|synthetic-/);
  }
});

test('stale version, changed server configuration, concurrent relinking and revoked access discard in-flight samples', async () => {
  const a = await create();
  expect((await verify({ ...a, updatedAt: 'invalid' })).status).toBe(400);
  expect((await send('PATCH', { id: a.id })).status).toBe(400);
  expect((await verify({ ...a, updatedAt: new Date(0).toISOString() })).status).toBe(409);
  const relink = { ...a, ...details(), endpointKey: routes[2].key };
  expect((await send('PUT', relink)).status).toBe(409);
  expect(contacts).toBe(0);
  const first = await reading(a);
  pending = async () => {
    vi.stubEnv('HADRAMOUT_STARLINK_INVENTORY', JSON.stringify([{ ...routes[0], endpoint: '192.168.90.90' }]));
  };
  expect((await verify(a)).status).toBe(409);
  expect(await history(a)).toEqual([]);
  vi.stubEnv('HADRAMOUT_STARLINK_INVENTORY', JSON.stringify(routes));
  pending = async () => { manage = false; };
  expect((await verify(a)).status).toBe(403);
  manage = true;
  let replacement: Ref | undefined;
  pending = async () => {
    const res = await send('PUT', { ...relink, confirmRelink: true });
    expect(res.status).toBe(200);
    const { id, updatedAt } = (await res.json()).terminal;
    replacement = { id, updatedAt };
  };
  expect((await verify(a)).status).toBe(409);
  expect(replacement).toBeDefined();
  pending = null;
  expect((await verify(a)).status).toBe(409);
  expect((await send('PUT', { ...relink, confirmRelink: true })).status).toBe(409);
  const saved = await db.starlinkReading.findMany({ where: { terminalId: a.id } });
  expect(saved).toHaveLength(1);
  expect(saved[0].checkedAt.toISOString()).toBe(first.checkedAt);
  expect(await history(a)).toEqual([]);
  alerts = {};
  expect(await reading(replacement!)).toMatchObject({ state: 'diagnostics-verified', recoveredAlerts: null });
  expect(await history(replacement!)).toHaveLength(1);
});

test('unassigned legacy rows, duplicate WAN, explicit relinking and restricted roles', async () => {
  const legacy = await db.starlinkTerminal.create({ data: { name: actor + 'legacy', site: 'موروث' } });
  const ref = { id: legacy.id, updatedAt: legacy.updatedAt.toISOString() };
  expect((await verify(ref)).status).toBe(409);
  expect((await send('POST', { ...details(), wanPort: '' })).status).toBe(400);
  expect((await send('PUT', { ...ref, ...details() })).status).toBe(200);
  expect((await send('POST', { ...details(1), wanPort: 'wan0' })).status).toBe(409);
  await db.starlinkTerminal.create({ data: { name: actor + 'old', site: 'آخر' } });
  const outside = await create({ ...details(1), routerId: otherRouter });
  await create({ ...details(2), areaId: otherArea });
  scope = restricted;
  const response = await (await get()).json();
  expect(response).toMatchObject({ total: 1, routers: [{ id: router }], areas: [{ id: area }], terminals: [{ id: legacy.id, linked: true }] });
  expect((await verify(outside)).status).toBe(403);
  expect((await send('PUT', { ...details(1), ...outside, confirmRelink: true })).status).toBe(403);
  expect((await send('POST', { ...details(4), areaId: otherArea })).status).toBe(403);
  manage = false;
  expect((await (await get()).json()).canEdit).toBe(false);
  expect((await verify(ref)).status).toBe(403);
  manage = true;
  scope = buildOperatorScope({ id: actor, role: 'OPERATOR', areaId: area });
  expect((await get()).status).toBe(403);
  view = false;
  scope = global;
  expect((await verify(ref)).status).toBe(403);
  expect(contacts).toBe(0);
});

test('invalid and oversized configuration block probes before any transport', async () => {
  const ref = await create();
  for (const [state, value] of [['invalid', '{}'], ['too-large', 'X'.repeat(120001)], ['conflict', JSON.stringify([routes[0], routes[0]])]]) {
    vi.stubEnv('HADRAMOUT_STARLINK_INVENTORY', value);
    expect((await (await get()).json()).configuration).toMatchObject({ state });
    expect((await verify(ref)).status).toBe(422);
  }
  expect(contacts).toBe(0);
});

test('505 configured terminals keep distinct, ready identities across every scoped page without a probe', async () => {
  const config = Array.from({ length: 505 }, (_, i) => ({
    key: 'unit-' + i, endpoint: '10.22.' + Math.floor(i / 250) + '.' + (i % 250 + 1), deviceId: 'utTEST_scale_' + i,
  }));
  vi.stubEnv('HADRAMOUT_STARLINK_INVENTORY', JSON.stringify(config));
  await db.starlinkTerminal.createMany({ data: config.map((row, i) => ({ ...details(i), endpointKey: row.key })) });
  scope = restricted;
  const seen = new Set<string>();
  for (let page = 1; page <= 22; page++) {
    const result = await (await get('page=' + page)).json();
    expect(result).toMatchObject({ total: 505, page, pageSize: 24, hasMore: page < 22, configuration: { source: 'inventory', state: 'ok' } });
    for (const row of result.terminals) {
      expect(row).toMatchObject({ routeConfigured: true, identityConfigured: true, linked: true, history: [] });
      seen.add(row.id);
    }
    expect(JSON.stringify(result)).not.toMatch(/10\.22\.|utTEST_/);
  }
  expect(seen.size).toBe(505);
  expect(contacts).toBe(0);
});
