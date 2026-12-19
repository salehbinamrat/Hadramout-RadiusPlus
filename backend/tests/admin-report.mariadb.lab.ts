/** Run with RADIUSPLUS_REPORTS_LAB=1 and DATABASE_URL pointing at a local
 * radiusplus_reports_lab with this schema. From backend:
 *   pnpm exec vitest run --config tests/admin-report.lab.config.ts
 */
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { NextRequest } from 'next/server';
import * as XLSX from 'xlsx';
import { prisma as db } from '@/server/db/client';
import { GET } from '@/app/api/admin/laporan/route';
import { collectReportRows, type ReportPage } from '../../frontend/src/app/admin/laporan/report-pages';

vi.mock('server-only', () => ({}));
vi.mock('@/server/auth/resolve-operator-scope', () => ({
  resolveSessionOperatorScope: () => ({ isGlobal: true, allowedRouterIds: null, userId: 'reports-lab' }),
}));
vi.mock('@/server/middleware/api-auth', () => ({
  requirePermission: () => ({ authorized: true, session: {} }),
}));

const installerId = crypto.randomUUID();
const customerId = crypto.randomUUID();
const day = '2037-06-10';
const at = new Date(day + 'T00:00:00+03:00');
const id = (index: number) => installerId + '-' + String(index).padStart(5, '0');
const invoice = (index: number) => ({
  id: id(index), invoiceNumber: id(index), amount: 100, dueDate: at, createdAt: at, userId: customerId,
});

async function report(type: string, limit?: number, after?: string | null, status = 'all', reportDay = day): Promise<ReportPage> {
  const params = new URLSearchParams({ type, dateFrom: reportDay, dateTo: reportDay, installerId, status });
  if (limit !== undefined) params.set('limit', String(limit));
  if (after) params.set('after', after);
  const response = await GET(new NextRequest('http://localhost/api/admin/laporan?' + params));
  expect(response.status).toBe(200);
  return response.json();
}

let ready = false;
beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL || 'file:/');
  if (process.env.RADIUSPLUS_REPORTS_LAB !== '1' || !['localhost', '127.0.0.1'].includes(url.hostname)
      || url.pathname !== '/radiusplus_reports_lab' || url.searchParams.has('host')) {
    throw Error('A disposable local reports database is required');
  }
  ready = true;
  await db.installer.create({ data: { id: installerId, name: installerId } });
  await db.pppoeUser.create({ data: {
    id: customerId, username: customerId, name: customerId, password: 'fixture', phone: '', installerId, createdAt: at,
  } });
});
afterAll(async () => {
  if (ready) {
    await db.payment.deleteMany({ where: { invoice: { userId: customerId } } });
    await db.invoice.deleteMany({ where: { userId: customerId } });
    await db.pppoeUser.deleteMany({ where: { installerId } });
    await db.installer.deleteMany({ where: { id: installerId } });
  }
  await db.$disconnect();
});

test('4,999 / 5,000 / 5,001 same-time invoices have complete totals, stable pages and a full workbook', async () => {
  for (let start = 0; start < 4999; start += 500) {
    await db.invoice.createMany({ data: Array.from({ length: Math.min(500, 4999 - start) }, (_, n) => invoice(start + n)) });
  }
  for (const size of [4999, 5000, 5001]) {
    if (size > 4999) await db.invoice.create({ data: invoice(size - 1) });
    const page = await report('invoice');
    expect(page.summary).toMatchObject({ total: size, totalAmount: 100 * size, pending: size });
    expect(page.rows).toHaveLength(Math.min(5000, size));
    expect(page.meta.truncated).toBe(size > 5000);
  }
  const preview = await report('invoice', 100);
  expect(preview.rows).toHaveLength(100);
  const rows = await collectReportRows(preview, 'excel', (limit, after) => report('invoice', limit, after));
  expect(rows.map(row => row['رقم الفاتورة'])).toEqual(Array.from({ length: 5001 }, (_, n) => id(5000 - n)));
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(rows), 'الفواتير');
  const read = XLSX.read(XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }), { type: 'buffer' });
  const saved = XLSX.utils.sheet_to_json<Record<string, number>>(read.Sheets['الفواتير']);
  expect(saved.length).toBe(5001);
  expect(saved.reduce((sum, row) => sum + row['المبلغ'], 0)).toBe(500100);
});

test('only completed receipts in the selected period contribute to detail and total', async () => {
  const entries = [
    { status: 'pending', amount: 1_000, paidAt: at },
    { status: 'completed', amount: 2_000, paidAt: at },
    { status: 'completed', amount: 4_000, paidAt: new Date(+at - 1) },
    { status: 'completed', amount: 8_000, paidAt: new Date(+at + 86_400_000) },
    { status: 'failed', amount: 16_000, paidAt: at },
  ];
  for (const [n, entry] of entries.entries()) {
    const bill = invoice(6000 + n);
    await db.invoice.create({ data: { ...bill, amount: entry.amount, status: entry.status === 'completed' ? 'PAID' : 'PENDING' } });
    await db.payment.create({ data: { ...entry, method: 'cash', invoiceId: bill.id, id: bill.id } });
  }
  const page = await report('payment', 1);
  expect(page.summary).toMatchObject({ total: 1, totalAmount: 2000 });
  expect(page.rows).toMatchObject([{ 'المبلغ': 2000, Status: 'completed' }]);
  expect(page.meta.nextCursor).toBeNull();
  const paid = await report('invoice', 1, null, 'paid');
  expect(paid.summary).toMatchObject({ total: 3, totalAmount: 14_000, paidAmount: 14_000 });
  const customers = await report('customer', 1);
  expect(customers.summary).toMatchObject({ total: 1, active: 1 });
});

test('5,001 completed receipts paginate without omitting a same-time payment from the summary or export', async () => {
  const reportDay = '2037-07-20';
  const paidAt = new Date(reportDay + 'T23:59:59.999+03:00');
  for (let start = 0; start < 5001; start += 500) {
    const charges = Array.from({ length: Math.min(500, 5001 - start) }, (_, n) => ({
      ...invoice(10000 + start + n), status: 'PAID' as const, createdAt: paidAt, paidAt,
    }));
    await db.invoice.createMany({ data: charges });
    await db.payment.createMany({ data: charges.map(charge => ({
      id: charge.id, invoiceId: charge.id, paidAt, method: 'cash', status: 'completed', amount: charge.amount,
    })) });
  }
  const fetchPage = (limit: number, after: string | null) => report('payment', limit, after, 'all', reportDay);
  const preview = await fetchPage(100, null);
  expect(preview.summary).toMatchObject({ total: 5001, totalAmount: 500100 });
  expect(preview.rows.length).toBe(100);
  const rows = await collectReportRows(preview, 'excel', fetchPage);
  expect(rows).toHaveLength(5001);
  expect(new Set(rows.map(row => row['رقم الفاتورة'])).size).toBe(5001);
});

test('paged clients can audit attempts separately from completed receipts', async () => {
  const reportDay = '2037-08-10';
  const paidAt = new Date(reportDay + 'T00:00:00+03:00');
  const states = ['pending', 'failed', 'completed', 'paid', 'success'];
  for (const [index, status] of states.entries()) {
    const charge = invoice(20000 + index);
    await db.invoice.create({ data: { ...charge, createdAt: paidAt } });
    await db.payment.create({ data: {
      id: charge.id, invoiceId: charge.id, method: 'cash', amount: 100, status, paidAt,
    } });
  }
  async function read(status: string) {
    const params = new URLSearchParams({
      type: 'payment', installerId, dateFrom: reportDay, dateTo: reportDay, status, page: '1', limit: '100',
    });
    const response = await GET(new NextRequest('http://localhost/api/admin/laporan?' + params));
    expect(response.status).toBe(200);
    return response.json();
  }
  const receipts = await read('completed');
  expect(receipts.summary).toMatchObject({ total: 3, collectedAmount: 300, totalAmount: 300 });
  expect(receipts.rows).toHaveLength(3);
  const attempts = await read('all');
  expect(attempts.summary).toMatchObject({ total: 5, collectedAmount: 300, totalAmount: 500 });
  expect(attempts.rows).toHaveLength(5);
  expect(attempts.meta.snapshot).not.toBe(receipts.meta.snapshot);
});

test('invalid ranges and unbounded page requests fail without a report', async () => {
  for (const query of ['dateFrom=2037-02-30', 'dateFrom=bad', 'dateFrom=2037-01-20&dateTo=2037-01-01', 'limit=1001', 'limit=5001', 'page=1&after=bad', 'after=']) {
    const response = await GET(new NextRequest('http://localhost/api/admin/laporan?' + query));
    expect(response.status).toBe(400);
  }
});
