/** backend: V24_DISPOSABLE_DB=yes DATABASE_URL=mysql://...@127.0.0.1:3413/phase5b_b03
 * pnpm exec vitest run --config tests/expense-repeat.lab.config.ts
 * Only the external session and notification sinks are replaced. */
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { prisma as db } from '@/server/db/client';
import { GET, POST as install } from '@/app/api/keuangan/expenses/route';
import { POST } from '@/app/api/keuangan/expenses/repeat/route';
import { PUT } from '@/app/api/keuangan/transactions/route';
import { collectExpenses, repeatExpenses, type ExpensesResponse } from '../../frontend/src/app/admin/keuangan/pengeluaran/expense-pages';

const admin = crypto.randomUUID();
const tag = crypto.randomUUID();
const source = '2036-01';
const target = '2036-02';
const version = '2035-12-31T21:00:00.000Z';
const id = (n: number) => tag + '-' + String(n).padStart(4, '0');
const endpoint = 'http://localhost/api/keuangan/expenses';
const read = (month: string, after?: string) => GET(new NextRequest(endpoint + '?' +
  new URLSearchParams({ month, ...(after ? { after } : {}) })));
const post = (body: unknown) => POST(new NextRequest(endpoint + '/repeat', {
  method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' },
}));
const submit = async (body: unknown) => {
  const response = await post(body);
  expect(response.status).toBe(200);
  return response.json();
};
const page = async (month: string, after?: string): Promise<ExpensesResponse> => {
  const response = await read(month, after);
  expect(response.status).toBe(200);
  return response.json();
};
const month = (name: string) => collectExpenses(name, cursor => page(name, cursor));
const item = (n: number) => ({ id: id(n), updatedAt: version });

vi.mock('server-only', () => ({}));
vi.mock('@/server/middleware/api-auth', () => ({
  requirePermission: (permission: string) => ({
    authorized: ['keuangan.view', 'keuangan.create', 'keuangan.edit', 'keuangan.categories'].includes(permission),
    session: { user: { id: admin } },
  }),
}));
vi.mock('@/server/services/activity-log.service', () => ({ logActivity: vi.fn() }));

let ready = false;
beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL || 'file:/');
  if (process.env.V24_DISPOSABLE_DB !== 'yes' || url.hostname !== '127.0.0.1' || url.search ||
      url.pathname !== '/phase5b_b03') throw new Error('A local disposable expense lab database is required');
  ready = true;
  await db.adminUser.create({ data: { id: admin, username: admin, password: 'fixture', name: admin, role: 'SUPER_ADMIN' } });
  await db.transactionCategory.createMany({ data: [
    { id: tag, name: tag, type: 'EXPENSE' },
    { id: tag + '-income', name: 'DEPOSIT_REQUEST', type: 'INCOME' },
  ] });
  await db.transaction.createMany({ data: Array.from({ length: 1001 }, (_, n) => ({
    id: id(n + 1), categoryId: tag, type: 'EXPENSE' as const, amount: n + 1, description: id(n + 1),
    date: new Date(n ? '2036-01-31T20:59:59.999Z' : version), updatedAt: new Date(version),
    notes: n ? 'rent' : '{"internal":true}',
  })) });
  await db.transaction.createMany({ data: [
    { id: id(1002), categoryId: tag + '-income', type: 'INCOME', amount: 400, description: 'request', date: new Date(version) },
    { id: id(1003), categoryId: tag + '-income', type: 'INCOME', reference: 'TOPUP-APPROVED-' + tag,
      amount: 150, description: 'posted', date: new Date(version) },
    { id: id(1004), categoryId: tag, type: 'EXPENSE', amount: 200, description: 'outside',
      date: new Date('2035-12-31T20:59:59.999Z'), updatedAt: new Date(version) },
  ] });
});

afterAll(async () => {
  if (ready) {
    const where = { in: [tag, tag + '-income'] };
    await db.transaction.deleteMany({ where: { categoryId: where } });
    await db.transactionCategory.deleteMany({ where: { id: where } });
    await db.adminUser.deleteMany({ where: { id: admin } });
  }
  await db.$disconnect();
});

test('company scope is required on reads, default categories and copying', async () => {
  await db.adminUser.update({ where: { id: admin }, data: { role: 'COLLECTOR', collectorRouterIds: ['one'] } });
  try {
    expect((await read(source)).status).toBe(403);
    expect((await install()).status).toBe(403);
    expect((await post({ month: target, items: [item(1)] })).status).toBe(403);
  } finally {
    await db.adminUser.update({ where: { id: admin }, data: { role: 'SUPER_ADMIN' } });
  }
});

test('invalid months, mixed income, other months, repeated IDs and stale edits cannot partially post', async () => {
  expect((await read('2036-13')).status).toBe(400);
  expect((await post({ month: target, items: [item(1), item(1)] })).status).toBe(400);
  expect((await post({ month: target, items: [{ ...item(1), amount: 990 }] })).status).toBe(422);
  for (const invalid of [item(1002), item(1004), { ...item(2), updatedAt: '2036-01-01T00:00:00.000Z' }]) {
    expect((await post({ month: target, items: [item(1), invalid] })).status).toBe(409);
  }
  expect((await month(target)).totalCount).toBe(0);
});

test('1,001 entries reconcile across a tied cursor, with only posted income and no silent truncation', async () => {
  const first = await page(source);
  expect(first).toMatchObject({ totalCount: 1001, totalExpense: 501501, totalIncome: 150, totalExpensePrev: 200 });
  expect(first.expenses).toHaveLength(1000);
  expect(first.nextCursor).toEqual(id(2));
  const result = await month(source);
  expect(result.expenses).toHaveLength(1001);
  expect(result.expenses.at(-1)?.id).toBe(id(1));
  await expect(collectExpenses(source, async () => first)).rejects.toThrow();
  await expect(collectExpenses(source, async () => ({ ...first, nextCursor: null }))).rejects.toThrow();
});

test('lost reply after 500 commits, resume 501, replay a different selection and preserve edited amounts', async () => {
  const rows = (await month(source)).expenses;
  await expect(repeatExpenses(target, rows, async body => {
    await submit(body);
    throw new Error('connection lost after commit');
  })).rejects.toThrow('connection lost');
  expect((await month(target)).totalCount).toBe(500);
  const result = await repeatExpenses(target, rows, submit);
  expect(result).toEqual({ batchRef: 'EXP-2036-01-2036-02', created: 501, skipped: 500 });
  const copied = await month(target);
  expect(copied).toMatchObject({ totalCount: 1001, totalExpense: 501501 });
  expect(copied.expenses.every(e => e.id === e.reference && e.id.startsWith(result.batchRef + '-'))).toBe(true);
  expect(copied.expenses.find(e => e.amount === 1)).toMatchObject({ date: '2036-01-31T21:00:00.000Z', notes: null });
  expect(copied.expenses.find(e => e.amount === 2)).toMatchObject({ date: '2036-02-28T21:00:00.000Z', notes: 'rent' });
  const editedId = copied.expenses[0].id;
  const edit = (reference: string) => PUT(new NextRequest('http://localhost/api/keuangan/transactions', {
    method: 'PUT', body: JSON.stringify({ id: editedId, reference, amount: 4312 }),
    headers: { 'Content-Type': 'application/json' },
  }));
  expect((await edit('replacement')).status).toBe(409);
  expect((await edit(editedId)).status).toBe(200);
  expect(await repeatExpenses(target, [...rows].reverse(), submit)).toEqual({ ...result, created: 0, skipped: 1001 });
  expect(await db.transaction.findUnique({ where: { id: editedId } })).toMatchObject({ amount: 4312, reference: editedId });
});

test('four concurrent cross-client retries create one copy per source and target', async () => {
  await db.transaction.createMany({ data: Array.from({ length: 17 }, (_, n) => ({
    id: id(1100 + n), categoryId: tag, type: 'EXPENSE' as const, amount: n + 1, description: id(1100 + n),
    date: new Date('2036-12-31T20:59:59.999Z'),
  })) });
  const rows = (await month('2036-12')).expenses;
  const results = await Promise.all(Array.from({ length: 4 }, (_, n) =>
    repeatExpenses('2037-01', n % 2 ? rows : [...rows].reverse(), submit)));
  expect(results.reduce((sum, result) => sum + result.created, 0)).toBe(rows.length);
  expect(results.every(result => result.batchRef === 'EXP-2036-12-2037-01')).toBe(true);
  const copies = await month('2037-01');
  expect(copies.totalCount).toBe(17);
  expect(copies.expenses.every(row => row.date === '2037-01-30T21:00:00.000Z')).toBe(true);
  expect(copies.totalExpense).toBe(rows.reduce((sum, row) => sum + row.amount, 0));
});
