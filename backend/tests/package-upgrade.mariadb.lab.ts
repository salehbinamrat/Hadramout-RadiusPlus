// Run only after migrations on a disposable local DB.
// pnpm exec vitest run --config tests/package-upgrade.lab.config.ts
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { prisma as db } from '@/server/db/client';
import { GET as catalogue } from '@/app/api/public/profiles/route';
import { GET as gateways } from '@/app/api/public/payment-gateways/route';
import { POST as change } from '@/app/api/customer/upgrade-package/route';
import { POST as online } from '@/app/api/customer/upgrade/route';
import { POST as direct } from '@/app/api/customer/topup-direct/route';
import { POST as regenerate } from '@/app/api/customer/invoice/regenerate-payment/route';
import { POST as pay } from '@/app/api/payment/create/route';
import { GET as methods } from '@/app/api/customer/payment-methods/route';
import { GET as checkout } from '@/app/api/invoices/by-token/[token]/route';
import { GET as print } from '@/app/api/invoices/[id]/pdf/route';
import { POST as manualPayment } from '@/app/api/customer/invoices/[id]/manual-payment/route';
import { GET as history } from '@/app/api/customer/invoices/route';
import { PUT as edit } from '@/app/api/pppoe/profiles/route';
import { packagePrice, profileTaxRate } from '@/server/finance/package-price';

const pushed = vi.hoisted(() => vi.fn(async () => ({ sent: 1, failed: 0 })));
vi.mock('server-only', () => ({}));
vi.mock('@/server/middleware/rate-limit', () => ({ rateLimit: () => null, RateLimitPresets: { strict: {} } }));
vi.mock('@/server/middleware/api-auth', () => ({
  requirePermission: (key: string) => ({ authorized: key === 'customers.edit' }),
}));
vi.mock('@/server/auth/collector-auth', () => ({ verifyCollector: () => null }));
vi.mock('@/server/services/mikrotik/rate-limit', () => ({}));
vi.mock('@/server/cache/redis', () => ({ invalidateKey: vi.fn(), CACHE_KEYS: { profiles: 'profiles' } }));
vi.mock('@/server/services/fcm-push.service', () => ({ sendFcmToAdmins: async () => null }));
vi.mock('@/server/services/push-notification.service', () => ({ sendWebPushToUser: pushed }));
vi.mock('@/server/services/payment/midtrans.service', () => ({}));
vi.mock('@/server/services/payment/xendit.service', () => ({}));
vi.mock('@/server/services/payment/tripay.service', () => ({}));
vi.mock('@/server/services/payment/duitku.service', () => ({}));
vi.mock('@/server/services/payment/qris-own.service', () => ({}));

const userId = crypto.randomUUID(), token = crypto.randomUUID();
const profileId = crypto.randomUUID(), packageId = crypto.randomUUID();
const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
const request = (data?: object) => new NextRequest('http://localhost/', {
  headers, method: data ? 'POST' : 'GET', body: data && JSON.stringify(data),
});
const lookup = async (id: string) => {
  const res = await history(new NextRequest('http://localhost/?invoiceId=' + id, { headers }));
  return (await res.json()).data.invoices[0];
};
let ready = false;
beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL || 'file:/');
  if (process.env.TEST_DATABASE_URL !== process.env.DATABASE_URL || url.protocol !== 'mysql:' ||
      url.hostname !== '127.0.0.1' || url.searchParams.has('host') ||
      !['/phase5b_b04', '/radiusplus_upgrade_lab'].includes(url.pathname)) {
    throw Error('Disposable local package-upgrade lab required');
  }
  ready = true;
  for (const id of [profileId, packageId]) {
    await db.pppoeProfile.create({ data: { id, name: id, groupName: id, price: 1000, downloadSpeed: 4, uploadSpeed: 2 } });
  }
  await db.pppoeUser.create({ data: {
    id: userId, username: userId, name: userId, phone: '', password: crypto.randomUUID(), profileId, status: 'active',
  } });
  await db.customerSession.create({ data: { userId, phone: '', token, verified: true, expiresAt: new Date(Date.now() + 600000) } });
});

afterAll(async () => {
  if (ready) {
    await db.paymentGateway.deleteMany({ where: { id: { startsWith: userId } } });
    await db.notification.deleteMany({ where: { message: { contains: userId } } });
    await db.activityLog.deleteMany({ where: { userId } });
    await db.manualPayment.deleteMany({ where: { userId } });
    await db.paymentAttempt.deleteMany({ where: { invoice: { userId } } });
    await db.invoice.deleteMany({ where: { userId } });
    await db.customerSession.deleteMany({ where: { userId } });
    await db.pppoeUser.deleteMany({ where: { id: userId } });
    await db.pppoeProfile.deleteMany({ where: { id: { in: [profileId, packageId] } } });
  }
  await db.$disconnect();
});

test.each([
  [5000, false, 11, 5000], [5000, true, 0, 5000], [5000, true, 10, 5500],
  [5004, true, 10, 5504], [5005, true, 10, 5506], [25, true, 14, 29],
] as const)('base %i, tax enabled %s at %i percent gives %i everywhere', async (price, ppnActive, ppnRate, total) => {
  const update = await edit(request({ id: packageId, price, ppnActive, ppnRate: String(ppnRate) }));
  expect(update.status).toBe(200);
  const rate = ppnActive ? ppnRate : 0;
  const item = (await (await catalogue()).json()).profiles.find((p: { id: string }) => p.id === packageId);
  expect(item).toMatchObject({ price, ppnRate: rate, displayPrice: total, taxAmount: total - price });
  const result = await change(request({ packageId, ...(ppnActive && { expectedAmount: item.displayPrice }) }));
  expect(result.status).toBe(200);
  const { invoice } = await result.json();
  expect(invoice).toMatchObject({ amount: total, baseAmount: price, taxRate: rate, taxAmount: total - price });
  const bill = await db.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
  expect(bill).toMatchObject({ amount: total, baseAmount: price, issuedProfilePrice: price, issuedProfileId: packageId });
  expect(Number(bill.taxRate)).toBe(rate);
  const pdf = await print(request(), { params: Promise.resolve({ id: invoice.id }) });
  expect((await pdf.json()).data).toMatchObject({ subtotal: price, total, tax: { taxRate: rate, taxAmount: total - price } });
  expect(await lookup(invoice.id)).toMatchObject({
    amount: total, profileName: packageId, paymentLink: invoice.paymentLink, canSubmitProof: true, canPayOnline: false,
  });
  const message = total.toLocaleString('en-US');
  expect(pushed).toHaveBeenLastCalledWith(userId, expect.objectContaining({ body: expect.stringContaining(message) }));
  expect(await db.notification.count({ where: { AND: [
    { message: { contains: userId } }, { message: { contains: '(' + message + ' ر.ي)' } },
  ] } })).toBeGreaterThan(0);
  const log = await db.activityLog.findFirstOrThrow({ where: { userId, metadata: { contains: bill.id } } });
  expect(JSON.parse(log.metadata!).amount).toBe(total);
});

test('stale quote, invalid rate, overflow and inactive subscriber never create a new invoice', async () => {
  const count = await db.invoice.count({ where: { userId } });
  expect(profileTaxRate(0)).toBe(0);
  expect(profileTaxRate(undefined)).toBe(11);
  for (const ppnRate of [101, -1, '10.5', '11abc', '']) {
    expect((await edit(request({ id: packageId, ppnRate }))).status).toBe(400);
  }
  expect(packagePrice({ price: 2147483647, ppnRate: 1, ppnActive: true })).toBeNull();
  expect((await change(request({ packageId, expectedAmount: 999 }))).status).toBe(409);
  await db.pppoeUser.update({ where: { id: userId }, data: { status: 'expired' } });
  expect((await change(request({ packageId }))).status).toBe(409);
  await db.pppoeUser.update({ where: { id: userId }, data: { status: 'active' } });
  expect(await db.invoice.count({ where: { userId } })).toBe(count);
});

test('no supported checkout, including legacy active rows, still permits manual proof and existing checkout resumption', async () => {
  await db.pppoeProfile.update({ where: { id: packageId }, data: { price: 5000, ppnActive: true, ppnRate: 10 } });
  const { invoice } = await (await change(request({ packageId }))).json();
  const count = await db.invoice.count({ where: { userId } });
  const bill = await db.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
  expect((await (await gateways()).json()).gateways).toEqual([]);
  const providers = ['qris_own', 'midtrans', 'xendit', 'duitku', 'tripay', 'kuraimi', 'unsupported'];
  for (const provider of providers) {
    await db.paymentGateway.create({ data: { id: userId + provider, provider, name: provider, isActive: true } });
  }
  const directory = await (await gateways()).json();
  expect(directory.gateways).toEqual([]);
  expect(directory.yemenProviders).toContainEqual(expect.objectContaining({ code: 'kuraimi' }));
  const page = await checkout(request(), { params: Promise.resolve({ token: bill.paymentToken! }) });
  expect(await page.json()).toMatchObject({ paymentGateways: [], invoice: { amount: 5500, profileName: packageId } });
  for (const gateway of providers) {
    const payment = { invoiceId: bill.id, paymentToken: bill.paymentToken, gateway };
    expect((await online(request({ gateway, newProfileId: packageId }))).status).toBe(400);
    expect((await regenerate(request(payment))).status).toBe(400);
    expect((await direct(request({ gateway, amount: 10000 }))).status).toBe(
      ['kuraimi', 'unsupported'].includes(gateway) ? 422 : 400,
    );
    expect((await pay(request(payment))).status).toBe(400);
    expect((await methods(new NextRequest('http://localhost/?gateway=' + gateway + '&amount=5500'))).status).toBe(400);
  }
  expect(await db.invoice.count({ where: { userId } })).toBe(count);
  expect(await db.paymentAttempt.count({ where: { invoiceId: bill.id } })).toBe(0);
  expect(await lookup(bill.id)).toMatchObject({ canPayOnline: false, canSubmitProof: true });
  const paymentUrl = 'https://example.invalid/old';
  await db.paymentAttempt.create({ data: {
    invoiceId: bill.id, orderId: crypto.randomUUID(), amount: bill.amount, gateway: 'lab', status: 'PENDING', paymentUrl,
  } });
  expect(await lookup(bill.id)).toMatchObject({ canPayOnline: true, canSubmitProof: false, paymentLink: paymentUrl });
});

test('manual transfer accepts the invoice total only and leaves approval pending', async () => {
  await db.pppoeProfile.update({ where: { id: packageId }, data: { price: 5000, ppnActive: true, ppnRate: 10 } });
  const { invoice } = await (await change(request({ packageId, expectedAmount: 5500 }))).json();
  const submit = (amount: string) => {
    const body = new FormData();
    body.set('expectedAmount', amount);
    body.set('bankName', 'Lab');
    body.set('accountName', 'Lab');
    return manualPayment(new NextRequest('http://localhost/', {
      method: 'POST', headers: { Authorization: headers.Authorization }, body,
    }), { params: Promise.resolve({ id: invoice.id }) });
  };
  expect((await submit('5000')).status).toBe(409);
  expect((await submit('5500.0')).status).toBe(200);
  expect(await lookup(invoice.id)).toMatchObject({
    amount: 5500, canPayOnline: false, canSubmitProof: false, transferPending: true, paymentLink: null,
  });
  expect((await submit('5500')).status).toBe(409);
  expect(await db.manualPayment.count({ where: { invoiceId: invoice.id, amount: 5500, status: 'PENDING' } })).toBe(1);
  expect((await db.pppoeUser.findUniqueOrThrow({ where: { id: userId } })).profileId).toBe(profileId);
});
