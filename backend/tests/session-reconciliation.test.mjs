import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { emptyPppoeSync, reconcilePppoeSessions } from '../src/server/services/radius/pppoe-session-sync.ts';
import { sessionSyncResponse } from '../src/server/services/radius/session-sync-response.ts';

const nas = { id: 'one', name: 'first', addresses: ['192.0.2.1'] };
const other = { id: 'two', name: 'second', addresses: ['192.0.2.2'] };
const clock = () => new Date('2026-01-01T12:00:00Z');

function row(id, overrides = {}) {
  return {
    radacctid: BigInt(id), username: 'u' + id, nasipaddress: nas.addresses[0],
    acctuniqueid: 'a' + id, acctsessionid: 's' + id, acctstoptime: null,
    acctstarttime: new Date('2026-01-01T11:00:00Z'), acctupdatetime: new Date('2026-01-01T11:45:00Z'),
    acctsessiontime: 2700, acctinputoctets: 9007199254740993n, acctoutputoctets: 0n, ...overrides,
  };
}

// Apply the query predicates to mutable data so interim packets and Stops
// arriving during the RouterOS read can be represented independently.
function fixture(rows) {
  const reads = [], writes = [];
  const db = {
    radacct: {
      findFirst: async () => rows.length ? { radacctid: rows.at(-1).radacctid } : null,
      findMany: async ({ where, take, select, orderBy }) => {
        reads.push({ take, orderBy });
        return rows.filter(s => s.acctstoptime === where.acctstoptime && where.nasipaddress.in.includes(s.nasipaddress)
          && s.radacctid > where.radacctid.gt && s.radacctid <= where.radacctid.lte)
          .slice(0, take).map(s => Object.fromEntries(Object.keys(select).map(k => [k, s[k]])));
      },
      updateMany: async ({ where, data }) => {
        writes.push(where);
        const matching = rows.filter(s => s.acctstoptime === where.acctstoptime && where.OR.some(pred =>
          Object.entries(pred).every(([key, value]) => s[key] === value)));
        matching.forEach(s => Object.assign(s, data));
        return { count: matching.length };
      },
    },
    pppoeUser: {
      findMany: async ({ where }) => where.username.in.filter(name => name !== 'orphan')
        .map(username => ({ username, connectionType: 'PPPOE', routerId: username === 'misassigned' ? 'two' : null })),
    },
    hotspotVoucher: { findMany: async () => [{ code: 'voucher' }] },
  };
  return { db, reads, writes };
}

test('pagination reaches stale sessions beyond the first 500, without polling per page', async () => {
  const rows = Array.from({ length: 551 }, (_, i) => row(i + 1));
  const { db, reads, writes } = fixture(rows);
  const active = new Set(rows.slice(0, 500).map(r => r.username));
  let calls = 0;
  const result = await reconcilePppoeSessions(db, [nas], async () => ++calls && active, clock);
  assert.equal(calls, 2);
  assert.deepEqual(reads.map(r => [r.take, r.orderBy.radacctid]), [[500, 'asc'], [500, 'asc']]);
  assert.equal(result.total, 551);
  assert.equal(result.synced, 500);
  assert.equal(result.closed, 51);
  assert.deepEqual(writes.map(w => w.OR.length), [50, 1]);
  assert.equal(rows[499].acctstoptime, null);
  assert.deepEqual(rows[550].acctstoptime, clock());
});

test('new starts, late starts on another NAS, racing updates and Stops never become cron closures', async () => {
  const rows = [row(1), row(2), row(3), row(4), row(5)];
  const { db, writes } = fixture(rows);
  let polls = 0;
  const result = await reconcilePppoeSessions(db, [nas, other], async () => {
    if (++polls === 1) {
      rows[0].acctupdatetime = clock();
      rows[1].acctinputoctets++;
      rows[2].acctstoptime = new Date('2026-01-01T11:59:30Z');
      rows.push(row(6, { acctstarttime: clock() }), row(7, { nasipaddress: other.addresses[0] }));
    }
    return new Set(polls === 2 ? ['u4'] : []);
  }, clock);
  assert.equal(result.closed, 1);
  assert.equal(result.deferred, 3);
  assert.equal(result.synced, 1);
  assert.equal(writes.length, 1);
  assert.deepEqual(rows.filter(r => r.acctterminatecause).map(r => r.username), ['u5']);
  assert.equal(rows[2].acctstoptime.getUTCSeconds(), 30);
});

test('grace period, missing timestamps, orphans, vouchers and mismatched owners stay untouched', async () => {
  const rows = [
    row(1, { acctstarttime: null }), row(2, { acctstarttime: clock() }), row(3, { acctupdatetime: clock() }),
    row(4, { username: 'orphan' }), row(5, { username: 'voucher' }), row(6, { username: 'misassigned' }),
  ];
  const { db, writes } = fixture(rows);
  const result = await reconcilePppoeSessions(db, [nas], async () => new Set(), clock);
  assert.equal(result.deferred, 3);
  assert.equal(result.orphaned, 1);
  assert.equal(result.closed, 0);
  assert.equal(writes.length, 0);
});

test('failure in either poll preserves that NAS while a healthy router can complete', async () => {
  for (const failAt of [1, 2]) {
    const rows = [row(1), row(2, { nasipaddress: other.addresses[0] })];
    const { db } = fixture(rows);
    let polls = 0;
    const pppoe = await reconcilePppoeSessions(db, [nas, other], async id => {
      if (id === nas.id && ++polls === failAt) throw Error('offline');
      return new Set();
    }, clock);
    assert.equal(rows[0].acctstoptime, null);
    assert.deepEqual(rows[1].acctstoptime, clock());
    assert.equal(pppoe.routersChecked, 1);
    assert.equal(pppoe.routersFailed, 1);
    assert.equal(pppoe.closed, 1);
    const { status, body } = sessionSyncResponse({ pppoe });
    assert.equal(status, 207);
    assert.equal(body.success, false);
    assert.equal(body.partial, true);
  }
});

function load(file, deps) {
  const source = readFileSync(new URL(file, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  });
  const exports = {};
  vm.runInNewContext(outputText, { exports, Date, Error, require: key => {
    assert.ok(Object.hasOwn(deps, key), key);
    return deps[key];
  } });
  return exports;
}

test('hotspot counts database effects, preserves prior work and surfaces per-card failures', async () => {
  let index = 0;
  const db = {
    hotspotVoucher: {
      updateMany: async () => ({ count: 2 }), count: async () => { throw Error('private database error'); },
      findMany: async () => ['a', 'b', 'c'].map(code => ({ code, expiresAt: clock(), profile: { name: 'A' } })),
    },
    radgroupreply: { updateMany: async () => {
      if (++index === 2) throw Error('private database error');
      return { count: index === 1 ? 0 : 1 };
    } },
  };
  const jobs = load('../src/server/cron/additional-jobs.ts', {
    '@/server/db/client': { prisma: db }, '@/lib/timezone': { nowWIB: clock },
    '@/server/services/radius/pppoe-session-sync': {}, '@/server/services/radius/target': {},
    '@/server/services/mikrotik/ppp-secret.service': {},
    '@/server/services/mikrotik/hotspot-voucher.service': { fetchAllVoucherStatusesFromMikrotik: async () => ({ results: [] }) },
    '@/server/services/radius/hotspot-sync.service': {
      syncVoucherStatusFromRadius: async () => ({ activated: 3, expired: 4, errors: [] }),
    },
  });
  const hotspot = await jobs.runHotspotSync();
  assert.equal(hotspot.activated, 3);
  assert.equal(hotspot.expired, 6);
  assert.equal(hotspot.timeoutUpdated, 1);
  assert.equal(hotspot.errors.length, 2);
  const { body, status } = sessionSyncResponse({ hotspot });
  assert.equal(status, 207);
  assert.equal(body.success, false);
  assert.doesNotMatch(JSON.stringify(body), /private database error/);
});

test('sync route rejects an unknown type and reports all-router failure even if the job resolves', async () => {
  const pppoe = emptyPppoeSync();
  let calls = 0;
  const { POST } = load('../src/app/api/sessions/sync/route.ts', {
    'next/server': { NextResponse: { json: (body, { status }) => ({ body, status }) } },
    '@/server/middleware/api-auth': { requireAnyPermission: async () => ({ authorized: true }) },
    '@/server/cron/additional-jobs': { runPppoeSessionSync: async () => { calls++; return pppoe; } },
    '@/server/services/radius/session-sync-response': { sessionSyncResponse },
  });
  const send = type => POST({ nextUrl: new URL('https://example.invalid/api/sessions/sync?type=' + type) });
  assert.equal((await send('oops')).status, 400);
  assert.equal(calls, 0);
  pppoe.routersFailed = 1;
  pppoe.errors.push('internal network error');
  const failed = await send('pppoe');
  assert.equal(failed.status, 502);
  assert.equal(failed.body.success, false);
  assert.equal(failed.body.partial, false);
  assert.doesNotMatch(JSON.stringify(failed), /internal network error/);
  pppoe.errors = [];
  pppoe.routersFailed = 0;
  pppoe.routersChecked = 1;
  const complete = await send('pppoe');
  assert.equal(complete.status, 200);
  assert.equal(complete.body.success, true);
});

test('both web controls distinguish complete, partial, legacy nested errors and failed synchronizations', async () => {
  class ApiError extends Error {}
  for (const type of ['pppoe', 'hotspot']) {
    const toasts = [];
    let resets = 0;
    const replies = [
      { success: true, partial: false, message: 'ok' },
      { success: false, partial: true, message: 'one router failed' },
      { success: true, result: { [type]: { errors: ['driver error'] } } },
      new ApiError('offline'),
    ];
    const { useSessionSync } = load('../../frontend/src/app/admin/sessions/useSessionSync.ts', {
      '@/components/cyberpunk/CyberToast': { useToast: () => ({ addToast: toast => toasts.push(toast) }) },
      '@/lib/api/client': { ApiError },
      '@/lib/api/hooks': {
        buildQueryKey: key => [key],
        useApiMutation: (url, options) => {
          assert.equal(url, '/api/sessions/sync?type=' + type);
          assert.equal(options.method, 'POST');
          return { mutateAsync: async () => {
            const reply = replies.shift();
            if (reply instanceof Error) throw reply;
            return reply;
          } };
        },
      },
    });
    const sync = useSessionSync(type, () => { resets++; });
    for (let i = 0; i < 4; i++) await sync.handleSync();
    assert.deepEqual(toasts.map(toast => toast.type), ['success', 'warning', 'warning', 'error']);
    assert.equal(resets, 1);
    assert.doesNotMatch(JSON.stringify(toasts), /driver error/);
  }
});
