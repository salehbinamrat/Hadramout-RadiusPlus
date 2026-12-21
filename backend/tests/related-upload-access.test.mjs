// Run the real policy and upload handlers with isolated DB, sessions and disk.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';
import path from 'node:path';
import sharp from 'sharp';
import ts from 'typescript';

const compiled = new Map();
function load(name, deps = {}) {
  if (!compiled.has(name)) {
    const source = readFileSync(new URL('../src/' + name + '.ts', import.meta.url), 'utf8');
    const output = ts.transpileModule(source, { compilerOptions: {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true,
    } });
    compiled.set(name, new vm.Script(output.outputText));
  }
  const exports = {};
  compiled.get(name).runInNewContext({
    exports, Buffer, Response, URL, crypto, process: { env: { NEXTAUTH_SECRET: 'fixture-key' } },
    require(id) {
      if (!Object.hasOwn(deps, id)) throw new Error('Unexpected dependency ' + id);
      return deps[id];
    },
  });
  return exports;
}
const claims = load('server/services/upload-claim', { 'node:crypto': crypto });
const tenant = load('server/auth/tenant-scope');
const depositScope = load('server/auth/agent-deposit-scope');
const receipt = load('server/services/receipt-upload', { 'server-only': {}, sharp });
const png = await sharp({ create: { width: 8, height: 6, channels: 3, background: '#234' } }).png().toBuffer();

function fixture() {
  const state = {
    actor: { id: 'staff', role: 'FINANCE', collectorRouterIds: ['A'], isActive: true },
    grants: new Set(), agent: 'agent1', tech: null, verified: true,
    payments: [], deposits: [], tickets: [], faces: [], files: [], credits: 0, ledger: 0, parsed: 0,
  };
  const allowed = (row, where) => !where.agent || where.agent.routerId.in.includes(row.agent.routerId);
  const db = {
    $transaction: async fn => Array.isArray(fn) ? Promise.all(fn) : fn(db),
    $queryRaw: async () => [{ id: state.agent, name: 'Agent', isActive: true }],
    adminUser: { findUnique: async () => ({ userPermissions: [], ...(state.atWrite ?? state.actor) }) },
    rolePermission: { findMany: async () => [...state.grants].map(key => ({ permission: { key, isActive: true } })) },
    customerSession: { findFirst: async ({ where }) => state.verified && where.verified && where.expiresAt.gt &&
      where.token.toLowerCase() === 'user' ? { userId: 'customer1', token: 'user' } : null },
    manualPayment: { findMany: async () => state.payments },
    employee: { findMany: async () => state.faces },
    ticket: { findMany: async () => state.tickets },
    agentDeposit: {
      findMany: async ({ where }) => state.deposits.filter(row => allowed(row, where)),
      create: async ({ data }) => {
        const row = { ...data, agent: { name: 'Agent', routerId: 'A' } };
        state.deposits.push(row);
        return row;
      },
      findFirst: async ({ where }) => state.deposits.find(row =>
        allowed(row, where) && (!where.id || where.id === row.id) &&
        (!where.OR || where.OR.some(clause => Object.entries(clause).every(([k, v]) => row[k] === v)))),
      updateMany: async ({ where, data }) => {
        const row = state.deposits.find(row => allowed(row, where) && where.id === row.id &&
          where.receiptImage === row.receiptImage && where.status === row.status);
        if (!row) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      },
    },
    agent: { update: async ({ data }) => ({ balance: state.credits += data.balance.increment }) },
    transactionCategory: { findFirst: async () => ({ id: 'income' }) },
    transaction: { create: async ({ data }) => { state.ledger += data.amount; } },
  };
  const deps = {
    'server-only': {}, 'next/server': { NextResponse: Response }, path,
    '@/server/db/client': { prisma: db },
    '@/server/middleware/api-auth': { requirePermission: async key => state.grants.has(key)
      ? { authorized: true, userId: state.actor.id, session: {} } : { authorized: false, response: new Response(null, { status: 403 }) } },
    '@/server/auth/resolve-operator-scope': { resolveSessionOperatorScope: async () => tenant.buildOperatorScope(state.actor) },
    '@/server/auth/agent-portal': load('server/auth/agent-portal', {
      './portal-cookie': load('server/auth/portal-cookie'),
    }),
    '@/server/auth/agent-jwt': { verifyAgentToken: async (token,web) =>
      token === (web ? 'web' : 'agent') && state.agent ? { agentId: state.agent, binding: web ? binding : undefined } : null },
    '@/server/auth/technician-auth': { verifyTechnician: async () => state.tech },
    '@/server/auth/tenant-scope': tenant,
    '@/server/auth/agent-deposit-scope': depositScope,
    '@/lib/ticket-attachments': load('lib/ticket-attachments'),
    '@/lib/technician-ticket-read': load('lib/technician-ticket-read'),
    '@/server/middleware/rate-limit': { rateLimit: async () => false, RateLimitPresets: {} },
    '@/server/services/upload-claim': claims,
    '@/server/services/receipt-upload': receipt,
    '@/lib/upload-dir': { getUploadDir: dir => dir },
    'fs/promises': { writeFile: async (name, data, opts) => state.files.push({ name, data, opts }) },
    '@/lib/timezone': { nowWIB: () => new Date() },
    '@/server/services/notifications/admin-notification.service': { createAdminNotification: async () => {} },
    '@/server/services/agent-notification.service': { createAgentNotificationAndPush: async () => {} },
    '@/server/finance/yemen-payments': { normalizePaymentReference: value => value },
    '@/server/finance/payment-amount': load('server/finance/payment-amount'),
  };
  deps['@/server/finance/payment-review-scope'] = load('server/finance/payment-review-scope', deps);
  deps['@/server/middleware/agent-auth'] = load('server/middleware/agent-auth', deps);
  const { canReadRelatedUpload } = load('server/services/related-upload-access', deps);
  state.request = (token, body) => ({
    url: 'https://example.invalid/', headers: new Headers(token ? { authorization: 'Bearer ' + token } : {}),
    json: async () => body, formData: async () => { state.parsed++; return body; },
  });
  state.read = (file, token) => canReadRelatedUpload(state.request(token), file);
  state.portal = (file, headers = {}) => canReadRelatedUpload(new Request('https://example.invalid/', {
    headers: { cookie: 'hadramout_agent_session=web', 'sec-fetch-site': 'same-origin', 'x-hadramout-agent': binding, ...headers },
  }), file);
  state.route = route => load('app/api/' + route + '/route', deps);
  return state;
}

const binding = '11111111-2222-4333-8444-555555555555';
const proof = '/uploads/payment-proofs/proof.jpg';
const ticket = '/uploads/tickets/photo.png';

test('receipt owner requires verified exact token, matching invoice and one exact reference', async () => {
  const f = fixture();
  const payment = { userId: 'customer1', invoice: { userId: 'customer1' },
    user: { id: 'customer1', areaId: 'west', routerId: 'A' }, receiptImage: proof };
  assert.equal(await f.read(proof, 'user'), false);
  f.payments = [payment];
  assert.equal(await f.read(proof, 'user'), true);
  for (const token of ['User', 'unknown', 'agent', undefined]) assert.equal(await f.read(proof, token), false);
  f.verified = false;
  assert.equal(await f.read(proof, 'user'), false);
  f.verified = true;
  payment.invoice.userId = 'other';
  assert.equal(await f.read(proof, 'user'), false);
  payment.invoice.userId = 'customer1';
  assert.equal(await f.read(proof.toUpperCase().replace('/UPLOADS/PAYMENT-PROOFS/', '/uploads/payment-proofs/'), 'user'), false);
  f.deposits = [{ receiptImage: proof, agentId: 'agent1', paymentGateway: 'manual' }];
  assert.equal(await f.read(proof, 'user'), false);
  assert.equal(await f.read(proof, 'agent'), false);
});

test('branch move, disabled user, revoked permission and explicit foreign bearer deny staff reads', async () => {
  const f = fixture();
  const user = { id: 'owner', routerId: 'A', areaId: 'west' };
  f.payments = [{ userId: user.id, invoice: { userId: user.id }, receiptImage: proof, user }];
  f.actor.areaId = 'west';
  f.grants.add('invoices.view');
  assert.equal(await f.read(proof), true);
  assert.equal(await f.read(proof, 'invalid'), false);
  assert.equal(await f.read(proof, 'user'), false);
  user.routerId = 'B';
  assert.equal(await f.read(proof), false);
  user.routerId = 'A';
  user.areaId = 'east';
  assert.equal(await f.read(proof), false);
  user.areaId = 'west';
  f.actor.isActive = false;
  assert.equal(await f.read(proof), false);
  f.actor.isActive = true;
  f.grants.clear();
  assert.equal(await f.read(proof), false);
});

test('bound portal reads only its files even with an active staff session', async () => {
  const f = fixture();
  f.deposits = [{ receiptImage: proof, agentId: 'agent1', paymentGateway: 'manual' }];
  f.tickets = [{ attachments: JSON.stringify([ticket]), customerEmail: 'agent:agent1', customerId: null, messages: [] }];
  for (const file of [proof, ticket]) {
    assert.equal(await f.portal(file), true);
    assert.equal(await f.portal(file, { 'sec-fetch-site': 'cross-site' }), false);
    assert.equal(await f.portal(file, { 'x-hadramout-agent': binding.replace('1','2') }), false);
    assert.equal(await f.portal(file, { authorization: 'Bearer agent' }), false);
  }
  f.agent = 'agent2';
  assert.equal(await f.portal(proof), false);
  assert.equal(await f.portal(ticket), false);
});

test('ticket owner, internal messages, technician reassignment and agent separation', async () => {
  const f = fixture();
  const attachments = JSON.stringify([ticket]);
  const row = { attachments, customerId: 'customer1', customerEmail: 'agent:agent1',
    assignedToId: 'tech', assignedToType: 'TECHNICIAN', messages: [] };
  f.tickets = [row];
  assert.equal(await f.read(ticket, 'user'), true);
  assert.equal(await f.read(ticket, 'agent'), false);
  row.customerId = null;
  assert.equal(await f.read(ticket, 'user'), false);
  assert.equal(await f.read(ticket, 'agent'), true);
  row.attachments = null;
  row.messages = [{ isInternal: true, attachments }];
  assert.equal(await f.read(ticket, 'agent'), false);
  f.tech = { id: 'tech' };
  assert.equal(await f.read(ticket), true);
  row.assignedToId = 'other';
  assert.equal(await f.read(ticket), false);
  row.messages[0].isInternal = false;
  assert.equal(await f.read(ticket, 'agent'), true);
  row.messages[0].attachments = JSON.stringify([ticket + '.png']);
  assert.equal(await f.read(ticket, 'agent'), false);
  f.tickets.push({ ...row, attachments: ticket });
  assert.equal(await f.read(ticket, 'agent'), false);
});

test('employee reference requires exact active record and global permission, disabled attendance stays private', async () => {
  const f = fixture();
  const file = '/uploads/face-ref/2026-01/face.jpg';
  f.grants.add('attendance.view');
  f.faces = [{ faceRefPhoto: file }];
  assert.equal(await f.read(file), false);
  f.actor.role = 'SUPER_ADMIN';
  assert.equal(await f.read(file), true);
  assert.equal(await f.read(file, 'agent'), false);
  assert.equal(await f.read('/uploads/attendance/2026-01/face.jpg'), false);
  f.faces = [];
  assert.equal(await f.read(file), false);
});

function form(bytes) {
  const data = new FormData();
  data.set('file', new Blob([bytes]), 'original.jpg');
  return data;
}

test('proof upload, attachment, review and replay remain tied to the current agent and router', async () => {
  const f = fixture();
  const upload = f.route('upload/payment-proof').POST;
  const submit = f.route('agent/deposit/manual-request').POST;
  const review = f.route('admin/agent-deposits');
  assert.equal((await upload(f.request(null, form(png)))).status, 403);
  assert.equal((await upload(f.request('bad', form(png)))).status, 401);
  assert.equal(f.parsed, 0);
  assert.equal((await upload(f.request('agent', form(png.subarray(0, 20))))).status, 400);
  const res = await upload(f.request('agent', form(Buffer.concat([png, Buffer.from('secret-tail')]))));
  assert.equal(res.status, 200);
  const { url } = await res.json();
  assert.equal(f.files[0].opts.mode, 0o600);
  assert.equal(f.files[0].data.includes('secret-tail'), false);
  assert.match(url, /\.png$/);
  assert.equal(await f.read(url, 'agent'), false);
  const body = { amount: 10000, targetBankName: 'test', targetBankAccountNumber: '123',
    targetBankAccountName: 'to', senderAccountName: 'from', receiptImage: url };
  const send = () => submit(f.request('agent', body));
  f.agent = 'other';
  assert.equal((await send()).status, 400);
  f.agent = 'agent1';
  assert.equal((await send()).status, 200);
  assert.equal(await f.read(url, 'agent'), true);
  f.agent = 'other';
  assert.equal(await f.read(url, 'agent'), false);
  f.agent = 'agent1';
  f.grants.add('invoices.approve');
  const decide = action => review.PATCH(f.request(null, { depositId: f.deposits[0].id, action }));
  assert.equal(await f.read(url), true);
  f.deposits[0].agent.routerId = 'B';
  assert.equal(await f.read(url), false);
  assert.equal((await (await review.GET(f.request())).json()).deposits.length, 0);
  assert.equal((await decide('approve')).status, 404);
  f.deposits[0].agent.routerId = 'A';
  f.actor.areaId = 'area';
  assert.equal(await f.read(url), false);
  assert.equal((await decide('reject')).status, 403);
  f.actor.areaId = null;
  f.atWrite = { ...f.actor, collectorRouterIds: ['B'] };
  assert.equal((await decide('approve')).status, 409);
  assert.equal((await decide('reject')).status, 409);
  assert.equal(f.credits, 0);
  f.atWrite = { ...f.actor, userPermissions: [{ permission: { key: 'invoices.view', isActive: true } }] };
  assert.equal((await decide('approve')).status, 409);
  assert.equal(f.credits, 0);
  f.atWrite = f.actor;
  assert.equal((await decide('approve')).status, 200);
  assert.equal((await send()).status, 409);
  assert.equal((await decide('approve')).status, 400);
  assert.equal(f.credits, 10000);
  assert.equal(f.ledger, 10000);
  assert.equal(f.deposits.length, 1);
});

test('ticket upload claims cannot move between portals or users and PDFs never become receipts', async () => {
  const f = fixture();
  const pdf = Buffer.from('%PDF-1.5\nfixture\n%%EOF');
  const agent = f.route('agent/tickets/upload').POST;
  const customer = f.route('customer/tickets/upload').POST;
  assert.equal((await customer(f.request('User', form(png)))).status, 401);
  const result = await agent(f.request('agent', form(pdf)));
  const { url } = await result.json();
  assert.equal(claims.validUploadClaim(url, 'agent:agent1', 'tickets'), true);
  assert.equal(claims.validUploadClaim(url, 'agent:other', 'tickets'), false);
  assert.equal(claims.validUploadClaim(url, 'customer:customer1', 'tickets'), false);
  const own = await customer(f.request('user', form(png)));
  const { url: ownUrl } = await own.json();
  assert.equal(claims.validUploadClaim(ownUrl, 'customer:customer1', 'tickets'), true);
  const body = { subject: 'A', description: 'B', attachments: [ownUrl] };
  assert.equal((await f.route('agent/tickets').POST(f.request('agent', body))).status, 400);
  assert.equal((await f.route('upload/payment-proof').POST(f.request('agent', form(pdf)))).status, 400);
});

test('both legacy proof links disclose only an invoice id for an exact token', async () => {
  const row = { id: 'bill', amount: 1200, status: 'PENDING', paymentToken: 'unique-link',
    customerName: 'private', userId: 'private', receiptImage: 'private' };
  const deps = { 'server-only': {}, 'next/server': { NextResponse: Response },
    '@/server/db/client': { prisma: { invoice: { findUnique: async ({ where }) =>
      where.paymentToken.toLowerCase() === row.paymentToken ? row : null } } } };
  deps['@/server/finance/manual-payment-link'] = load('server/finance/manual-payment-link', deps);
  const query = load('app/api/pay/manual/route', deps).GET;
  const legacy = load('app/api/pay/[token]/route', deps).GET;
  const link = token => query({ url: 'https://example.invalid/?token=' + token });
  const path = token => legacy({}, { params: Promise.resolve({ token }) });
  for (const open of [link, path]) {
    row.status = 'PENDING';
    const result = await open(row.paymentToken);
    assert.match(result.headers.get('cache-control'), /no-store/);
    const invoice = { id: 'bill' };
    assert.deepEqual(await result.json(), open === link ? { success: true, data: { invoice } } : { success: true, invoice });
    assert.equal((await open('Unique-link')).status, 404);
    assert.equal((await open('bill')).status, 404);
    row.status = 'CANCELLED';
    assert.equal((await open(row.paymentToken)).status, 409);
    row.status = 'PAID';
    assert.equal((await open(row.paymentToken)).status, 400);
  }
  assert.equal((await link('unique-link&token=other')).status, 400);
});
