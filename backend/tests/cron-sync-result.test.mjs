import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { timingSafeEqual } from 'node:crypto';

// Isolate the HTTP contract. voucher-minute.lab.cjs exercises the actual
// locks, service, SQL, rollback, accounting and multi-process paths.
function post(path, overrides, env = {}) {
  const source = readFileSync(new URL('../src/app/api/' + path + '/route.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  const handlers = {};
  const dependencies = {
    'next/server': { NextResponse: Response },
    '@/server/network/health-evaluator': { AlertCooldownTracker: class {} },
    '@/server/middleware/api-auth': { requirePermission: async (key, scope) => {
      assert.equal(key, 'settings.cron');
      assert.equal(scope, 'global');
      return { authorized: true, session: { user: { role: 'SUPER_ADMIN' } } };
    }, requireAnyPermission: async () => ({ authorized: true }) },
    '@/lib/api-response': {
      safeErrorResponse: () => Response.json({success:false},{status:500}),
      unauthorized: () => Response.json({success:false},{status:401}),
    },
    '@/lib/timezone': { nowWIB: () => new Date() },
    '@/server/cron/jobs': { CRON_JOB_MAP: { get: name => ({ name }) } },
    ...overrides,
  };
  new Function('exports', 'require', 'process', outputText)(handlers, key => dependencies[key] ?? {}, { env });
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
    '@/server/services/radius/radius-sync-queue.service': { processRetryQueue: run },
    '@/server/services/external-task-processor.service': { processExternalTasks: run },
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

test('absent or malformed manual command cannot silently isolate a subscriber', async () => {
  let locked = 0;
  const route = post('cron', {
    '@/server/services/cron-lock.service': { acquireCronLock: async () => ++locked },
  });
  for (const data of [null, {}, [], { type: 8 }, { type: '  ' }]) {
    assert.equal((await route({ headers: new Headers(), json: async () => data })).status, 400);
  }
  assert.equal((await route(new Request('http://fixture/api/cron', { method:'POST',body:'{' }))).status, 400);
  assert.equal((await route({ headers:new Headers({ 'x-cron-secret':'invalid-fixture' }) })).status, 401);
  assert.equal(locked, 0);
});

test('release manual command lock if history creation fails before execution', async () => {
  let release;
  const route = post('cron', {
    '@/server/db/client': { prisma: { cronHistory: {
      updateMany: async () => {}, create: async () => { throw Error('disconnected'); },
    } } },
    '@/server/services/cron-lock.service': {
      acquireCronLock: async () => 'token', releaseCronLock: async (...args) => { release = args; },
    },
  });
  const response = await route({ headers: new Headers(), json: async () => ({ type:'radius_sync_retry' }) });
  assert.equal(response.status,500);
  assert.deepEqual(release,['radius_sync_retry','token']);
});

test('manual queue runs keep counts and flag incomplete deliveries both in the response and history',async () => {
  for (const type of ['external_task_processor', 'radius_sync_retry']) {
    const partial = await trigger(type,{ processed:3, succeeded:2, failed:1, errors:[] });
    assert.equal(partial.status,500);
    assert.equal(partial.body.result.succeeded,2);
    assert.equal((await trigger(type,{ processed:2, succeeded:2, failed:0 })).status,200);
  }
  assert.equal((await trigger('radius_sync_retry',{ dead:1 })).status,500);
  assert.equal((await trigger('radius_sync_retry',{ paused:true })).status,500);
});


test('reconciliation details stay out of both cron histories and the scheduler response', async () => {
  let history;
  const result = { success: true, issueCount: 1, issues: [{ entityLabel: 'fixture-private' }] };
  const route = post('cron', {
    'crypto': { timingSafeEqual }, 'node:crypto': { timingSafeEqual },
    '@/server/db/client': { prisma: { cronHistory: {
      updateMany: async () => {}, create: async () => {}, update: async ({ data }) => { history = data; },
    } } },
    '@/server/services/cron-lock.service': { acquireCronLock: async () => 'held', releaseCronLock: async () => {} },
    '@/server/cron/financial-reconciliation': { runFinancialReconciliation: async () => result },
  }, { CRON_SECRET: 'lab-scheduler' });
  const request = headers => route({ headers: new Headers(headers), json: async () => ({ type: 'financial_reconciliation' }) });
  const manual = await request({});
  assert.equal(manual.status, 200);
  assert.deepEqual((await manual.json()).result, result);
  assert.deepEqual(JSON.parse(history.result), { success: true, issueCount: 1 });
  history = undefined;
  const scheduled = await request({ 'x-cron-secret': 'lab-scheduler' });
  assert.equal(scheduled.status, 200);
  assert.deepEqual((await scheduled.json()).result, { success: true, issueCount: 1 });
  assert.equal(history, undefined);
});
