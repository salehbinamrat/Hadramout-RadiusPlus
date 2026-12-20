import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

// Run the approval handler and its immediate activation path without a database or providers.
function load(file, deps, log) {
  const exports = {};
  const source = readFileSync(new URL('../src/' + file, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  });
  vm.runInNewContext(outputText, { exports, require: name => {
    if (!deps[name]) throw new Error('Unexpected import ' + name);
    return deps[name];
  }, console: { error: (...args) => log.push(args.map(String).join(' ')) } });
  return exports;
}

async function approve({ password, billed = false, failed = false, assigned = true, claimed = true, current = true, routerId = null } = {}) {
  const notices = [], log = [];
  let account, radius, nas;
  const prisma = {
    $transaction: fn => fn(prisma),
    company: { findFirst: () => ({ baseUrl: 'https://example.invalid' }) },
    registrationRequest: {
      updateMany: () => ({count: claimed ? 1 : 0}),
      findFirst: () => ({ status: 'PENDING', name: 'Fixture', phone: 'customer-phone', email: 'customer@example.invalid',
        profile: { id: 'plan', groupName: 'group', price: 5 } }),
      update: () => {},
    },
    pppoeUser: {
      findFirst: () => null,
      findUnique: ({ where }) => where.id && where.id === account?.id ? account : null,
      create: ({ data }) => {
        if (failed) throw new Error('ORM error with input ' + data.password);
        return account = data;
      },
      update: () => {},
    },
    radcheck: { findFirst: () => null, create: ({ data }) => { radius = data.value; nas = data.nas_identifier; } },
    radusergroup: { findFirst: () => null, create: () => {} },
    invoice: { create: ({ data }) => data },
  };
  const deps = {
    crypto,
    'next/server': { NextResponse: { json: (body, options) => ({ body, ...options }) } },
    '@/server/db/client': { prisma },
    '@/server/auth/registration-scope': { registrationScope: () => ({}), sameReviewer: () => current },
    '@/server/auth/tenant-scope': { canAccessPppoeRecord: () => assigned },
    '@/server/auth/resolve-operator-scope': { resolveSessionOperatorScope: () => ({isGlobal: true}) },
    '@/lib/utils': { genCustomerId: () => 'customer' },
    '@/lib/timezone': { nowWIB: () => new Date() },
    '@/server/middleware/api-auth': { requirePermission: key => ({ authorized: key === 'registrations.approve' }) },
    '@/server/services/referral.service': { generateUniqueReferralCode: () => 'code' },
    '@/server/services/billing/postpaid-isolir.service': { defaultPostpaidIsolirMode: () => 'DUE_DATE' },
    '@/server/services/billing/invoice.service': { generateInvoiceNumber: () => 'bill' },
    '@/server/services/billing/first-period-quote': { quoteFirstPeriod: () => ({ totalAmount: billed ? 5 : 0 }) },
    '@/server/services/billing/first-period': {},
    '@/server/services/notifications/whatsapp-templates.service': { sendAdminCreateUser: msg => notices.push(msg) },
    '@/server/services/notifications/email.service': { EmailService: { sendAdminCreateUser: msg => notices.push(msg) } },
  };
  deps['@/server/services/notifications/first-activation.service'] =
    load('server/services/notifications/first-activation.service.ts', deps, log);
  const { POST } = load('app/api/admin/registrations/[id]/approve/route.ts', deps, log);
  const response = await POST({ json: async () => ({ password, routerId }) }, { params: Promise.resolve({ id: 'new' }) });
  return { account, radius, notices, log, response, nas };
}

test('approval generates an independent password and passes it only to RADIUS and immediate customer channels', async () => {
  const { account, radius, notices, response } = await approve();
  assert.equal(response.body.success, true);
  assert.equal(response.headers['Cache-Control'], 'private, no-store');
  assert.notEqual(account.password, account.username);
  assert.match(account.password, /^[0-9a-f]{24}$/);
  assert.equal(account.password, radius);
  assert.equal(notices.length, 2);
  assert.equal(notices[0].customerPhone, account.phone);
  assert.equal(notices[1].email, account.email);
  assert.ok(notices.every(msg => msg.password === account.password));
  assert.equal(JSON.stringify(response).includes(account.password), false);
  assert.deepEqual(Object.keys(response.body.pppoeUser).sort(), ['id','status','subscriptionType','username']);
});

test('approval preserves explicit passwords, defers billed notifications and redacts provider errors', async () => {
  const password = 'fixture-only-password';
  const { response, notices, radius } = await approve({ password, billed: true });
  assert.equal(response.body.invoice.amount, 5);
  assert.equal(radius, password);
  assert.equal(notices.length, 0);
  const failed = await approve({ password, failed: true });
  assert.equal(failed.response.status, 500);
  assert.equal(JSON.stringify([response, failed.response, failed.log]).includes(password), false);
});

test('registration approval binds RADIUS to the destination and claims the decision before any writes', async () => {
  assert.equal((await approve({routerId:'branch'})).nas, 'branch');
  for (const [params, status] of [[{assigned:false},403], [{claimed:false},409], [{current:false},409]]) {
    const result = await approve(params);
    assert.equal(result.response.status, status);
    assert.equal(result.account, undefined);
    assert.equal(result.radius, undefined);
    assert.equal(result.notices.length, 0);
  }
});
