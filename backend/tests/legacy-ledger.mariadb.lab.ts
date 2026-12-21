import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { NextRequest } from 'next/server';
import * as XLSX from 'xlsx';
import { prisma as db } from '@/server/db/client';
import { buildOperatorScope } from '@/server/auth/tenant-scope';
import { legacyTopupReport } from '@/server/finance/legacy-topup-report';
import { readRevenueSeries } from '@/server/finance/revenue-series';
import { GET, POST, PUT, DELETE } from '@/app/api/keuangan/transactions/route';
import { GET as download } from '@/app/api/keuangan/export/route';

vi.mock('server-only', () => ({}));
vi.mock('@/server/middleware/api-auth', () => ({ requirePermission: () => ({ authorized: true, session: {} }) }));
vi.mock('@/server/auth/resolve-operator-scope', () => ({ resolveSessionOperatorScope: () => scope }));
vi.mock('@/server/services/activity-log.service', () => ({ logActivity: vi.fn() }));

const key = crypto.randomUUID();
let categoryId: string = key;
const scope = buildOperatorScope({ role: 'SUPER_ADMIN', id: key });
const date = new Date('2026-03-31T21:00:00Z');
const request = (status: string, n: number) => ({
  id: 'txn-' + key + n, categoryId, amount: 10000, date, type: 'INCOME' as const,
  reference: 'TOPUP-' + key + '-' + n, description: 'طلب',
  createdBy: key, notes: JSON.stringify({ pppoeUserId: key, paymentMethod: 'CASH', status }),
});
const receipt = (n: number) => ({
  id: 'fin-txn-' + key + n, categoryId, amount: 10000, date, type: 'INCOME' as const,
  reference: 'TOPUP-APPROVED-txn-' + key + n, description: 'شحن',
});
const report = () => db.$transaction(tx => legacyTopupReport(tx), { isolationLevel: 'RepeatableRead' });
const url = 'http://localhost/?startDate=2026-04-01&endDate=2026-04-01';
let ready = false;

beforeAll(async () => {
  const source = new URL(process.env.DATABASE_URL || 'file:/');
  if (process.env.V24_DISPOSABLE_DB !== 'yes' || process.env.TEST_DATABASE_URL !== process.env.DATABASE_URL ||
      source.hostname !== '127.0.0.1' || source.search ||
      !['/phase5b_root', '/phase5b_b01', '/radiusplus_topup_lab'].includes(source.pathname)) {
    throw Error('Use a disposable local ledger lab');
  }
  ready = true;
  const legacy = await db.transactionCategory.upsert({ where: { name: 'DEPOSIT_REQUEST' }, update: {},
    create: { id: key, type: 'INCOME', name: 'DEPOSIT_REQUEST' } });
  categoryId = legacy.id;
  if (await db.transaction.count({ where: { categoryId } })) throw Error('Start with an empty ledger');
  await db.transactionCategory.create({ data: { id: 'other-' + key, type: 'INCOME', name: key } });
  await db.transaction.createMany({ data: [
    request('PENDING', 1), request('FAILED', 2), request('SUCCESS', 3), receipt(3),
  ] });
});
afterAll(async () => {
  if (ready) {
    const ids = [key, 'other-' + key];
    await db.transaction.deleteMany({ where: { id: { contains: key } } });
    await db.transactionCategory.deleteMany({ where: { id: { in: ids } } });
  }
  await db.$disconnect();
});

test('old receipt is posted once in list, summary, filtered view, chart and workbook', async () => {
  const before = await db.transaction.findMany({ where: { categoryId }, orderBy: { id: 'asc' } });
  expect(await report()).toEqual({ requests: { PENDING: 1, FAILED: 1, SUCCESS: 1 },
    originalIncome: 40000, approved: 10000, excludedIncome: 30000, postedIncome: 10000, difference: 0, issues: [] });
  expect(await db.transaction.findMany({ where: { categoryId }, orderBy: { id: 'asc' } })).toEqual(before);
  const list = await (await GET(new NextRequest(url))).json();
  expect(list).toMatchObject({ total: 1, stats: { totalIncome: 10000, incomeCount: 1 },
    transactions: [{ id: receipt(3).id }] });
  const hidden = await (await GET(new NextRequest(url + '&search=طلب'))).json();
  expect(hidden).toMatchObject({ total: 0, stats: { totalIncome: 10000 }, resultStats: { totalIncome: 0 } });
  expect(await db.transaction.findMany({ where: { categoryId }, orderBy: { id: 'asc' } })).toEqual(before);
  const series = await readRevenueSeries(db, scope, null, date, new Date(+date + 86400000), 'day');
  expect(series.get('2026-04-01')?.income).toBe(10000);
  const response = await download(new NextRequest(url));
  expect(response.status).toBe(200);
  const file = XLSX.read(await response.arrayBuffer(), { type: 'array' });
  const rows = XLSX.utils.sheet_to_json<unknown[]>(file.Sheets[file.SheetNames[0]], { header: 1 });
  expect(rows.filter(row => row.includes(receipt(3).reference))).toHaveLength(1);
  expect(rows.some(row => row.includes('طلب'))).toBe(false);
  expect(rows.find(row => row[0] === 'إجمالي الإيرادات')?.[4]).toBe(10000);
  const write = (method: string, obj: unknown) => new NextRequest(url, {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(obj),
  });
  expect((await POST(write('POST', { categoryId, type: 'INCOME', amount: 1, description: 'test' }))).status).toBe(409);
  expect((await PUT(write('PUT', { id: receipt(3).id, amount: 1 }))).status).toBe(409);
  expect((await DELETE(new NextRequest(url + '&id=' + request('PENDING', 1).id, { method: 'DELETE' }))).status).toBe(409);
});

test('differences survive a page boundary, malformed data and later approvals via invoices', async () => {
  const invoice = { ...receipt(4), categoryId: 'other-' + key, reference: 'INV-' + receipt(4).reference };
  await db.transaction.createMany({ data: [
    ...Array.from({ length: 501 }, (_, i) => request('PENDING', i + 100)),
    request('SUCCESS', 4), invoice, request('SUCCESS', 5),
    request('SUCCESS', 6), { ...receipt(6), amount: 9000 },
    request('SUCCESS', 7), receipt(7), { ...receipt(7), id: 'second-' + key },
    receipt(8), receipt(1), { ...request('PENDING', 9), notes: '?' },
    { ...receipt(10), categoryId: 'other-' + key, reference: null, amount: 123 },
  ] });
  const result = await report();
  expect(result.requests.PENDING).toBe(502);
  expect(result.issues.map(issue => issue.reason).sort()).toEqual([
    'AMOUNT_MISMATCH', 'DUPLICATE_RECEIPT', 'MISSING_RECEIPT', 'ORPHAN_RECEIPT', 'UNEXPECTED_RECEIPT', 'UNRECOGNIZED',
  ]);
  expect(result.difference).toBe(19000);
  expect((await (await GET(new NextRequest(url))).json()).stats.totalIncome).toBe(69123);
});
