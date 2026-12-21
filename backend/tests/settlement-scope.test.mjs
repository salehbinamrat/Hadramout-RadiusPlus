import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import vm from 'node:vm';
import * as dates from '../src/server/collector-settlement-dates.ts';
import * as tenant from '../src/server/auth/tenant-scope.ts';

const day = '2026-02-02';
const paidAt = new Date(day + 'T10:00:00Z');
const before = new Date(day + 'T09:00:00Z');
const after = new Date(day + 'T11:00:00Z');
const load = (name, deps) => {
  const code = readFileSync(new URL('../src/' + name + '.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } });
  const exports = {};
  vm.runInNewContext(outputText, { exports, URL, Response, require: key => deps[key] });
  return exports;
};
const request = (body = {}, query = '') => ({ url: 'https://invalid.example/?' + query, json: async () => body });

function fixture() {
  const state = { global: false, notices: 0, writes: 0, admin: true, touches: 0 };
  const row = { id: 'inv', amount: 10, paidAt, paidById: 'collector', settlementConfirmedAt: null, settlementConfirmedById: null };
  const tx = {
    adminUser: {
      findUnique: async () => ({ id: 'staff', role: 'SUPER_ADMIN', isActive: state.admin }),
      findMany: async () => [{ id: 'collector', name: 'C', areaId: 'west', collectorRouterIds: ['A'] },
        { id: 'other', areaId: 'east', collectorRouterIds: ['A'] }, { id: 'third', areaId: 'west', collectorRouterIds: ['B'] }],
    },
    invoice: {
      findMany: async () => { state.touches++; return [row]; },
      updateMany: async ({ data }) => { state.writes++; Object.assign(row, data); return { count: 1 }; },
    },
    collectorSettlementConfirmation: { findMany: async () => [] },
    $transaction: async (action, opts) => { assert.equal(opts.isolationLevel, 'Serializable'); return action(tx); },
  };
  const deps = {
    'next/server': { NextResponse: Response }, '@/server/db/client': { prisma: tx },
    '@/server/auth/tenant-scope': tenant,
    '@/server/auth/resolve-operator-scope': { resolveSessionOperatorScope: async () =>
      tenant.buildOperatorScope({ id: 'staff', role: 'FINANCE', areaId: 'west', collectorRouterIds: ['A'] }) },
    '@/server/middleware/api-auth': {
      requireAnyPermission: async () => ({ authorized: true }),
      requirePermission: async (_, scope) => scope === 'global' && !state.global
        ? { authorized: false, response: new Response(null, { status: 403 }) } : { authorized: true, userId: 'staff' },
    },
    '@/lib/timezone': { startOfDayWIBtoUTC: () => before, endOfDayWIBtoUTC: () => after, formatWIB: () => day,
      refreshTimezoneFromDB: async () => {}, todayWIBStr: () => day },
    '@/server/collector-settlement-dates': dates,
    '@/server/services/collector-notification.service': { notifyCollectorsOfPayments: async () => { state.notices++; throw Error('offline'); } },
  };
  deps['@/server/services/settlement.service'] = load('server/services/settlement.service', deps);
  state.route = name => load('app/api/collector/' + name + '/route', deps);
  return state;
}

test('staff with a finance grant cannot view or modify global settlement records', async () => {
  const f = fixture();
  for (const path of ['setoran','setoran/unassigned','setoran/confirm','confirm-settlement','list']) {
    for (const action of Object.values(f.route(path))) assert.equal((await action(request())).status, 403);
  }
  assert.equal(f.touches, 0);
  const picker = await (await f.route('setoran/collectors').GET()).json();
  assert.deepEqual(picker.collectors, [{ id: 'collector', name: 'C' }]);
});

test('invalid and repeated administrative dates cannot default to today', () => {
  for (const q of ['date=2026-02-29', 'date=', 'from=' + day, 'from=' + day + '&to=' + day + '&date=' + day,
    'date=' + day + '&date=' + day, 'from=2026-01-01&to=2026-04-04']) {
    assert.equal(dates.settlementPeriod(new URLSearchParams(q), day), null);
  }
  assert.equal(dates.settlementPeriod(new URLSearchParams('from=2026-01-01&to=2026-04-03'), day).isRange, true);
});

test('replays and mixed batches cannot duplicate notices, change another day or confirm newer money', async () => {
  const f = fixture();
  f.global = true;
  const daily = f.route('confirm-settlement'), batch = f.route('setoran/confirm');
  const body = { collectorId: 'collector', date: day, expectedCount: 1, expectedAmount: 10 };
  assert.equal((await daily.POST(request({ ...body, date: '2026-02-30' }))).status, 400);
  assert.equal((await daily.POST(request({ ...body, expectedAmount: 30 }))).status, 409);
  assert.equal((await batch.POST(request({ invoiceIds: ['inv','missing'], confirm: true }))).status, 409);
  assert.equal((await batch.POST(request({ invoiceIds: ['inv'], confirm: true, expectedCount: 1, expectedAmount: 20 }))).status, 409);
  f.admin = false;
  assert.equal((await daily.POST(request(body))).status, 409);
  f.admin = true;
  assert.equal(f.writes, 0);
  for (const updated of [1,0]) assert.equal((await (await daily.POST(request(body))).json()).updated, updated);
  for (const updated of [1,0]) assert.equal((await (await daily.DELETE(request(null, new URLSearchParams(body)))).json()).updated, updated);
  assert.equal(f.notices, 2);
  assert.equal(f.writes, 2);
  const legacy = { confirmedBy: 'admin', confirmedAt: paidAt };
  assert.equal(dates.dayStamp([{ paidAt: before }], legacy), legacy);
  assert.equal(dates.dayStamp([{ paidAt: before }, { paidAt: after }], legacy), null);
});

test('former collector keeps their own total but no contact, bank note or identity after transfer', async () => {
  const db = {
    invoice: { findMany: async () => [{ id: 'bill', userId: 'subscriber', paymentMethod: 'transfer', amount: 100,
      paidAt, customerName: 'private-name', customerUsername: 'private-account', collectorProof: 'private-proof' }] },
    paymentProof: { findMany: async ({ where }) => {
      assert.equal(where.collectorId, 'collector');
      return [{ invoiceId: 'bill', status: 'rejected', rejectReason: 'private-note' }];
    } },
    collectorSettlementConfirmation: { findUnique: async () => null },
    pppoeUser: { findMany: async ({ where }) => where.areaId === 'west' ? [] : [{ id: 'subscriber', phone: 'private-phone' }] },
  };
  const { GET } = load('app/api/collector/my-settlements/route', {
    'next/server': { NextResponse: Response }, '@/server/db/client': { prisma: db },
    '@/server/auth/collector-auth': { verifyCollector: async () => ({ id: 'collector' }) },
    '@/server/auth/collector-scope': { getCollectorScope: async () => ({ areaId: 'west' }), scopeWhere: s => s },
    '@/server/collector-settlement-dates': dates,
    '@/lib/timezone': { startOfDayWIBtoUTC: () => before, endOfDayWIBtoUTC: () => after,
      refreshTimezoneFromDB: async () => {}, todayWIBStr: () => day },
  });
  const result = await (await GET(request())).json();
  assert.equal(result.summary.total_amount, 100);
  assert.doesNotMatch(JSON.stringify(result), /private-/);
});

test('D03 ledger writes retain the requested router for global and area-bound operators', async () => {
  let scope = tenant.buildOperatorScope({ id: 'manager', role: 'SUPER_ADMIN' });
  const reads = [], deletes = [];
  const { GET, DELETE, PUT } = load('app/api/keuangan/transactions/route', {
    'next/server': { NextResponse: Response },
    '@/lib/parse-body': await import('zod'),
    '@/server/middleware/api-auth': { requirePermission: async () => ({ authorized: true, session: {} }) },
    '@/server/auth/tenant-scope': tenant,
    '@/server/auth/resolve-operator-scope': { resolveSessionOperatorScope: async () => scope },
    '@/server/db/client': { prisma: { transaction: { findFirst: async ({ where }) => { reads.push(where); return null; } } } },
    '@/server/services/billing/list-window': await import('../src/server/services/billing/list-window.ts'),
    '@/server/services/billing/transaction-filter.service': { buildTransactionFilters: () => ({ list: { type: 'INCOME' } }) },
    '@/server/finance/invoice-ledger-guard': {
      deleteManualLedgerRows: async (_, where, expected) => {
        deletes.push([where.AND, expected]);
        return { count: 1 };
      },
    },
  });
  for (const area of [false, true]) {
    if (area) scope = tenant.buildOperatorScope({ id: 'staff', role: 'FINANCE', areaId: 'west', collectorRouterIds: ['A'] });
    const target = { pppoeUser: area ? { routerId: 'A', areaId: 'west' } : { routerId: 'A' } };
    const filter = request({}, 'routerId=A&filterDelete=true&type=INCOME&expectedCount=1');
    assert.equal((await DELETE(filter)).status, 409);
    assert.equal((await DELETE({ ...filter, headers: new Headers({ 'X-Ledger-Revision': 'a'.repeat(64) }) })).status, 200);
    assert.equal((await DELETE(request({}, 'routerId=A&ids=one,two'))).status, 200);
    assert.equal((await DELETE(request({}, 'routerId=A&id=one'))).status, 404);
    assert.equal((await PUT(request({ id: 'one', amount: 2 }, 'routerId=A'))).status, 404);
    assert.deepEqual(structuredClone(deletes.splice(0)), [
      [[target, { type: 'INCOME' }], 1], [[target, { id: { in: ['one', 'two'] } }], 2],
    ]);
    assert.deepEqual(structuredClone(reads.splice(0)), [{ id: 'one', ...target }, { id: 'one', ...target }]);
  }
  for (const action of [GET, PUT, DELETE]) {
    assert.equal((await action(request({ id: 'one' }, 'routerId=B&filterDelete=true'))).status, 403);
  }
  assert.equal(reads.length + deletes.length, 0);
});
