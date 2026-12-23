/** From backend: pnpm exec vitest run --config tests/router-settings.lab.config.ts
 * In-memory store and simulated RouterOS, cache, reload and audit sinks only.
 * Assertions compare keys and booleans. Never dump request bodies or credentials.
 */
import { beforeEach, expect, test, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { GET, POST, PUT, DELETE } from '@/app/api/network/routers/route';
import { routerForm, routerPayload } from '../../frontend/src/app/admin/network/routers/router-form';

const fixture = vi.hoisted(() => ({
  dependency: 'other', deletion: [] as string[],
  probes: 0, closed: 0, reloads: 0, failSync: false, writes: 0, fail: false, denied: false, scoped: false, leaked: false,
  password: crypto.randomUUID(), secret: crypto.randomUUID(), community: crypto.randomUUID(),
  row: {} as Record<string, unknown>, keys: [] as string[],
}));
vi.mock('server-only', () => ({}));
vi.mock('node-routeros', () => ({
  RouterOSAPI: class {
    async connect() { fixture.probes++; }
    async write() { if (fixture.fail) throw new Error(fixture.password); return [{ name: 'fixture' }]; }
    async close() { fixture.closed++; }
  },
}));
vi.mock('@/server/middleware/api-auth', () => ({
  requirePermission: () => ({ authorized: true, session: { user: { id: 'lab' } } }),
  requireAnyPermission: () => ({ authorized: true, session: { user: { id: 'lab' } } }),
}));
vi.mock('@/server/auth/permissions', () => ({ isSuperAdmin: () => true }));
vi.mock('@/server/auth/resolve-operator-scope', () => ({
  resolveSessionOperatorScope: () => ({ isGlobal: !fixture.denied && !fixture.scoped, isDenied: fixture.denied, allowedRouterIds: fixture.scoped ? ['r'] : null }),
}));
vi.mock('@/server/cache/redis', () => ({
  cacheAside: (_key: string, _ttl: number, read: () => unknown) => read(),
  CACHE_KEYS: {}, CACHE_TTL: {}, invalidateKey: () => {},
}));
vi.mock('@/server/services/radius/freeradius.service', () => ({
  reloadFreeRadius: () => { fixture.reloads++; if (fixture.failSync) throw new Error(fixture.secret); },
}));
vi.mock('@/server/services/activity-log.service', () => ({
  logActivity: ({ metadata }: { metadata: unknown }) => { fixture.leaked ||= sensitive(metadata); },
}));
vi.mock('@/server/db/client', () => ({ prisma: {
  $transaction: async (work: (tx: unknown) => Promise<boolean>, opts: { isolationLevel: string }) => {
    expect(opts.isolationLevel).toBe('Serializable');
    const lookup = (name: string) => ({ findFirst: ({ where }: {where: {routerId: string}}) => {
      expect(where).toEqual({ routerId: 'r' });
      fixture.deletion.push(name);
      return fixture.dependency === name ? { id: 'linked' } : null;
    } });
    return work({
      $queryRaw: (parts: TemplateStringsArray, id: string) => {
        expect(parts.join('?')).toMatch(/FROM nas WHERE id=\? FOR UPDATE/);
        expect(id).toBe('r');
        fixture.deletion.push('lock');
        return fixture.dependency === 'gone' ? [] : [{id}];
      },
      hotspotVoucher: lookup('voucher'),
      pppoeUser: lookup('subscriber'),
      router: { delete: ({where}: {where: {id:string}}) => {
        expect(where).toEqual({id:'r'});
        fixture.deletion.push('delete');
        if (fixture.dependency === 'other') throw Object.assign(new Error(), {code:'P2003'});
        fixture.writes++;
      } },
    });
  },
  router: {
    findUnique: () => fixture.row,
    findMany: () => [fixture.row],
    findFirst: () => null,
    create: ({ data }: { data: Record<string, unknown> }) => {
      fixture.writes++;
      fixture.row = data;
      return fixture.row;
    },
    update: ({ data }: { data: Record<string, unknown> }) => {
      fixture.writes++;
      fixture.keys = Object.keys(data).sort();
      fixture.row = { ...fixture.row, ...data };
      return fixture.row;
    },
  },
  vpnClient: { findMany: () => [] },
} }));

const endpoint = 'http://localhost/api/network/routers';
const make = (method: string, body: unknown) =>
  new NextRequest(endpoint, { method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
function sensitive(value: unknown) {
  const output = JSON.stringify(value);
  return [fixture.password, fixture.secret, fixture.community].some(piece => output.includes(piece));
}
function metadataPreserved(before: Record<string, unknown>, allowed: string[]) {
  return Object.keys(before).every(key => allowed.includes(key) || before[key] === fixture.row[key]);
}
beforeEach(() => {
  vi.stubEnv("RADIUS_SERVER_IP", "192.0.2.111");
  Object.assign(fixture, { dependency:'other', deletion:[], probes: 0, closed: 0, reloads: 0, failSync: false, writes: 0, fail: false, denied: false, scoped: false, leaked: false, keys: [] });
  fixture.row = {
    id: 'r', name: 'fixture', shortname: 'legacy', description: 'original',
    type: 'mikrotik', authMode: 'radius', ipAddress: '192.0.2.1', nasname: '192.0.2.2',
    port: 8728, ports: 1812, username: 'lab', password: fixture.password, secret: fixture.secret,
    community: fixture.community, vpnClientId: null, latitude: 5, longitude: 6, isActive: true,
    updatedAt: new Date('2036-01-31T21:00:00Z'),
  };
});

test('redacted list → web edit sends only description and version, without network, migration or reload', async () => {
  const list = await (await GET(new Request('http://localhost/api/network/routers'))).json();
  expect(sensitive(list)).toBe(false);
  const source = list.routers[0];
  const form = routerForm(source);
  form.description = 'updated';
  const body = routerPayload(form, source);
  expect(Object.keys(body).sort()).toEqual(['description', 'expectedUpdatedAt', 'id']);
  const before = fixture.row;
  const response = await PUT(make('PUT', body));
  expect(response.status).toBe(200);
  expect(sensitive(await response.json()) || fixture.leaked).toBe(false);
  expect(fixture.keys).toEqual(['description']);
  expect(metadataPreserved(before, ['description'])).toBe(true);
  expect(fixture.probes + fixture.reloads).toBe(0);
});

test('legacy full edits, blank secrets, zero coordinates and clearing the location preserve every other field', async () => {
  const before = fixture.row;
  const update = {
    id: 'r', name: 'renamed', password: '', secret: null, username: 'lab', port: '8728',
    ipAddress: '192.0.2.1', latitude: 0, longitude: '0', vpnClientId: '',
  };
  expect((await PUT(make('PUT', update))).status).toBe(200);
  expect(fixture.keys).toEqual(['latitude', 'longitude', 'name']);
  expect(metadataPreserved(before, fixture.keys)).toBe(true);
  expect(fixture.row.latitude === 0 && fixture.row.longitude === 0).toBe(true);
  expect((await PUT(make('PUT', { id: 'r', latitude: null, longitude: '' }))).status).toBe(200);
  expect(fixture.row.latitude === null && fixture.row.longitude === null).toBe(true);
  expect(fixture.probes + fixture.reloads).toBe(0);
});

test('a changed API endpoint does not overwrite a separate NAS source, failed verification aborts silently', async () => {
  const before = fixture.row;
  fixture.fail = true;
  const body = { id: 'r', ipAddress: '192.0.2.3' };
  const failed = await PUT(make('PUT', body));
  expect(failed.status).toBe(400);
  expect(fixture.writes).toBe(0);
  expect(sensitive(await failed.json())).toBe(false);
  fixture.fail = false;
  expect((await PUT(make('PUT', body))).status).toBe(200);
  expect(fixture.keys).toEqual(['ipAddress']);
  expect(metadataPreserved(before, fixture.keys)).toBe(true);
  expect([fixture.probes, fixture.closed]).toEqual([2, 2]);
});

for (const type of ['mikrotik', 'gateway', 'other']) {
  test('registration and redacted edit for ' + type, async () => {
    const form = routerForm();
    Object.assign(form, { type, name: 'بوابة', ipAddress: '192.0.2.8', description: 'lab', latitude: '0', longitude: '0' });
    if (type === 'mikrotik') Object.assign(form, { username: 'lab', password: fixture.password });
    const response = await POST(make('POST', routerPayload(form, null)));
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(sensitive(result) || fixture.leaked).toBe(false);
    expect(result.apiVerified).toBe(type === 'mikrotik');
    expect(fixture.probes).toBe(type === 'mikrotik' ? 1 : 0);
    expect(fixture.closed).toBe(fixture.probes);
    expect(fixture.row.type === type && fixture.row.description === 'lab' && !!fixture.row.shortname).toBe(true);
    expect(fixture.row.latitude === 0 && fixture.row.longitude === 0).toBe(true);
    const before = fixture.row;
    const edit = { ...routerForm(result.router), description: 'new' };
    expect((await PUT(make('PUT', routerPayload(edit, result.router)))).status).toBe(200);
    expect(fixture.keys).toEqual(['description']);
    expect(metadataPreserved(before, fixture.keys)).toBe(true);
  });
}

test('scope, unsupported device, invalid fields, stale form and linked device deletion fail without mutation', async () => {
  for (const invalid of [{ port: '12x' }, { port: 65536 }, { latitude: 92 }, { type: 'invalid' }, { isActive: 'false' }]) {
    expect((await PUT(make('PUT', { id: 'r', ...invalid }))).status).toBe(400);
  }
  expect((await POST(make('POST', { type: 'invalid', name: 'test', ipAddress: '192.0.2.7' }))).status).toBe(400);
  expect((await PUT(make('PUT', { id: 'r', name: 'x', expectedUpdatedAt: '2035-01-01T00:00:00.000Z' }))).status).toBe(409);
  expect((await DELETE(new NextRequest(endpoint + '?id=r', { method: 'DELETE' }))).status).toBe(409);
  expect(fixture.deletion).toEqual(['lock','voucher','subscriber','delete']);
  fixture.denied = true;
  expect((await PUT(make('PUT', { id: 'r', name: 'x' }))).status).toBe(403);
  expect(fixture.probes + fixture.writes + fixture.reloads).toBe(0);
});

test.each([
  ['gone', ['lock']],
  ['voucher', ['lock', 'voucher']],
  ['subscriber', ['lock', 'voucher', 'subscriber']],
] as const)('deletion stops before mutation or reload on %s', async (dependency, steps) => {
  fixture.dependency = dependency;
  const response = await DELETE(new NextRequest(endpoint + '?id=r', { method: 'DELETE' }));
  expect(response.status).toBe(409);
  expect(fixture.deletion).toEqual(steps);
  expect(fixture.probes + fixture.writes + fixture.reloads).toBe(0);
});

test('deleting an unlinked router locks it first and refreshes the NAS list once', async () => {
  fixture.dependency = 'none';
  expect((await DELETE(new NextRequest(endpoint + '?id=r', { method: 'DELETE' }))).status).toBe(200);
  expect(fixture.deletion).toEqual(['lock','voucher','subscriber','delete']);
  expect([fixture.writes, fixture.reloads, fixture.probes]).toEqual([1,1,0]);
});

test('a router mode change cannot implicitly migrate credentials or disconnect subscribers', async () => {
  const response = await PUT(make('PUT', { id: 'r', authMode: 'local' }));
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.authModeMigration).toEqual({ triggered: false, mode: 'radius→local', usersAffected: 0 });
  expect(fixture.keys).toEqual(['authMode']);
  expect(fixture.probes).toBe(0);
  expect(fixture.reloads).toBe(1);
  expect(sensitive(body) || fixture.leaked).toBe(false);
});

test('delegated management cannot redirect a saved router or attach a different VPN client', async () => {
  fixture.scoped = true;
  for (const edit of [
    { ipAddress: '192.0.2.8' }, { nasIpAddress: '192.0.2.7' }, { vpnClientId: 'other' },
    { port: 8729 }, { type: 'gateway' },
  ]) {
    expect((await PUT(make('PUT', { id: 'r', ...edit }))).status).toBe(403);
  }
  expect(fixture.probes + fixture.writes + fixture.reloads).toBe(0);
  expect((await PUT(make('PUT', { id: 'r', description: 'ok' }))).status).toBe(200);
  expect(fixture.keys).toEqual(['description']);
});

test('NAS rejects loopback and reports a persisted change when the synchronizer fails', async () => {
  expect((await PUT(make('PUT', {id:'r',nasIpAddress:'127.0.0.1'}))).status).toBe(400);
  expect(fixture.writes).toBe(0);
  fixture.failSync = true;
  const body = await (await PUT(make('PUT',{id:'r',nasIpAddress:'192.0.2.8'}))).json();
  expect(body.success).toBe(false);
  expect(body.radiusWarning).toContain('FreeRADIUS');
  expect(fixture.row.nasname).toBe('192.0.2.8');
  expect(fixture.reloads).toBe(1);
  expect(sensitive(body)).toBe(false);
});
