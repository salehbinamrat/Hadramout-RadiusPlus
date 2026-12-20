// A migrated, empty local schema only. The RouterOS transport is always replaced.
// V24_DISPOSABLE_DB=yes TEST_DATABASE_URL="$DATABASE_URL" pnpm exec vitest run --config tests/router-observations.lab.config.ts
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { prisma as db } from '@/server/db/client';
import { buildOperatorScope } from '@/server/auth/tenant-scope';
import { freshnessMs, saveProbes } from '@/server/network/router-observations';
import { lastSessionObservations, storeSessionObservations } from '@/server/services/session-sync-report';
import { POST } from '@/app/api/network/routers/status/route';
import { GET } from '@/app/api/admin/system/health-center/route';

const actor = crypto.randomUUID();
const globalScope = buildOperatorScope({ id: actor, role: 'SUPER_ADMIN' });
let scope = globalScope;
let fault = '';
const transport = vi.hoisted(() => ({ calls: 0, closes: 0, fault: '' }));
vi.mock('server-only', () => ({}));
vi.mock('node-routeros', () => ({
  RouterOSAPI: class {
    on() {}
    async connect() {
      transport.calls++;
      if (transport.fault === 'down') throw Error('ECONNREFUSED private');
    }
    async write(command: string) {
      if (transport.fault === 'both') throw Error('private');
      if (command === '/system/identity/print') return [{ name: 'MikroTik' }];
      if (command !== '/system/resource/print') throw Error('unexpected command');
      return transport.fault === 'partial' ? [] : [{ uptime: '2d' }];
    }
    async close() { transport.closes++; }
  },
}));
vi.mock('@/server/db/client', async load => {
  const { prisma } = await load<typeof import('@/server/db/client')>();
  return { prisma: new Proxy(prisma, {
    get(target, key, receiver) {
      if (key === fault) throw Error('private failed telemetry');
      return Reflect.get(target, key, receiver);
    },
  }) };
});
vi.mock('@/server/middleware/api-auth', () => ({
  requirePermission: () => ({ authorized: true, session: {} }),
  requireAnyPermission: () => ({ authorized: true, session: {} }),
}));
vi.mock('@/server/auth/resolve-operator-scope', () => ({ resolveSessionOperatorScope: () => scope }));
vi.mock('@/server/crypto/secret-vault', () => ({ decryptSecretSafe: () => 'fixture' }));
vi.mock('@/server/app-version', () => ({ getAppVersion: () => 'test' }));
vi.mock('@/server/crypto/backup-crypto', () => ({ isDedicatedBackupKeyConfigured: () => false }));
vi.mock('@/server/runtime/workload-guard', () => ({ workloadGuard: { getTelemetry: () => [] } }));

const ids = Array.from({ length: 5 }, (_, i) => actor + '-' + i);
const ip = (i: number) => '192.0.2.' + (i + 1);
const status = (routerIds = ids) => POST(new NextRequest('http://localhost/api/network/routers/status', {
  method: 'POST', body: JSON.stringify({ routerIds }),
}));
const health = async () => (await GET()).json();
const branch = (...routers: string[]) => buildOperatorScope({ id: actor, role: 'ADMIN', collectorRouterIds: routers });
let ready = false;
const stale = new Date(Date.now() - freshnessMs - 60_000);
const old = new Date(+stale - 60_000);
beforeAll(async () => {
  const host = new URL(process.env.DATABASE_URL || 'file:/');
  if (process.env.V24_DISPOSABLE_DB !== 'yes' || process.env.TEST_DATABASE_URL !== process.env.DATABASE_URL ||
      host.hostname !== '127.0.0.1' || host.protocol !== 'mysql:' || host.search ||
      !['/phase5c_c01', '/phase5c_root', '/radiusplus_observations_lab'].includes(host.pathname)) {
    throw Error('Disposable local router lab required');
  }
  ready = true;
  await db.router.createMany({ data: ids.map((id, i) => ({
    id, name: id, shortname: id, username: 'fixture', password: 'private', secret: 'private',
    isActive: i !== 3, type: i === 4 ? 'other' : 'mikrotik', authMode: i === 0 ? 'local' : 'radius',
    ipAddress: ip(i), nasname: ip(i), updatedAt: old,
  })) });
  await db.radacct.createMany({ data: [1, 2].map(i => ({
    username: actor, acctsessionid: ids[i], acctuniqueid: crypto.randomUUID().replaceAll('-', ''),
    nasipaddress: ip(i), acctstarttime: i === 1 ? stale : new Date(), acctupdatetime: null,
    framedipaddress: '198.51.100.1', acctterminatecause: '', callingstationid: '', calledstationid: '',
  })) });
});
afterEach(() => { scope = globalScope; fault = ''; transport.fault = ''; });
afterAll(async () => {
  if (ready) {
    await db.sessionObservation.deleteMany({ where: { routerId: { in: ids } } });
    await db.radacct.deleteMany({ where: { username: actor } });
    await db.router.deleteMany({ where: { id: { in: ids } } });
  }
  await db.$disconnect();
});

test('activation does not imply a reading, accounting is distinct from reachability, stale evidence is flagged', async () => {
  const report = await health();
  const one = (i: number) => report.routers.find((r: { id: string }) => r.id === ids[i]);
  expect(one(0)).toMatchObject({ source: 'RouterOS', reachable: null, freshness: 'missing', severity: 'degraded' });
  expect(one(1)).toMatchObject({ source: 'FreeRADIUS/radacct', lastAccountingAt: stale.toISOString(),
    freshness: 'stale', reachable: null, latencyMs: null, packetLossPct: null, severity: 'degraded' });
  expect(one(2)).toMatchObject({ activeSessions: 1, freshness: 'fresh', reachable: null, severity: 'healthy' });
  expect(one(3)).toMatchObject({ isActive: false, reachable: null, severity: 'degraded' });
  expect(report.services.backup.state).toBe('missing');
  expect(report.summary.overallStatus).toBe('degraded');
});

test('two reads fail after connect, a single field succeeds, a complete sample is retained after disconnection', async () => {
  scope = branch(ids[0]);
  const poll = async () => (await (await status([ids[0]])).json()).statusMap[ids[0]];
  await storeSessionObservations('pppoe', [{ id: ids[0], ok: true, readAt: old.toISOString() }]);
  await saveProbes(db, [{ id: ids[0], state: 'ready', checkedAt: stale.toISOString() }]);
  transport.fault = 'both';
  const failed = await poll();
  expect(failed).toMatchObject({ state: 'failed', reachable: true, online: null, identity: null, uptime: null,
    freshness: 'stale', lastSuccessfulAt: stale.toISOString(), health: { severity: 'degraded' } });
  expect(failed.health.reasons).toHaveLength(2);
  expect((await health()).routers[0]).toMatchObject({ reachable: true, freshness: 'failed',
    lastSuccessfulAt: stale.toISOString(), severity: 'degraded' });
  expect(JSON.stringify(failed)).not.toContain('private');
  transport.fault = 'partial';
  expect(await poll()).toMatchObject({ state: 'partial', online: null, identity: 'MikroTik',
    uptime: null, lastSuccessfulAt: stale.toISOString() });
  transport.fault = '';
  const complete = await poll();
  expect(complete).toMatchObject({ online: true, reachable: true, uptime: '2d', state: 'ready',
    packetLossPct: null, freshness: 'fresh', health: { severity: 'healthy' } });
  expect(complete.latencyMs).toBeGreaterThanOrEqual(0);
  await saveProbes(db, [{ id: ids[0], state: 'ready', checkedAt: old.toISOString() }]);
  transport.fault = 'down';
  expect(await poll()).toMatchObject({ online: false, reachable: false, state: 'unreachable',
    lastSuccessfulAt: complete.lastSuccessfulAt, latencyMs: null, packetLossPct: null });
  expect(transport.calls).toBe(transport.closes);
  const report = await health();
  expect(report.routers).toHaveLength(1);
  expect(report.routers[0]).toMatchObject({ severity: 'unreachable', reachable: false,
    lastSuccessfulAt: complete.lastSuccessfulAt, source: 'RouterOS' });
  expect((await lastSessionObservations('pppoe', [ids[0]])).get(ids[0])).toBe(old.toISOString());
  expect((await lastSessionObservations('hotspot', [ids[0]])).size).toBe(0);
});

test('denial, mixed scope, disabled and unsupported entries never open a device connection', async () => {
  const calls = transport.calls;
  scope = branch(ids[1]);
  expect((await status([ids[0], ids[1]])).status).toBe(403);
  const limited = await health();
  expect(limited.routers.map((r: { id: string }) => r.id)).toEqual([ids[1]]);
  expect(limited.services.backup).toBeUndefined();
  expect(limited.resources).toBeUndefined();
  expect(limited.workloadLanes).toBeUndefined();
  scope = branch();
  expect((await status([ids[1]])).status).toBe(403);
  expect((await GET()).status).toBe(403);
  scope = globalScope;
  const { statusMap } = await (await status(ids.slice(3))).json();
  expect(statusMap[ids[3]].state).toBe('disabled');
  expect(statusMap[ids[4]].state).toBe('unsupported');
  expect(transport.calls).toBe(calls);
});

test('failures of accounting, inventory and backup history stay independent and never return false zeros', async () => {
  fault = 'radacct';
  const missing = await health();
  expect(missing.summary).toMatchObject({ totalRouters: 5, overallStatus: 'degraded', activeSessionsTotal: null });
  expect(missing.routers.find((r: { id: string }) => r.id === ids[2])).toMatchObject({
    activeSessions: null, severity: 'degraded', freshness: 'failed',
  });
  fault = 'router';
  expect((await health()).summary).toMatchObject({ totalRouters: null, healthyRouters: null, overallStatus: 'degraded' });
  fault = 'backupHistory';
  const report = await health();
  expect(report.services.backup.state).toBe('failed');
  expect(report.services.backup.drillState).toBe('missing');
  expect(report.summary.totalRouters).toBe(5);
  expect(JSON.stringify(report)).not.toContain('private');
});

test('shared NAS addresses are not leaked or double counted across branches', async () => {
  await db.router.update({ where: { id: ids[4] }, data: { nasname: ip(2), ports: 1813 } });
  scope = branch(ids[2]);
  const report = await health();
  expect(report.routers).toHaveLength(1);
  expect(report.routers[0]).toMatchObject({ activeSessions: null, lastAccountingAt: null, freshness: 'failed' });
  expect(report.summary.activeSessionsTotal).toBeNull();
});
