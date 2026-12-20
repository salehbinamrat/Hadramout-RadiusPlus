// Run real billing handlers with synthetic owner changes, no database or outbound calls.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import vm from 'node:vm';

const cache = new Map();
function load(name, deps) {
  if (!cache.has(name)) {
    const file = readFileSync(new URL('../src/' + name + '.ts', import.meta.url), 'utf8');
    const { outputText } = ts.transpileModule(file, { compilerOptions: {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
    } });
    cache.set(name, new vm.Script(outputText));
  }
  const exports = {};
  cache.get(name).runInNewContext({
    exports, URL, Response, Headers, require: key => {
      if (!Object.hasOwn(deps, key)) throw new Error('Unexpected dependency ' + key);
      return deps[key];
    },
  });
  return exports;
}

function customer() {
  const state = { owner: 'after', online: true, verified: true, present: true };
  const db = {
    customerSession: { findFirst: async ({ where }) => {
      if (!state.online) throw new Error('UNSAFE_DB_DIAGNOSTIC');
      if (where.token?.toLowerCase() !== 'session' || (!state.verified && where.verified)) return null;
      return { token: 'session', userId: 'after' };
    } },
    pppoeUser: { findUnique: async () => state.present ? { id: 'after' } : null },
    invoice: {
      findMany: async ({ select, where }) => {
        if (!state.readable) throw new Error('UNSAFE_DB_DIAGNOSTIC');
        const manual = select.manualPayments.where;
        const matched = !manual?.userId || manual.userId === state.owner;
        const proof = { userId: state.owner, status: 'APPROVED', accountName: 'private-sender',
          receiptImage: '/uploads/payments/receipt.jpg', bankName: 'private-bank', notes: 'private-notes' };
        return [{ userId: where.userId, id: 'invoice', invoiceNumber: '001', status: 'PAID', amount: 1500,
          createdAt: new Date(), dueDate: new Date(), payments: [], manualPayments: matched ? [proof] : [] }];
      },
      count: async ({ where }) => {
        state.filterOwner = where.OR[1].manualPayments.some.userId;
        return 1;
      },
    },
  };
  const deps = {
    'server-only': {}, 'next/server': { NextResponse: Response }, '@/server/db/client': { prisma: db },
    '@/server/finance/manual-receipt': {}, '@/server/finance/settle-invoice': { SettlementConflict: Error },
    '@/server/finance/payment-amount': {},
  };
  for (const name of ['auth/customer-session','finance/payment-source','finance/invoice-profile']) {
    deps['@/server/' + name] = load('server/' + name, deps);
  }
  state.request = (token = 'session') => ({ url: 'https://example.invalid/', headers: new Headers({ authorization: 'Bearer ' + token }) });
  state.session = deps['@/server/auth/customer-session'].getCustomerSessionFromRequest;
  state.open = (route, token) => load('app/api/customer/' + route + '/route', deps).GET(state.request(token));
  state.readable = true;
  return state;
}

for (const name of ['payments','payment-history']) {
  test(name + ' hides a previous invoice owner’s legacy receipt but preserves an owned one', async () => {
    const f = customer();
    const owned = await f.open(name);
    assert.equal(owned.status, 200);
    assert.match(await owned.text(), /private-sender/);
    f.owner = 'before';
    const moved = await f.open(name);
    assert.equal(moved.status, 200);
    assert.doesNotMatch(await moved.text(), /private-|receipt.jpg/);
    assert.match(moved.headers.get('cache-control'), /no-store/);
    if (name === 'payments') assert.equal(f.filterOwner, 'after');
  });
  test(name + ' uses a verified, exact bearer and never exposes a database diagnostic', async () => {
    const f = customer();
    assert.equal((await f.open(name, 'SESSION')).status, 401);
    f.verified = false;
    assert.equal((await f.open(name)).status, 401);
    f.verified = true;
    f.present = false;
    assert.equal((await f.open(name)).status, 401);
    f.present = true;
    f.readable = false;
    for (const online of [true, false]) {
      f.online = online;
      const failure = await f.open(name);
      assert.equal(failure.status, 500);
      assert.doesNotMatch(await failure.text(), /UNSAFE_DB_DIAGNOSTIC/);
    }
  });
}
test('a session pending verification cannot subscribe or unsubscribe to payment notifications', async () => {
  const f = customer();
  assert.equal((await f.session(f.request())).userId, 'after');
  f.verified = false;
  assert.equal(await f.session(f.request()), null);
});

test('manual decision requires both viewing and approval, and checks current overrides under lock', async () => {
  class SettlementConflict extends Error {
    constructor(message, status) { super(message); this.status = status; }
  }
  const owner = { id: 'staff', role: 'FINANCE', isActive: true, collectorRouterIds: ['west'] };
  const tenant = load('server/auth/tenant-scope', {});
  const grants = new Set(['invoices.view','invoices.edit']);
  const deny = { authorized: false, response: new Response(null, { status: 403 }) };
  const allow = { authorized: true, userId: owner.id, session: {} };
  const row = { userId: 'self', invoice: { userId: 'self' } };
  let roles = [], writes = 0;
  const db = {
    $transaction: async callback => callback(db),
    $queryRaw: async () => [],
    manualPayment: { findFirst: async () => row },
    adminUser: { findUnique: async () => ({ ...owner, userPermissions: roles }) },
  };
  const deps = {
    'next/server': { NextResponse: Response }, '@/server/db/client': { prisma: db },
    '@/server/middleware/api-auth': {
      requirePermission: async key => grants.has(key) ? allow : deny,
      checkPermission: async (id, key) => id === owner.id && grants.has(key) ? allow : deny,
    },
    '@/server/auth/tenant-scope': tenant,
    '@/server/auth/resolve-operator-scope': { resolveSessionOperatorScope: async () => tenant.buildOperatorScope(owner) },
    '@/server/finance/manual-receipt': { decideManualReceipt: async () => { writes++; return { state: 'replay' }; } },
    '@/server/finance/settle-invoice': { SettlementConflict },
    '@/lib/timezone': {},
  };
  for (const name of ['whatsapp','email','push-templates','admin-notification']) {
    deps['@/server/services/notifications/' + name + '.service'] = {};
  }
  deps['@/server/finance/payment-review-scope'] = load('server/finance/payment-review-scope', deps);
  const { PATCH } = load('app/api/manual-payments/[id]/route', deps);
  const review = () => PATCH({ json: async () => ({ action: 'APPROVE' }) }, { params: Promise.resolve({ id: 'one' }) });
  assert.equal((await review()).status, 403);
  grants.add('invoices.approve');
  grants.delete('invoices.view');
  assert.equal((await review()).status, 403);
  grants.add('invoices.view');
  row.invoice.userId = 'new';
  assert.equal((await review()).status, 404);
  row.invoice.userId = 'self';
  roles = [...grants].map(key => ({ permission: { key, isActive: key !== 'invoices.approve' } }));
  assert.equal((await review()).status, 403);
  assert.equal(writes, 0);
  roles = [...grants].map(key => ({ permission: { key, isActive: true } }));
  assert.equal((await review()).status, 200);
  assert.equal(writes, 1);
});
