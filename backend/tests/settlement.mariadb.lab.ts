/** Opt-in, on a disposable local MariaDB with the current Prisma schema.
 * Real HTTP handlers, database transactions and constraints. No external I/O. */
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { prisma as db } from '@/server/db/client';
import { POST as collect } from '@/app/api/collector/mark-paid/route';
import { PUT as review } from '@/app/api/admin/payment-proofs/[id]/verify/route';
import { POST as settleOpen } from '@/app/api/pppoe/users/[id]/mark-paid/route';
import { DELETE as remove, PUT as edit } from '@/app/api/invoices/route';

vi.mock('server-only', () => ({}));
vi.mock('@/server/auth/collector-auth', () => ({ verifyCollector: () => ({ id: 'lab-collector' }) }));
vi.mock('@/server/auth/collector-scope', () => ({ getCollectorScope: () => ({}), inScope: () => true }));
vi.mock('@/server/auth/resolve-operator-scope', () => ({ resolveSessionOperatorScope: () => ({ isGlobal: true, isDenied: false, role: 'SUPER_ADMIN', userId: 'lab' }) }));
vi.mock('@/server/middleware/api-auth', () => {
  const auth = () => ({ authorized: true, userId: 'lab', session: { user: { role: 'SUPER_ADMIN' } } });
  return { requirePermission: auth, checkAuth: auth };
});
vi.mock('@/server/services/collector-notification.service', () => ({
  fmtRupiah: String, notifyCollector: vi.fn(), notifyCollectorsCustomerPaid: vi.fn(),
}));
vi.mock('@/server/services/notifications/dispatcher.service', () => ({ NotificationService: { notifyPaymentReceived: vi.fn() } }));
vi.mock('@/server/services/notifications/whatsapp-templates.service', () => ({ sendPaymentSuccess: vi.fn() }));
vi.mock('@/server/services/notifications/first-activation.service', () => ({ notifyFirstActivation: vi.fn() }));
vi.mock('@/server/services/notifications/push-templates.service', () => ({ sendPushToUser: async () => {}, pushInvoiceCreated: vi.fn() }));
vi.mock('@/server/services/notifications/email.service', () => ({ EmailService: {} }));
vi.mock('@/server/services/ont-removal-task.service', () => ({ cancelPendingOntTasksForPaidUser: async () => {} }));
vi.mock('@/server/services/radius/coa-handler.service', () => ({ disconnectPPPoEUser: vi.fn() }));
vi.mock('@/server/services/mikrotik/ppp-secret.service', () => ({ shouldManagePppSecretForSuspend: () => false }));

const endpoint = 'http://localhost/api/invoices';
const request = (body: object, method = 'POST') => new NextRequest(endpoint, { method, body: JSON.stringify(body) });
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const pay = (invoiceId: string, paymentMethod = 'transfer') =>
  collect(request({ invoiceId, paymentMethod, collectorProof: paymentMethod === 'transfer' ? image : undefined }));
const decide = (id: string, action: 'approve' | 'reject') => review(request({ action, rejectReason: 'lab' }, 'PUT'), params(id));
const removeIds = (...ids: string[]) => remove(new NextRequest(endpoint + '?ids=' + ids.join(','), { method: 'DELETE' }));
const expiry = new Date('2038-02-01T00:00:00.000Z');
const run = crypto.randomUUID();
const profileId = 'old-' + run;
const next = 'new-' + run;
beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL || 'file:/');
  if (process.env.RADIUSPLUS_SETTLEMENT_LAB !== '1' || !['localhost','127.0.0.1'].includes(url.hostname)
    || url.pathname !== '/radiusplus_settlement_lab' || url.searchParams.has('host')) throw Error('Disposable local lab required');
  await db.transactionCategory.upsert({ where: { id: 'cat-income-pppoe' }, create: { id: 'cat-income-pppoe', name: 'سداد الاشتراكات', type: 'INCOME' }, update: {} });
  for (const id of [profileId, next]) await db.pppoeProfile.create({ data: {
    id, name: id, groupName: id, price: 1200, downloadSpeed: 2, uploadSpeed: 1,
  } });
});
afterAll(() => db.$disconnect());

async function fixture(upgrade = false) {
  const id = crypto.randomUUID();
  await db.pppoeUser.create({ data: {
    id, profileId, username: id, name: id, password: 'fixture', phone: '', subscriptionType: 'PREPAID',
    createdAt: new Date('2020-01-01'), expiredAt: expiry,
  } });
  await db.invoice.create({ data: {
    id, invoiceNumber: id, userId: id, customerUsername: id, amount: 1320, baseAmount: 1200, dueDate: expiry, status: 'OVERDUE',
    ...(upgrade ? { invoiceType: 'ADDON', additionalFees: { items: [{ metadata: { type: 'package_change', oldPackageId: profileId, newPackageId: next } }] } } : {}),
  } });
  return id;
}
const proofFor = (invoiceId: string) => db.paymentProof.findFirstOrThrow({ where: { invoiceId, status: 'pending' } });
const subscriber = (id: string) => db.pppoeUser.findUniqueOrThrow({ where: { id } });
const bill = (id: string) => db.invoice.findUniqueOrThrow({ where: { id } });
async function receipts(invoiceId: string, count: number) {
  expect(await db.payment.count({ where: { invoiceId, status: 'completed', amount: 1320 } })).toBe(count);
  expect(await db.transaction.count({ where: { reference: 'INV-' + invoiceId, type: 'INCOME', amount: 1320 } })).toBe(count);
}

test('submission and rejection preserve overdue status, service and balance, cash retry settles once', async () => {
  const id = await fixture();
  await db.pppoeUser.update({ where: { id }, data: { status: 'isolated' } });
  const submission = await pay(id);
  expect(submission.status).toBe(202);
  expect(await submission.json()).toMatchObject({ invoiceId: id, status: 'pending', paid: false, proofStatus: 'pending', replay: false });
  const proof = await proofFor(id);
  expect((await bill(id)).status).toBe('OVERDUE');
  expect(await subscriber(id)).toMatchObject({ expiredAt: expiry, status: 'isolated' });
  await receipts(id, 0);
  expect((await pay(id, 'cash')).status).toBe(409);
  expect((await decide(proof.id, 'reject')).ok).toBe(true);
  expect((await bill(id)).status).toBe('OVERDUE');
  await receipts(id, 0);
  const cash = await pay(id, 'cash');
  expect(cash.status).toBe(200);
  expect(await cash.json()).toMatchObject({ invoiceId: id, status: 'paid', paid: true });
  expect((await subscriber(id)).expiredAt!.getTime()).toBeGreaterThan(expiry.getTime());
  expect(await (await decide(proof.id, 'reject')).json()).toMatchObject({ success: true, replay: true });
  expect(await db.externalTask.count({ where: { entityType: 'invoice', entityId: id, operation: 'payment_activate' } })).toBe(1);
  await receipts(id, 1);
});

test('two submissions and two approvals cause one proof and one package change without renewal', async () => {
  const id = await fixture(true);
  const submissions = await Promise.all([pay(id), pay(id)]);
  expect(submissions.map(r => r.status)).toEqual([202, 202]);
  expect((await Promise.all(submissions.map(r => r.json()))).map(r => r.replay).sort()).toEqual([false, true]);
  expect(await db.paymentProof.count({ where: { invoiceId: id } })).toBe(1);
  const proof = await proofFor(id);
  expect((await subscriber(id)).profileId).toBe(profileId);
  const approvals = await Promise.all([decide(proof.id, 'approve'), decide(proof.id, 'approve')]);
  expect(approvals.map(r => r.status)).toEqual([200, 200]);
  expect((await Promise.all(approvals.map(r => r.json()))).map(r => r.replay).sort()).toEqual([false, true]);
  expect(await db.externalTask.count({ where: { entityType: 'invoice', entityId: id, operation: 'payment_activate' } })).toBe(1);
  expect(await subscriber(id)).toMatchObject({ profileId: next, expiredAt: expiry, snapshotMonthlyPrice: 1200 });
  expect(await bill(id)).toMatchObject({ status: 'PAID', paidById: 'lab-collector', paymentMethod: 'transfer' });
  await receipts(id, 1);
});

test('paid invoices cannot be deleted singly, mixed with open bills or reopened', async () => {
  const id = await fixture();
  const open = await fixture();
  expect((await pay(id, 'cash')).ok).toBe(true);
  expect((await removeIds(id, open)).status).toBe(409);
  expect((await removeIds(id)).status).toBe(409);
  expect((await edit(request({ id, status: 'PENDING' }, 'PUT'))).status).toBe(400);
  await receipts(id, 1);
  expect((await removeIds(open)).status).toBe(409);
  expect((await bill(open)).status).toBe('OVERDUE');
});

test('bulk payment completes the pending receipt and records every invoice exactly once', async () => {
  const id = await fixture();
  const other = crypto.randomUUID();
  await db.invoice.create({ data: { id: other, invoiceNumber: other, amount: 1320, userId: id, dueDate: expiry } });
  await db.payment.create({ data: { id, invoiceId: id, amount: 1320, method: 'gateway', status: 'pending' } });
  const out = await settleOpen(request({}), params(id));
  expect(out.ok).toBe(true);
  await receipts(id, 1);
  await receipts(other, 1);
  expect((await settleOpen(request({}), params(id))).ok).toBe(false);
});

test('a live gateway attempt on the second bill rolls back the entire bulk payment', async () => {
  const id = await fixture();
  const other = crypto.randomUUID();
  await db.invoice.create({ data: {
    id: other, invoiceNumber: other, amount: 1320, userId: id, dueDate: new Date(expiry.getTime() + 86400000),
  } });
  await db.paymentAttempt.create({ data: { invoiceId: other, orderId: other, amount: 1320, gateway: 'lab' } });
  expect((await settleOpen(request({}), params(id))).status).toBe(409);
  expect((await pay(other)).status).toBe(409);
  expect((await bill(id)).status).toBe('OVERDUE');
  expect((await bill(other)).status).toBe('PENDING');
  expect((await subscriber(id)).expiredAt).toEqual(expiry);
  expect(await db.externalTask.count({ where: { entityType: 'invoice', entityId: { in: [id, other] } } })).toBe(0);
  await receipts(id, 0);
  await receipts(other, 0);
});

test('changed amount, conflicting bulk settlement and changed bill type cannot commit a partial approval', async () => {
  const id = await fixture();
  expect((await pay(id)).status).toBe(202);
  const proof = await proofFor(id);
  expect((await settleOpen(request({}), params(id))).status).toBe(409);
  expect((await edit(request({ id, status: 'PAID' }, 'PUT'))).status).toBe(409);
  expect((await removeIds(id)).status).toBe(409);
  await db.invoice.update({ where: { id }, data: { amount: 1500 } });
  expect((await decide(proof.id, 'approve')).status).toBe(409);
  await db.invoice.update({ where: { id }, data: {
    amount: 1320, invoiceType: 'ADDON', additionalFees: { items: [{ metadata: { type: 'package_upgrade', newPackageId: next } }] },
  } });
  expect((await decide(proof.id, 'approve')).status).toBe(409);
  expect((await proofFor(id)).id).toBe(proof.id);
  expect((await bill(id)).status).toBe('OVERDUE');
  expect((await subscriber(id)).expiredAt).toEqual(expiry);
  await receipts(id, 0);
});

test('missing target profile rolls back the transfer approval even with an unchanged bill', async () => {
  const id = await fixture(true);
  await db.invoice.update({ where: { id }, data: {
    additionalFees: { items: [{ metadata: { type: 'package_upgrade', newPackageId: 'absent-' + run } }] },
  } });
  expect((await pay(id)).status).toBe(202);
  const proof = await proofFor(id);
  expect((await decide(proof.id, 'approve')).status).toBe(409);
  expect((await proofFor(id)).id).toBe(proof.id);
  expect((await bill(id)).status).toBe('OVERDUE');
  expect(await subscriber(id)).toMatchObject({ profileId, expiredAt: expiry });
  await receipts(id, 0);
});

test('a different channel that paid while a proof was pending is never reversed by review', async () => {
  const id = await fixture();
  expect((await pay(id)).status).toBe(202);
  const proof = await proofFor(id);
  await db.invoice.update({ where: { id }, data: { status: 'PAID', paidAt: new Date() } });
  await db.payment.create({ data: { id, invoiceId: id, amount: 1320, method: 'gateway', status: 'completed' } });
  expect((await decide(proof.id, 'approve')).status).toBe(409);
  expect((await decide(proof.id, 'reject')).ok).toBe(true);
  expect((await bill(id)).status).toBe('PAID');
  expect(await db.payment.count({ where: { invoiceId: id, method: 'gateway' } })).toBe(1);
});

test('legacy paid proof requires reconciliation before reversal and is never extended twice', async () => {
  const id = await fixture();
  await db.invoice.update({ where: { id }, data: {
    status: 'PAID', paidById: 'lab-collector', paidAt: new Date(), collectorProof: 'legacy', paymentMethod: 'transfer',
  } });
  const proof = await db.paymentProof.create({ data: {
    invoiceId: id, username: id, amount: 1320, proofImage: 'legacy', collectorId: 'lab-collector',
  } });
  expect((await decide(proof.id, 'reject')).status).toBe(409);
  expect((await decide(proof.id, 'approve')).status).toBe(409);
  expect((await proofFor(id)).id).toBe(proof.id);
  await receipts(id, 0);
  expect((await subscriber(id)).expiredAt).toEqual(expiry);
  expect((await bill(id)).status).toBe('PAID');
});

test('administrator and collector apply the same package, amount, validity and ledger entry', async () => {
  const admin = await fixture(true);
  const cash = await fixture(true);
  expect((await edit(request({ id: admin, status: 'PAID' }, 'PUT'))).ok).toBe(true);
  expect((await pay(cash, 'cash')).ok).toBe(true);
  for (const id of [admin, cash]) {
    expect(await subscriber(id)).toMatchObject({ profileId: next, expiredAt: expiry, snapshotMonthlyPrice: 1200 });
    await receipts(id, 1);
  }
});

test('invalid methods, missing proof and cancelled bills never settle', async () => {
  const id = await fixture();
  expect((await pay(id, 'invalid')).status).toBe(400);
  expect((await collect(request({ invoiceId: id, paymentMethod: 'transfer' }))).status).toBe(400);
  await db.invoice.update({ where: { id }, data: { status: 'CANCELLED' } });
  expect((await pay(id, 'cash')).status).toBe(409);
  expect((await pay(id)).status).toBe(409);
  await receipts(id, 0);
});

test('concurrent approval and rejection result in exactly one durable decision', async () => {
  const id = await fixture();
  await pay(id);
  const proof = await proofFor(id);
  const results = await Promise.all([decide(proof.id, 'approve'), decide(proof.id, 'reject')]);
  expect(results.map(r => r.status).sort()).toEqual([200, 409]);
  const approved = results[0].ok;
  expect((await db.paymentProof.findUniqueOrThrow({ where: { id: proof.id } })).status).toBe(approved ? 'approved' : 'rejected');
  expect((await bill(id)).status).toBe(approved ? 'PAID' : 'OVERDUE');
  await receipts(id, approved ? 1 : 0);
});

test('conflicting ledger amount rolls back the claim, receipt, approval and subscription', async () => {
  const id = await fixture();
  await pay(id);
  const proof = await proofFor(id);
  await db.transaction.create({ data: {
    id, reference: id, description: 'historical reference', amount: 100, categoryId: 'cat-income-pppoe', type: 'INCOME',
  } });
  expect((await decide(proof.id, 'approve')).status).toBe(409);
  expect((await proofFor(id)).id).toBe(proof.id);
  expect((await bill(id)).status).toBe('OVERDUE');
  expect((await subscriber(id)).expiredAt).toEqual(expiry);
  await receipts(id, 0);
});

test('dashboard keeps the authorized directory and scopes payments, stats and time series to one router', async () => {
  const { GET: stats } = await import('@/app/api/dashboard/stats/route');
  const { GET: activity } = await import('@/app/api/dashboard/payment-activity/route');
  const { GET: revenue } = await import('@/app/api/dashboard/revenue-trend/route');
  const a = await fixture();
  const b = await fixture();
  for (const id of [a, b]) {
    const ip = id === a ? '192.0.2.15' : '192.0.2.16';
    await db.router.create({ data: { id, name: id, shortname: id, ipAddress: ip, nasname: ip, secret: 'fixture-' + run } });
    await db.pppoeUser.update({ where: { id }, data: { routerId: id } });
    expect((await pay(id, 'cash')).ok).toBe(true);
  }
  const req = new NextRequest('http://localhost/api/dashboard/stats?days=7&routerId=' + a);
  const result = await (await stats(req)).json();
  expect(result.routers.map((row: { id: string }) => row.id)).toEqual(expect.arrayContaining([a, b]));
  expect(result.stats).toMatchObject({ invoiceRevenue: 1320, totalPppoeUsers: 1 });
  // Both fixtures use RADIUS. No local-router poll is required for this scope.
  expect(result.quality).toMatchObject({ unavailable: [], incompleteRouters: 0 });
  expect(result.selectedRouterId).toBe(a);
  expect((await (await activity(req)).json()).activities).toEqual([expect.objectContaining({ id: a, methodLabel: 'collector' })]);
  const chart = await (await revenue(req)).json();
  expect(chart.series).toHaveLength(7);
  expect(chart.totals).toMatchObject({ income: 1320, previousIncome: 0 });
  expect(chart.series[6]).toMatchObject({ income: 1320, previousIncome: 0 });
});
