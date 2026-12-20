// Run from backend with a disposable local database after migration:
// V24_DISPOSABLE_DB=yes TEST_DATABASE_URL="$DATABASE_URL" pnpm exec vitest run --config tests/topup-request.lab.config.ts
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, afterAll, beforeAll, expect, test, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import sharp from 'sharp';
import { prisma as db } from '@/server/db/client';
import { notifyAdmins } from '@/server/services/notifications/event-notices.service';
import { buildOperatorScope } from '@/server/auth/tenant-scope';
import { postedLedgerWhere } from '@/server/finance/posted-ledger';
import { decideTopup } from '@/server/finance/review-topup';
import { GET as list } from '@/app/api/admin/topup-requests/route';
import { POST as approve } from '@/app/api/admin/topup-requests/[id]/approve/route';
import { POST as reject } from '@/app/api/admin/topup-requests/[id]/reject/route';
import { POST as submit } from '@/app/api/customer/topup-request/route';

const actor = crypto.randomUUID();
const legacyCategory = crypto.randomUUID();
const area = crypto.randomUUID();
const token = 'test-' + crypto.randomUUID();
const uid = crypto.randomUUID();
const account = { id: uid, username: uid, name: 'اختبار الشحن', password: crypto.randomUUID(), phone: '', areaId: area };
let allowed = true;
let uploads: string;
vi.mock('@/lib/upload-dir', () => ({ getUploadDir: () => uploads }));
let scope = buildOperatorScope({ id: actor, role: 'SUPER_ADMIN' });
vi.mock('server-only', () => ({}));
vi.mock('@/server/middleware/rate-limit', () => ({ rateLimit: () => null }));
vi.mock('@/server/middleware/api-auth', () => ({
  requirePermission: (permission: string) => allowed && permission === 'invoices.approve'
    ? { authorized: true, session: { user: { id: actor, role: scope.role } }, userId: actor }
    : { authorized: false, response: NextResponse.json({}, { status: 403 }) },
}));
vi.mock('@/server/auth/resolve-operator-scope', () => ({ resolveSessionOperatorScope: () => scope }));
vi.mock('@/server/services/notifications/event-notices.service', () => ({
  pushToCustomer: vi.fn(), notifyAdmins: vi.fn(),
}));

const url = 'http://localhost/api/customer/topup-request';
function send(amount = '10000', method = 'CASH', auth: string = token, proof?: File) {
  const body = new FormData();
  body.append('amount', amount);
  if (proof) body.append('proof', proof);
  body.append('paymentMethod', method);
  return submit(new NextRequest(url, { method: 'POST', headers: { Authorization: 'Bearer ' + auth }, body }));
}
async function create() {
  const res = await send();
  expect(res.status).toBe(200);
  const { transaction } = await res.json();
  expect(transaction).toMatchObject({ status: 'PENDING', amount: 10000 });
  return transaction.id as string;
}
const review = (id: string, action = approve) => action(new NextRequest(url, { method: 'POST' }), {
  params: Promise.resolve({ id }),
});
async function totals() {
  const user = await db.pppoeUser.findUniqueOrThrow({ where: { id: uid } });
  const payments = await db.payment.aggregate({
    where: { invoice: { userId: uid }, status: 'completed' }, _sum: { amount: true },
  });
  const entries = await db.transaction.aggregate({
    where: { type: 'INCOME', OR: [{ pppoeUserId: uid }, { notes: { contains: uid } }] }, _sum: { amount: true },
  });
  const requests = (await (await list()).json()).requests.filter((r: { user: { id: string } }) => r.user.id === uid);
  return { balance: user.balance, payments: payments._sum.amount || 0, ledger: entries._sum.amount || 0,
    requests: requests.map((r: { status: string }) => r.status).sort() };
}
let ready = false;
beforeAll(async () => {
  const database = new URL(process.env.DATABASE_URL || 'file:/');
  if (process.env.V24_DISPOSABLE_DB !== 'yes' || process.env.DATABASE_URL !== process.env.TEST_DATABASE_URL ||
      database.hostname !== '127.0.0.1' || database.search ||
      !['/phase5b_root', '/phase5b_b01', '/radiusplus_topup_lab'].includes(database.pathname)) {
    throw Error('Use a disposable local top-up lab');
  }
  uploads = await mkdtemp(join(tmpdir(), 'radiusplus-topup-'));
  ready = true;
  await db.pppoeArea.create({ data: { id: area, name: area } });
  await db.pppoeUser.create({ data: account });
  await db.customerSession.create({ data: { userId: uid, phone: '', token, verified: true, expiresAt: new Date(Date.now() + 600_000) } });
});
afterEach(async () => {
  allowed = true;
  scope = buildOperatorScope({ id: actor, role: 'SUPER_ADMIN' });
  if (ready) {
    const ids = (await db.invoice.findMany({ where: { userId: uid } })).map(row => row.id);
    await db.externalTask.deleteMany({ where: { entityType: 'invoice', entityId: { in: ids } } });
    await db.transaction.deleteMany({ where: { OR: [{ pppoeUserId: uid }, { notes: { contains: uid } }] } });
    await db.payment.deleteMany({ where: { invoiceId: { in: ids } } });
    await db.invoice.deleteMany({ where: { userId: uid } });
    await db.topupRequest.deleteMany({ where: { pppoeUserId: uid } });
    await db.pppoeUser.update({ where: { id: uid }, data: { balance: 0 } });
  }
});
afterAll(async () => {
  if (ready) {
    await rm(uploads, { recursive: true, force: true });
    await db.transactionCategory.deleteMany({ where: { id: legacyCategory } });
    await db.customerSession.deleteMany({ where: { userId: uid } });
    await db.pppoeUser.deleteMany({ where: { id: uid } });
    await db.pppoeArea.deleteMany({ where: { id: area } });
  }
  await db.$disconnect();
});

test('pending and rejected requests have no receipts, two approvals book one wallet credit, payment and income', async () => {
  const rejected = await create();
  const pending = await totals();
  expect((await review(rejected, reject)).status).toBe(200);
  const failed = await totals();
  const accepted = await create();
  const statuses = (await Promise.all([review(accepted), review(accepted)])).map(r => r.status).sort();
  const approved = await totals();
  console.log({ pending, failed, statuses, approved });
  expect(pending).toEqual({ balance: 0, payments: 0, ledger: 0, requests: ['PENDING'] });
  expect(failed).toEqual({ balance: 0, payments: 0, ledger: 0, requests: ['FAILED'] });
  expect(statuses).toEqual([200, 409]);
  expect(approved).toEqual({ balance: 10000, payments: 10000, ledger: 10000, requests: ['FAILED', 'SUCCESS'] });
  expect(await db.topupRequest.findUnique({ where: { id: accepted } })).toMatchObject({ decidedBy: actor, status: 'SUCCESS' });
  const bill = await db.invoice.findUniqueOrThrow({ where: { invoiceNumber: 'TOPUP-APPROVED-' + accepted } });
  expect(bill).toMatchObject({ userId: uid, status: 'PAID', amount: 10000, invoiceType: 'TOPUP' });
  expect(await db.externalTask.count({ where: { entityId: bill.id, operation: 'payment_topup' } })).toBe(1);
  expect(await db.transaction.findUnique({ where: { id: 'fin-' + accepted } })).toMatchObject({
    type: 'INCOME', reference: 'INV-' + bill.invoiceNumber, amount: 10000, pppoeUserId: uid, createdBy: actor,
  });
});

test('permission, live role and branch restrict the list and both decisions', async () => {
  const id = await create();
  allowed = false;
  for (const run of [list, () => review(id), () => review(id, reject)]) expect((await run()).status).toBe(403);
  allowed = true;
  for (const invalid of [
    { role: 'VIEWER', areaId: area }, { role: 'FINANCE' }, { role: 'SUPER_ADMIN', isActive: false },
  ]) {
    scope = buildOperatorScope({ id: actor, ...invalid });
    expect((await list()).status).toBe(403);
    expect((await review(id)).status).toBe(403);
    expect((await review(id, reject)).status).toBe(403);
  }
  scope = buildOperatorScope({ id: actor, role: 'FINANCE', areaId: 'other' });
  expect((await (await list()).json()).requests).toHaveLength(0);
  expect((await review(id)).status).toBe(403);
  expect((await review(id, reject)).status).toBe(403);
  scope = buildOperatorScope({ id: actor, role: 'FINANCE', areaId: area });
  expect(await totals()).toMatchObject({ balance: 0, payments: 0, ledger: 0, requests: ['PENDING'] });
  expect((await review(id, reject)).status).toBe(200);
  expect((await review(id)).status).toBe(409);
});

test('only one decision wins approval vs rejection, with no partial effects', async () => {
  const id = await create();
  const [a, b] = await Promise.all([review(id), review(id, reject)]);
  expect([a.status, b.status].sort()).toEqual([200, 409]);
  const credit = a.ok ? 10000 : 0;
  expect(await totals()).toEqual({
    balance: credit, payments: credit, ledger: credit, requests: [a.ok ? 'SUCCESS' : 'FAILED'],
  });
  expect((await review(id, reject)).status).toBe(409);
  expect((await review(id)).status).toBe(409);
});

test('rollback after settlement and a changed balance leave the request pending without receipts', async () => {
  const id = await create();
  await expect(db.$transaction(async tx => {
    await decideTopup(tx, id, scope, 'SUCCESS');
    throw Error('forced rollback');
  }, { isolationLevel: 'ReadCommitted' })).rejects.toThrow('forced rollback');
  expect(await totals()).toEqual({ balance: 0, payments: 0, ledger: 0, requests: ['PENDING'] });
  await db.pppoeUser.update({ where: { id: uid }, data: { balance: 2147483647 } });
  expect((await review(id)).status).toBe(409);
  expect((await send()).status).toBe(409);
  expect(await totals()).toEqual({ balance: 2147483647, payments: 0, ledger: 0, requests: ['PENDING'] });
  expect(await db.invoice.count({ where: { userId: uid } })).toBe(0);
});

test('customer validation and a mobile bank transfer with actual image bytes', async () => {
  expect((await send('10000', 'CASH', token.toUpperCase())).status).toBe(401);
  for (const amount of ['9999', '10000.9', '10000abc', '2147483648']) expect((await send(amount)).status).toBe(400);
  expect((await send('10000', 'TRANSFER')).status).toBe(400);
  const fake = new File(['not an image'], 'photo.jpg', { type: 'image/jpeg' });
  expect((await send('10000', 'TRANSFER', token, fake)).status).toBe(400);
  expect((await totals()).requests).toEqual([]);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const file = new File([png], 'phone.png', { type: 'application/octet-stream' });
  const res = await send('10000', 'تحويل بنكي', token, file);
  expect(res.status).toBe(200);
  const { transaction } = await res.json();
  const row = await db.topupRequest.findUniqueOrThrow({ where: { id: transaction.id } });
  expect(row.proofPath).toMatch(/^\/uploads\/topup-proofs\/topup-[\da-f-]+\.jpg$/);
  const bytes = await readFile(join(uploads, row.proofPath!.split('/').at(-1)!));
  expect(bytes.subarray(0, 3).toString('hex')).toBe('ffd8ff');
  expect((await review(row.id)).status).toBe(200);
  expect(await db.payment.findFirst({ where: { invoice: { userId: uid } } })).toMatchObject({
    status: 'completed', amount: 10000, method: 'manual_transfer',
  });
});

function submission(key?: string, fields: Record<string, string | File> = {}, auth: string = token) {
  const body = new FormData();
  for (const [name, value] of Object.entries({ amount: '10000', paymentMethod: 'CASH', ...fields })) {
    body.set(name, value);
  }
  const headers = new Headers({ Authorization: 'Bearer ' + auth });
  if (key !== undefined) headers.set('Idempotency-Key', key);
  return new NextRequest(url, { method: 'POST', body, headers });
}

async function accepted(request: NextRequest) {
  const response = await submit(request);
  expect(response.status).toBe(200);
  const result = await response.json();
  expect(result).toMatchObject({ success: true, transaction: { id: expect.any(String), amount: 10000 } });
  return result;
}

test('a lost reply and parallel sends book one request; retries return the final decision', async () => {
  const key = crypto.randomUUID();
  const request = submission(key);
  const retry = new NextRequest(request.clone());
  const first = await submit(request); // The customer never received the response body.
  expect(first.status).toBe(200);
  const { transaction: { id } } = await accepted(retry);
  expect((await first.json()).transaction.id).toBe(id);
  expect((await review(id)).status).toBe(200);
  expect(await accepted(submission(undefined, { requestId: key, paymentMethod: 'نقدي' })))
    .toMatchObject({ replayed: true, transaction: { id, status: 'SUCCESS' } });

  expect(await db.invoice.count({ where: { userId: uid } })).toBe(1);
  const next = crypto.randomUUID();
  const attempts = await Promise.all(Array.from({ length: 4 }, () => accepted(submission(undefined, { requestId: next }))));
  const other = attempts[0].transaction.id;
  expect(other).not.toBe(id);
  expect(attempts.every(r => r.transaction.id === other)).toBe(true);
  expect(attempts.filter(r => r.replayed)).toHaveLength(3);
  expect((await review(other, reject)).status).toBe(200);
  expect(await accepted(submission(next))).toMatchObject({ replayed: true, transaction: { id: other, status: 'FAILED' } });
  expect(await totals()).toEqual({ balance: 10000, payments: 10000, ledger: 10000, requests: ['FAILED', 'SUCCESS'] });
});

test('parallel transfer retries keep one proof and one alert; conflicting payloads cannot reuse the key', async () => {
  const key = crypto.randomUUID();
  const proof = async (color: string) => new File([new Uint8Array(await sharp({
    create: { width: 1, height: 1, channels: 3, background: color },
  }).png().toBuffer())], 'proof.png', { type: 'image/png' });
  const fields = { paymentMethod: 'TRANSFER', note: 'bank', proof: await proof('red') };
  const before = (await readdir(uploads)).length;
  vi.mocked(notifyAdmins).mockClear();
  const results = await Promise.all([accepted(submission(key, fields)), accepted(submission(key, { ...fields, note: ' bank ' }))]);
  expect(results[0].transaction.id).toBe(results[1].transaction.id);
  const changes: Record<string, string | File>[] = [
    { amount: '10001' }, { paymentMethod: 'WALLET' }, { note: 'changed' }, { proof: await proof('blue') },
  ];
  for (const change of changes) {
    expect((await submit(submission(key, { ...fields, ...change }))).status).toBe(409);
  }
  expect((await totals()).requests).toEqual(['PENDING']);
  expect(await readdir(uploads)).toHaveLength(before + 1);
  expect(notifyAdmins).toHaveBeenCalledTimes(1);
});

test('committed proofs skip encoding, including prior fingerprints and only pending unkeyed receipts', async () => {
  const key = crypto.randomUUID();
  const bytes = new Uint8Array(await sharp({
    create: { width: 4, height: 4, channels: 3, background: 'red' },
  }).png().toBuffer());
  const fields = { paymentMethod: 'TRANSFER', note: ' bank ', proof: new File([bytes], 'original.png') };
  const renamed = { ...fields, note: 'bank', proof: new File([bytes], 'other.png', { type: 'image/png' }) };
  const before = (await readdir(uploads)).length;
  vi.mocked(notifyAdmins).mockClear();
  const encode = vi.spyOn(sharp.prototype, 'toBuffer');
  try {
    const { transaction: { id } } = await accepted(submission(key, fields));
    const digest = (input: string | Uint8Array) => createHash('sha256').update(input).digest('hex');
    expect(await db.topupRequest.findUniqueOrThrow({ where: { id } })).toMatchObject({
      requestKey: digest(JSON.stringify([uid, key])),
      requestHash: digest(JSON.stringify([10000, 'TRANSFER', 'bank', digest(bytes)])),
    });
    expect(await accepted(submission(key, renamed))).toMatchObject({ replayed: true, transaction: { id } });
    expect((await review(id)).status).toBe(200);
    expect(await accepted(submission(key, renamed)))
      .toMatchObject({ replayed: true, transaction: { id, status: 'SUCCESS' } });
    expect(encode).toHaveBeenCalledTimes(1);

    const legacy = await accepted(submission(undefined, fields));
    expect(legacy.replayed).toBe(false);
    expect(await accepted(submission(undefined, renamed)))
      .toMatchObject({ replayed: true, transaction: { id: legacy.transaction.id } });
    expect(encode).toHaveBeenCalledTimes(2);
    expect((await review(legacy.transaction.id, reject)).status).toBe(200);
    const next = await accepted(submission(undefined, fields));
    expect(next.replayed).toBe(false);
    expect(next.transaction.id).not.toBe(legacy.transaction.id);
    expect(encode).toHaveBeenCalledTimes(3);
    expect(await readdir(uploads)).toHaveLength(before + 3);
    expect(notifyAdmins).toHaveBeenCalledTimes(3);
    expect(await totals()).toEqual({ balance: 10000, payments: 10000, ledger: 10000,
      requests: ['FAILED', 'PENDING', 'SUCCESS'] });
  } finally {
    encode.mockRestore();
  }
});

test('malformed or ambiguous keys fail before creating a request', async () => {
  const key = crypto.randomUUID();
  for (const bad of ['short'.repeat(3), 'a'.repeat(97), key + '.', key + ' a']) {
    expect((await submit(submission(bad))).status).toBe(400);
    expect((await submit(submission(undefined, { requestId: bad }))).status).toBe(400);
  }
  expect((await submit(submission(key, { requestId: crypto.randomUUID() }))).status).toBe(400);
  const duplicate = submission(key);
  duplicate.headers.append('Idempotency-Key', crypto.randomUUID());
  expect((await submit(duplicate)).status).toBe(400);
  const body = await submission(undefined, { requestId: key }).formData();
  body.append('requestId', crypto.randomUUID());
  expect((await submit(new NextRequest(url, { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body }))).status).toBe(400);
  expect((await totals()).requests).toEqual([]);
});

test('distinct keys allow equal payments; the same key is independent per customer', async () => {
  const key = 'A_b-'.repeat(4);
  const first = await accepted(submission(key, { requestId: key }));
  const second = await accepted(submission('x'.repeat(96)));
  expect(second.transaction.id).not.toBe(first.transaction.id);
  expect((await totals()).requests).toEqual(['PENDING', 'PENDING']);
  for (const item of [first, second]) expect((await review(item.transaction.id)).status).toBe(200);
  expect(await totals()).toEqual({ balance: 20000, payments: 20000, ledger: 20000, requests: ['SUCCESS', 'SUCCESS'] });
  expect(await db.invoice.count({ where: { userId: uid } })).toBe(2);
  const id = crypto.randomUUID();
  const auth = 'test-' + crypto.randomUUID();
  await db.pppoeUser.create({ data: { ...account, id, username: id } });
  try {
    await db.customerSession.create({ data: { userId: id, phone: '', token: auth, verified: true, expiresAt: new Date(Date.now() + 600_000) } });
    const other = await accepted(submission(key, {}, auth));
    expect(other.transaction.id).not.toBe(first.transaction.id);
    expect(await db.topupRequest.findUniqueOrThrow({ where: { id: other.transaction.id } })).toMatchObject({ pppoeUserId: id });
  } finally {
    await db.topupRequest.deleteMany({ where: { pppoeUserId: id } });
    await db.customerSession.deleteMany({ where: { userId: id } });
    await db.pppoeUser.delete({ where: { id } });
  }
});

test('a settled receipt remains available at the wallet ceiling but new credits are refused', async () => {
  const key = crypto.randomUUID();
  await db.pppoeUser.update({ where: { id: uid }, data: { balance: 2147483647 - 10000 } });
  const { transaction: { id } } = await accepted(submission(key));
  expect((await review(id)).status).toBe(200);
  expect(await accepted(submission(key))).toMatchObject({ replayed: true, transaction: { id, status: 'SUCCESS' } });
  expect((await submit(submission(crypto.randomUUID()))).status).toBe(409);
  expect(await totals()).toEqual({ balance: 2147483647, payments: 10000, ledger: 10000, requests: ['SUCCESS'] });
});

test('unkeyed clients reuse an identical pending request only until it is decided', async () => {
  const [a, b] = await Promise.all([create(), create()]);
  expect(a).toBe(b);
  expect((await review(a)).status).toBe(200);
  expect(await create()).not.toBe(a);
  expect(await totals()).toEqual({ balance: 10000, payments: 10000, ledger: 10000, requests: ['PENDING', 'SUCCESS'] });
});

async function legacy() {
  const cat = await db.transactionCategory.upsert({
    where: { name: 'DEPOSIT_REQUEST' }, update: {},
    create: { id: legacyCategory, name: 'DEPOSIT_REQUEST', type: 'INCOME' },
  });
  const id = 'txn-' + crypto.randomUUID();
  const notes = JSON.stringify({
    status: 'PENDING', pppoeUserId: uid, pppoeUsername: account.username, requestedBy: account.name, paymentMethod: 'CASH',
  });
  const entry = { id, notes, createdBy: uid, categoryId: cat.id, amount: 10000, description: uid,
    reference: `TOPUP-${uid}-${Date.now()}`, type: 'INCOME' } as const;
  await db.transaction.create({ data: entry });
  return entry;
}

test('legacy pending request stays reviewable and posts once without accepting other records', async () => {
  const entry = await legacy();
  const garbage = { ...entry, id: 'txn-' + crypto.randomUUID(), notes: '{' + uid };
  const foreign = { ...entry, id: 'txn-' + crypto.randomUUID(), reference: 'INV-' + crypto.randomUUID() };
  const posted = { ...entry, id: 'fin-' + crypto.randomUUID(), reference: 'TOPUP-APPROVED-' + crypto.randomUUID(),
    notes: JSON.stringify({ source: 'topup_request_approval', pppoeUserId: uid }) };
  await db.transaction.createMany({ data: [garbage, foreign, posted] });
  expect((await totals()).requests).toEqual(['PENDING']);
  for (const item of [garbage, foreign, posted]) {
    expect((await review(item.id)).status).toBe(404);
    expect((await review(item.id, reject)).status).toBe(404);
  }
  scope = buildOperatorScope({ id: actor, role: 'FINANCE', areaId: 'other' });
  expect((await totals()).requests).toEqual([]);
  expect((await review(entry.id)).status).toBe(403);
  scope = buildOperatorScope({ id: actor, role: 'FINANCE', areaId: area });
  const calls = await Promise.all([review(entry.id), review(entry.id)]);
  expect(calls.map(r => r.status).sort()).toEqual([200, 409]);
  expect(await totals()).toMatchObject({ balance: 10000, payments: 10000, requests: ['SUCCESS'] });
  const ledger = await db.transaction.findMany({
    where: { AND: [postedLedgerWhere(), { notes: { contains: uid } }] }, select: { id: true },
  });
  expect(ledger.map(row => row.id).sort()).toEqual([posted.id, 'fin-' + entry.id].sort());
});

test('a conflicting prior receipt never authorizes more credit or a silent rejection', async () => {
  const entry = await legacy();
  await db.transaction.create({ data: { ...entry, id: 'fin-' + entry.id, reference: 'TOPUP-APPROVED-' + entry.id } });
  expect((await review(entry.id)).status).toBe(409);
  expect((await review(entry.id, reject)).status).toBe(409);
  expect(await totals()).toMatchObject({ balance: 0, payments: 0 });
  expect(await db.transaction.findUnique({ where: { id: entry.id } })).toEqual(expect.objectContaining(entry));
});
