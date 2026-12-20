// Disposable MariaDB only. pnpm exec vitest run --config tests/subscriber-payment.lab.config.ts
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { prisma as db } from '@/server/db/client';
import { buildOperatorScope } from '@/server/auth/tenant-scope';
import { POST as collect } from '@/app/api/pppoe/users/[id]/mark-paid/route';
import { GET as billing } from '@/app/api/pppoe/users/[id]/billing/route';

vi.mock('server-only', () => ({}));
vi.mock('@/server/services/collector-notification.service', () => ({ notifyCollectorsCustomerPaid: vi.fn() }));
vi.mock('@/server/services/notifications/dispatcher.service', () => ({ NotificationService: { notifyPaymentReceived: vi.fn() } }));
vi.mock('@/server/middleware/api-auth', () => ({
  requirePermission: (key: string) => key === 'invoices.view' || (key === 'invoices.edit' && authorized)
    ? { authorized: true, userId: actor, session: { user: { id: actor } } }
    : { authorized: false, response: new Response(null, { status: 403 }) },
}));
vi.mock('@/server/auth/resolve-operator-scope', () => ({ resolveSessionOperatorScope: () => scope }));

const actor = crypto.randomUUID(), user = crypto.randomUUID(), profileId = crypto.randomUUID();
const oldest = crypto.randomUUID(), other = crypto.randomUUID();
const params = { params: Promise.resolve({ id: user }) };
const url = 'http://localhost/';
const submit = (body: unknown) => collect(new NextRequest(url, { method: 'POST', body: JSON.stringify(body) }), params);
let authorized = true;
const global = buildOperatorScope({ id: actor, role: 'SUPER_ADMIN' });
let scope = global;
let ready = false;
beforeAll(async () => {
  const local = new URL(process.env.DATABASE_URL || 'file:/');
  if (process.env.V24_DISPOSABLE_DB !== 'yes' || process.env.TEST_DATABASE_URL !== process.env.DATABASE_URL ||
      local.protocol !== 'mysql:' || local.hostname !== '127.0.0.1' || local.search ||
      !['/phase5b_b04', '/radiusplus_subscriber_payment_lab'].includes(local.pathname)) {
    throw Error('A disposable local database is required');
  }
  ready = true;
  await db.pppoeProfile.create({ data: {
    id: profileId, name: profileId, groupName: profileId, price: 1000, downloadSpeed: 2, uploadSpeed: 1,
  } });
  await db.pppoeUser.create({ data: {
    id: user, name: user, username: user, phone: '', password: 'lab', profileId, status: 'active',
    expiredAt: new Date('2030-01-01T00:00:00Z'),
  } });
  for (const [id, year] of [[oldest, 2024], [other, 2025]] as const) {
    await db.invoice.create({ data: {
      id, userId: user, invoiceNumber: id, dueDate: new Date('2026-01-01'), amount: 1000,
      createdAt: new Date(year + '-01-01'), status: year === 2024 ? 'OVERDUE' : 'PENDING',
    } });
  }
});

afterAll(async () => {
  if (ready) {
    const ids = { in: [oldest, other] };
    await db.externalTask.deleteMany({ where: { entityId: ids } });
    await db.payment.deleteMany({ where: { invoiceId: ids } });
    await db.transaction.deleteMany({ where: { pppoeUserId: user } });
    await db.invoice.deleteMany({ where: { userId: user } });
    await db.pppoeUser.deleteMany({ where: { id: user } });
    await db.pppoeProfile.deleteMany({ where: { id: profileId } });
  }
  await db.$disconnect();
});

test('the confirmed subscriber debt is checked under lock before any cash settlement', async () => {
  const data = await (await billing(new NextRequest(url), params)).json();
  expect(data).toMatchObject({ unpaidCount: 2, unpaidAmount: 2000, oldestUnpaid: { id: oldest } });
  const valid = { expectedAmount: data.unpaidAmount, expectedCount: data.unpaidCount, expectedOldestId: data.oldestUnpaid.id };
  authorized = false;
  expect((await submit(valid)).status).toBe(403);
  authorized = true;
  scope = buildOperatorScope({ id: actor, role: 'FINANCE', areaId: 'another' });
  expect((await submit(valid)).status).toBe(403);
  scope = global;
  for (const expectedAmount of [null, '2000', 0, -1, 1.2, Number.MAX_SAFE_INTEGER + 1]) {
    expect((await submit({ ...valid, expectedAmount })).status).toBe(400);
  }
  expect((await submit({ expectedCount: 2 })).status).toBe(400);
  expect((await submit({ ...valid, expectedCount: 1 })).status).toBe(409);
  expect((await submit({ ...valid, expectedOldestId: other })).status).toBe(409);
  // Hold the first debt in a competing write until the handler is running.
  let response!: ReturnType<typeof submit>;
  await db.$transaction(async tx => {
    await tx.invoice.update({ where: { id: oldest }, data: { amount: 1001 } });
    response = submit(valid);
    await new Promise(resolve => setTimeout(resolve, 50));
  });
  expect((await response).status).toBe(409);
  const count = () => db.payment.count({ where: { invoiceId: { in: [oldest, other] } } });
  expect(await count()).toBe(0);
  expect(await db.invoice.count({ where: { userId: user, status: 'PAID' } })).toBe(0);
  const updated = { ...valid, expectedAmount: 2001 };
  const statuses = await Promise.all([submit(updated), submit(updated)]);
  expect(statuses.map(r => r.status).sort()).toEqual([200, 404]);
  expect(await count()).toBe(2);
  expect(await db.transaction.aggregate({ where: { pppoeUserId: user, createdBy: actor }, _sum: { amount: true } }))
    .toMatchObject({ _sum: { amount: 2001 } });
  expect((await submit({})).status).toBe(404);
  expect((await submit(undefined)).status).toBe(404);
});
