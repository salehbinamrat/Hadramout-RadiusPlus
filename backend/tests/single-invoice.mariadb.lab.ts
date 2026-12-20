// Run with the other isolated finance cases via scripts/phase5b-finance-lab.sh b01.
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import { prisma as db } from '@/server/db/client';
import { buildOperatorScope } from '@/server/auth/tenant-scope';
import { pushInvoiceCreated } from '@/server/services/notifications/push-templates.service';
import { sendInvoiceReminder } from '@/server/services/notifications/whatsapp-templates.service';
import { POST } from '@/app/api/invoices/generate/route';

const actor = crypto.randomUUID();
const areaId = crypto.randomUUID();
const profileId = crypto.randomUUID();
const ids = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
const [userId, peer] = ids;
const branch = { id: actor, role: 'FINANCE', areaId };
let scope = buildOperatorScope(branch);
let allowed = true;
let ready = false;
const metrics = vi.hoisted(() => ({ queries: 0 }));
vi.mock('server-only', () => ({}));
vi.mock('@/server/db/client', async () => {
  const { PrismaClient } = await import('@prisma/client');
  const prisma = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] });
  prisma.$on('query', () => { metrics.queries++; });
  return { prisma };
});
vi.mock('@/server/middleware/api-auth', () => ({
  requirePermission: (key: string) => allowed && key === 'invoices.create'
    ? { authorized: true, session: { user: { id: actor, role: scope.role } }, userId: actor }
    : { authorized: false, response: NextResponse.json({}, { status: 403 }) },
}));
vi.mock('@/server/auth/resolve-operator-scope', () => ({ resolveSessionOperatorScope: () => scope }));
vi.mock('@/server/services/notifications/push-templates.service', () => ({ pushInvoiceCreated: vi.fn() }));
vi.mock('@/server/services/notifications/whatsapp-templates.service', () => ({ sendInvoiceReminder: vi.fn() }));

const targetMonth = '2028-02';
const single = { scope: 'single', targetMonth, userId };
const preview = { userId, targetMonth, preview: true };
const issue = (previewToken: string) => ({ userId, targetMonth, previewToken, skipExisting: true, sendWa: false });
const post = (body: unknown) => POST(new NextRequest('http://localhost/api/invoices/generate', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
}));
const invoiceWhere = { userId: { in: ids } };
const noWrites = async () => {
  expect(await db.invoice.count({ where: invoiceWhere })).toBe(0);
  expect(pushInvoiceCreated).not.toHaveBeenCalled();
  expect(sendInvoiceReminder).not.toHaveBeenCalled();
};
async function quote() {
  const res = await post(preview);
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body).toMatchObject({ success: true, preview: {
    userId, username: userId, name: 'مشترك 1', profileName: profileId, targetMonth,
    amount: 9900, dueDate: '2028-02-29T20:59:59.999Z', token: expect.stringMatching(/^[a-f0-9]{64}$/),
  } });
  await noWrites();
  return issue(body.preview.token);
}

beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL || 'file:/');
  if (process.env.V24_DISPOSABLE_DB !== 'yes' || process.env.DATABASE_URL !== process.env.TEST_DATABASE_URL ||
      url.hostname !== '127.0.0.1' || url.protocol !== 'mysql:' || url.search ||
      !['/phase5b_root', '/phase5b_b01', '/radiusplus_topup_lab'].includes(url.pathname)) {
    throw Error('Use a disposable local invoice lab');
  }
  ready = true;
  await db.pppoeArea.create({ data: { id: areaId, name: areaId } });
  await db.pppoeProfile.create({ data: {
    id: profileId, name: profileId, groupName: profileId, downloadSpeed: 1, uploadSpeed: 1,
    price: 50000, ppnActive: true, ppnRate: 10,
  } });
});
beforeEach(async () => {
  allowed = true;
  scope = buildOperatorScope(branch);
  vi.clearAllMocks();
  await db.pppoeUser.createMany({ data: ids.map((id, i) => ({
    id, username: id, password: crypto.randomUUID(), phone: 'test', name: 'مشترك ' + (i + 1),
    areaId, profileId, billingDay: 31, snapshotMonthlyPrice: 10000, discount: 1000,
  })) });
});
afterEach(async () => {
  if (!ready) return;
  await db.invoice.deleteMany({ where: invoiceWhere });
  await db.pppoeUser.deleteMany({ where: { id: { in: ids } } });
});
afterAll(async () => {
  if (ready) {
    await db.pppoeProfile.deleteMany({ where: { id: profileId } });
    await db.pppoeArea.deleteMany({ where: { id: areaId } });
  }
  await db.$disconnect();
});

test('one confirmed recipient, one bill and one push even if two confirmations race', async () => {
  const body = await quote();
  const attempts = await Promise.all([post(body), post(body)]);
  expect(attempts.map(r => r.status).sort()).toEqual([200, 409]);
  expect(await attempts.find(r => r.ok)!.json()).toMatchObject({ success: true, generated: 1, errors: [] });
  expect((await post(body)).status).toBe(409);
  const bills = await db.invoice.findMany({ where: invoiceWhere });
  expect(bills[0]?.taxRate?.toNumber()).toBe(10);
  expect(bills).toMatchObject([{
    userId, amount: 9900, issuedProfilePrice: 10000, baseAmount: 9000,
    status: 'PENDING', invoiceType: 'MONTHLY', dueDate: new Date('2028-02-29T20:59:59.999Z'),
  }]);
  expect(pushInvoiceCreated).toHaveBeenCalledTimes(1);
  expect(pushInvoiceCreated).toHaveBeenCalledWith(userId, expect.objectContaining({ amount: 9900 }));
  expect(sendInvoiceReminder).not.toHaveBeenCalled();
});

test('ambiguous or malformed requests never become a batch or create a bill', async () => {
  for (const invalid of [
    { ...single, userId: { in: ids } }, { ...single, userId: [userId] }, { ...single, userId: ' ' },
    { scope: 'single', targetMonth }, { ...single, scope: 'all' }, { scope: 'all', targetMonth, preview: true },
    { ...single, preview: true }, { ...single, previewToken: 'a'.repeat(64) },
    { ...preview, preview: 'true' }, { userId, targetMonth, previewToken: '' }, { userId, targetMonth },
    { ...preview, userId: { in: ids } }, { preview: true, targetMonth },
    { scope: 'all', userIds: [userId], targetMonth }, { ...preview, amount: 99 }, null, [],
    ...['1999-12', '2101-01', '2026-00', '2026-13', '2026-1', [targetMonth]].map(value => ({ ...single, targetMonth: value })),
  ]) {
    expect((await post(invalid)).status, JSON.stringify(invalid)).toBe(400);
  }
  await noWrites();
});

test('both steps enforce the current permission, area and router intersection', async () => {
  const body = await quote();
  allowed = false;
  for (const req of [preview, body]) expect((await post(req)).status).toBe(403);
  allowed = true;
  scope = buildOperatorScope({ ...branch, isActive: false });
  for (const req of [preview, body]) expect((await post(req)).status).toBe(403);
  for (const operator of [{ ...branch, areaId: 'other' }, { ...branch, collectorRouterIds: ['other'] }]) {
    scope = buildOperatorScope(operator);
    for (const req of [preview, body]) expect((await post(req)).status).toBe(404);
  }
  await noWrites();
});

test('removed or inactive recipients cannot be replaced with an eligible peer', async () => {
  const body = await quote();
  await db.pppoeUser.update({ where: { id: userId }, data: { status: 'inactive' } });
  for (const req of [preview, body]) expect((await post(req)).status).toBe(404);
  await db.pppoeUser.delete({ where: { id: userId } });
  for (const req of [preview, body]) expect((await post(req)).status).toBe(404);
  await noWrites();
});

test('confirmation binds identity, month and agreed price and prevents unsafe options', async () => {
  const body = await quote();
  for (const change of [{ userId: peer }, { targetMonth: '2028-03' }]) {
    expect((await post({ ...body, ...change })).status).toBe(409);
  }
  for (const change of [{ skipExisting: false }, { sendWa: true }, { preview: true }, { scope: 'all' }]) {
    expect((await post({ ...body, ...change })).status).toBe(400);
  }
  await db.pppoeUser.update({ where: { id: userId }, data: { snapshotMonthlyPrice: 12000 } });
  expect((await post(body)).status).toBe(409);
  await noWrites();
});

test('the legacy single request still bills exactly one eligible recipient and skips an existing cycle', async () => {
  expect(await (await post(single)).json()).toMatchObject({ success: true, generated: 1 });
  expect(await (await post(single)).json()).toMatchObject({ success: true, generated: 0, skipped: 1 });
  expect(await db.invoice.findMany({ where: invoiceWhere, select: { userId: true } })).toEqual([{ userId }]);
});

test('prepaid service paid past the selected month is not yet billable', async () => {
  await db.pppoeUser.update({ where: { id: userId }, data: {
    subscriptionType: 'PREPAID', expiredAt: new Date('2028-02-29T21:00:00.000Z'), // March 1 in Aden
  } });
  expect((await post(preview)).status).toBe(409);
  await noWrites();
});

test('a prepaid catch-up follows the expiry month and cannot rebill that cycle', async () => {
  await db.pppoeUser.update({ where: { id: userId }, data: {
    status: 'isolated', subscriptionType: 'PREPAID', expiredAt: new Date('2028-01-18T12:00:00.000Z'),
  } });
  const dueDate = '2028-01-18T20:59:59.999Z';
  const res = await post(preview);
  expect(res.status).toBe(200);
  const data = await res.json();
  expect(data.preview).toMatchObject({ userId, targetMonth, dueDate, amount: 9900 });
  await noWrites();
  expect(await (await post(issue(data.preview.token))).json()).toMatchObject({ success: true, generated: 1 });
  expect((await post(preview)).status).toBe(409);
  expect((await post({ ...preview, targetMonth: '2028-03' })).status).toBe(409);
  expect(await db.invoice.findMany({ where: invoiceWhere })).toMatchObject([{
    userId, amount: 9900, invoiceType: 'RENEWAL', dueDate: new Date(dueDate),
  }]);
  expect(pushInvoiceCreated).toHaveBeenCalledTimes(1);
  expect(sendInvoiceReminder).not.toHaveBeenCalled();
});

test('a change in the profile tax alone invalidates the displayed quote', async () => {
  const body = await quote();
  try {
    await db.pppoeProfile.update({ where: { id: profileId }, data: { ppnRate: 20 } });
    expect((await post(body)).status).toBe(409);
    expect(await (await post(preview)).json()).toMatchObject({ preview: { userId, amount: 10800 } });
    await noWrites();
  } finally {
    await db.pppoeProfile.update({ where: { id: profileId }, data: { ppnRate: 10 } });
  }
});

test('explicit batch creation still bills eligible branch members once and ignores outsiders', async () => {
  // Leave one synthetic, otherwise eligible subscriber outside this operator's branch.
  await db.pppoeUser.update({ where: { id: ids[2] }, data: { areaId: null } });
  const batch = { scope: 'all', targetMonth, skipExisting: true, sendWa: false };
  expect(await (await post(batch)).json()).toMatchObject({ success: true, generated: 2, skipped: 0, errors: [] });
  expect(await (await post(batch)).json()).toMatchObject({ success: true, generated: 0, skipped: 2, errors: [] });
  const billed = await db.invoice.findMany({ where: invoiceWhere, select: { userId: true } });
  expect(billed.map(row => row.userId).sort()).toEqual([userId, peer].sort());
  expect(pushInvoiceCreated).toHaveBeenCalledTimes(2);
  expect(sendInvoiceReminder).not.toHaveBeenCalled();
});

test('the quote stays read-only and bounded with 1,000 past invoices', async () => {
  const samples = async () => {
    const elapsed: number[] = [], counts: number[] = [], heap: number[] = [];
    for (let i = 0; i < 22; i++) {
      metrics.queries = 0;
      const start = performance.now();
      const result = await post(preview);
      const receipt = await result.json();
      const ms = performance.now() - start;
      expect(result.status).toBe(200);
      expect(receipt.preview).toMatchObject({ userId, amount: 9900, targetMonth });
      if (i >= 2) {
        elapsed.push(ms);
        counts.push(metrics.queries);
        heap.push(process.memoryUsage().heapUsed);
      }
    }
    elapsed.sort((a, b) => a - b);
    return { calls: elapsed.length, p95ms: +elapsed[Math.ceil(0.95 * elapsed.length) - 1].toFixed(2),
      maxSQL: Math.max(...counts), maxHeapMiB: +(Math.max(...heap) / 1048576).toFixed(2) };
  };
  const empty = await samples();
  await db.invoice.createMany({ data: Array.from({ length: 1000 }, (_, index) => ({
    id: crypto.randomUUID(), invoiceNumber: crypto.randomUUID(), userId, amount: 9000,
    invoiceType: 'MONTHLY' as const, dueDate: new Date(Date.UTC(2020, 0, 1 + index)),
  })) });
  const loaded = await samples();
  expect(await db.invoice.count({ where: invoiceWhere })).toBe(1000);
  expect(loaded.maxSQL).toBeGreaterThan(0);
  expect(loaded.maxSQL).toBeLessThanOrEqual(empty.maxSQL);
  expect(pushInvoiceCreated).not.toHaveBeenCalled();
  expect(sendInvoiceReminder).not.toHaveBeenCalled();
  console.info('Single subscriber quote samples', JSON.stringify({ empty, loaded }));
});
