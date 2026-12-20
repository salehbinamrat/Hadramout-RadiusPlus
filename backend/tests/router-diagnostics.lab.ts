// From backend: node node_modules/vitest/vitest.mjs run --config tests/router-diagnostics.lab.config.ts
// Optionally set ROUTER_DIAGNOSTICS_FIXTURES to a temporary directory for the browser test.
// Replace every network, storage and process boundary. Never instantiate the real RouterOS client.
import { beforeEach, expect, test, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { GET } from '@/app/api/network/routers/[id]/diagnostics/route';

const mocks = vi.hoisted(() => ({
  router: vi.fn(), aggregate: vi.fn(), count: vi.fn(), command: vi.fn(), close: vi.fn(), login: vi.fn(),
  socket: vi.fn(), reachable: true, tool: vi.fn(), scope: vi.fn(),
}));
vi.mock('node:net', () => ({
  default: {
    Socket: class {
      handlers = new Map<string, () => void>();
      setTimeout() {}
      destroy() {}
      once(event: string, fn: () => void) { this.handlers.set(event, fn); }
      connect() { mocks.socket(); this.handlers.get(mocks.reachable ? 'connect' : 'timeout')!(); }
    },
  },
}));
vi.mock('node-routeros', () => ({
  RouterOSAPI: class {
    on() {}
    connect = mocks.login;
    write = mocks.command;
    close = mocks.close;
  },
}));
vi.mock('@/server/middleware/api-auth', () => ({
  requirePermission: (key: string) => {
    expect(key).toBe('routers.view');
    return { authorized: true, session: {} };
  },
}));
vi.mock('@/server/auth/resolve-operator-scope', () => ({ resolveSessionOperatorScope: mocks.scope }));
vi.mock('@/server/db/client', () => ({
  prisma: {
    router: { findUnique: mocks.router },
    radacct: { aggregate: mocks.aggregate, count: mocks.count },
  },
}));
vi.mock('@/server/services/radius/coa.service', () => ({ isRadclientAvailable: mocks.tool }));
vi.mock('@/server/crypto/secret-vault', () => ({ decryptSecret: (value: string) => value }));

const device = {
  id: 'router-a', name: 'شبكة ألف', nasname: '192.0.2.5', type: 'mikrotik', port: 8728,
  username: 'lab', password: 'private-password', secret: 'private-secret', authMode: 'radius', isActive: true,
};
const commands = ['/system/identity/print', '/radius/print', '/radius/incoming/print', '/ip/hotspot/profile/print'];
const history = (age: number) => ({ _max: {
  acctupdatetime: new Date(Date.now() - age * 60000), acctstarttime: new Date(Date.now() - 7200000), acctstoptime: null,
} });
beforeEach(() => {
  vi.resetAllMocks();
  mocks.scope.mockResolvedValue({ isGlobal: false, allowedRouterIds: [device.id] });
  mocks.router.mockResolvedValue(device);
  mocks.aggregate.mockResolvedValue(history(5));
  mocks.count.mockResolvedValue(0);
  mocks.tool.mockResolvedValue(true);
  mocks.reachable = true;
  mocks.command.mockImplementation(async (cmd: string) => [
    [{ name: 'router-a' }], [{ address: '192.0.2.6', secret: 'raw-secret' }],
    [{ accept: 'yes', port: '3799' }], [{ 'use-radius': 'true' }],
  ][commands.indexOf(cmd)]);
});

async function run(deep: boolean, fixture?: string, expected = 200) {
  const request = new NextRequest('http://localhost/api/network/routers/router-a/diagnostics' + (deep ? '?deep=1' : ''));
  const response = await GET(request, { params: Promise.resolve({ id: device.id }) });
  expect(response.status).toBe(expected);
  const payload = await response.json();
  expect(JSON.stringify(payload)).not.toMatch(/private-password|private-secret|raw-secret/);
  if (fixture && process.env.ROUTER_DIAGNOSTICS_FIXTURES) {
    await writeFile(join(process.env.ROUTER_DIAGNOSTICS_FIXTURES, fixture + '.json'), JSON.stringify(payload));
  }
  return payload.data;
}
const check = (data: { checks: { id: string; status: string; detailAr: string }[] }, id: string) =>
  data.checks.find(row => row.id === id)!;

test('TCP alone proves neither API auth nor RADIUS auth or CoA readiness', async () => {
  const data = await run(false, 'basic');
  expect(data.api).toMatchObject({ tcpReachable: true, state: 'untested', authenticationVerified: false, lastSuccessAt: null });
  expect(data.radiusAuth.state).toBe('untested');
  expect(data.coa.state).toBe('untested');
  expect(check(data, 'coa_readiness').status).toBe('untested');
  expect(mocks.login).not.toHaveBeenCalled();
  expect(mocks.command).not.toHaveBeenCalled();
});

test('four failed commands and a 31-minute-old packet never pass, even with zero stale open sessions', async () => {
  mocks.command.mockRejectedValue(new Error('private-password'));
  mocks.aggregate.mockResolvedValue(history(31));
  const data = await run(true, 'failed');
  expect(data.routerOsInspection).toMatchObject({
    state: 'failed', ok: false, completed: 0, identity: null, radiusEntriesCount: null, hotspotRadiusProfilesCount: null,
  });
  expect(data.routerOsInspection.readings.map((r: { state: string }) => r.state)).toEqual(Array(4).fill('failed'));
  expect(data.api.state).toBe('degraded');
  expect(data.radiusAccounting.state).toBe('degraded');
  expect(check(data, 'accounting_health').status).toBe('warn');
  expect(check(data, 'routeros_readonly').status).toBe('fail');
  expect(data.overallSummaryAr).toContain('تعذّرت جميع');
  expect(mocks.command.mock.calls.map(args => args[0])).toEqual(commands);
  expect(mocks.close).toHaveBeenCalledOnce();
});

test('partial result distinguishes a valid empty list, an unsupported command and malformed data', async () => {
  mocks.command.mockResolvedValueOnce([{ name: 'router-a' }]).mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ accept: 'unknown' }]).mockRejectedValueOnce(new Error('no such command'));
  const data = await run(true, 'partial');
  expect(data.routerOsInspection).toMatchObject({
    state: 'partial', ok: false, completed: 2, radiusEntriesCount: 0, incomingCoaEnabled: null, hotspotRadiusProfilesCount: null,
  });
  expect(check(data, 'routeros_readonly').status).toBe('warn');
  expect(check(data, 'routeros_incoming').status).toBe('fail');
  expect(check(data, 'routeros_hotspot')).toMatchObject({ readingState: 'unsupported' });
  expect(data.coa.state).toBe('untested');
  expect(data.overallSummaryAr).toContain('نجحت 2 من 4');
});

test('all read-only settings can be inspected without claiming a live RADIUS test', async () => {
  mocks.aggregate.mockResolvedValue({ _max: { ...history(90)._max, acctstoptime: new Date() } });
  const data = await run(true, 'complete');
  expect(data.routerOsInspection).toMatchObject({ ok: true, state: 'complete', completed: 4, incomingCoaPort: 3799 });
  expect(check(data, 'accounting_health').status).toBe('pass');
  expect(data.radiusAuth.state).toBe('untested');
  expect(data.noProductionMutation).toBe(true);
  expect(data.readOnly).toBe(true);
  expect(mocks.command.mock.calls.map(args => args[0])).toEqual(commands);
  expect(mocks.close).toHaveBeenCalledOnce();
});

test('a failed accounting read cannot turn into a measured zero', async () => {
  mocks.aggregate.mockRejectedValue(new Error('offline'));
  mocks.count.mockRejectedValue(new Error('offline'));
  const data = await run(false, 'no-history');
  expect(check(data, 'accounting_health').status).toBe('fail');
  expect(data.radiusAccounting).toMatchObject({ state: 'untested', activeSessionsCount: null, staleSessionsCount: null });
});

test('unreachable, unsupported and out-of-scope devices never receive commands', async () => {
  mocks.reachable = false;
  expect((await run(true)).routerOsInspection.state).toBe('failed');
  mocks.router.mockResolvedValue({ ...device, type: 'other' });
  expect((await run(true)).routerOsInspection.state).toBe('unsupported');
  mocks.scope.mockResolvedValue({ isDenied: true, allowedRouterIds: [] });
  await run(true, undefined, 403);
  expect(mocks.socket).toHaveBeenCalledOnce();
  expect(mocks.router).toHaveBeenCalledTimes(2);
  expect(mocks.login).not.toHaveBeenCalled();
  expect(mocks.command).not.toHaveBeenCalled();
});
