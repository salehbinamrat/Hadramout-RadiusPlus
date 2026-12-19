import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

// Isolate the HTTP contract. voucher-minute.lab.cjs exercises the actual
// locks, service, SQL, rollback, accounting and multi-process paths.
function post(path, overrides) {
  const source = readFileSync(new URL('../src/app/api/' + path + '/route.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  const handlers = {};
  const dependencies = {
    'next/server': { NextResponse: Response },
    '@/server/network/health-evaluator': { AlertCooldownTracker: class {} },
    'next-auth': { getServerSession: async () => ({ user: { role: 'SUPER_ADMIN' } }) },
    '@/server/middleware/api-auth': { requireAnyPermission: async () => ({ authorized: true }) },
    '@/lib/timezone': { nowWIB: () => new Date() },
    '@/server/cron/jobs': { CRON_JOB_MAP: { get: name => ({ name }) } },
    ...overrides,
  };
  new Function('exports', 'require', 'process', outputText)(handlers, key => dependencies[key] ?? {}, { env: {} });
  return handlers.POST;
}

async function trigger(type, result) {
  let history;
  let released = false;
  const run = async () => result;
  const route = post('cron', {
    '@/server/db/client': { prisma: { cronHistory: {
      updateMany: async () => {}, create: async () => {}, update: async ({ data }) => { history = data; },
    } } },
    '@/server/services/cron-lock.service': {
      acquireCronLock: async () => 'held', releaseCronLock: async () => { released = true; },
    },
    '@/server/cron/additional-jobs': { runHotspotSync: run, runPppoeSessionSync: run, runVoucherStatusSync: run },
  });
  const response = await route({ headers: new Headers(), json: async () => ({ type }) });
  const body = await response.json();
  assert.ok(released);
  assert.equal(history.status, body.success ? 'success' : 'error');
  return { status: response.status, body };
}

test('a manual sync reports contention without claiming a completed refresh', async () => {
  const busy = { skipped: true, note: 'busy', errors: [] };
  assert.equal((await trigger('hotspot_sync', busy)).status, 409);
  assert.equal((await trigger('hotspot_voucher_sync', null)).status, 409);
  const route = post('hotspot/voucher/sync-status', {
    '@/server/cron/voucher-minute': { runVoucherStatusSync: async () => null },
  });
  assert.equal((await route()).status, 409);
});

test('partial failures surface in manual history and preserve committed counts', async () => {
  const partial = await trigger('hotspot_sync', { timeoutUpdated: 500, errors: ['batch'] });
  assert.equal(partial.status, 500);
  assert.equal(partial.body.result.timeoutUpdated, 500);
  assert.equal((await trigger('hotspot_voucher_sync', { radius: { errors: ['db'] } })).status, 500);
  assert.equal((await trigger('pppoe_session_sync', { errors: ['timeout'] })).status, 500);
  assert.equal((await trigger('pppoe_session_sync', { errors: [], skipped: 7 })).status, 200);
  assert.equal((await trigger('hotspot_sync', { errors: [], timeoutUpdated: 0, timeoutMissing: 1 })).status, 200);
});
