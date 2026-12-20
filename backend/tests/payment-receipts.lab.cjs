// backend/ · V24_DISPOSABLE_DB=yes node --conditions=react-server --import tsx --test tests/payment-receipts.lab.cjs
// Use a migrated disposable loopback MariaDB phase5b_b02 with identical DATABASE_URL
// and TEST_DATABASE_URL. Set B02_FIXTURES to a temporary directory for the browser test.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { mkdtemp, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const XLSX = require('xlsx');
const url = new URL(process.env.DATABASE_URL);
assert.equal(process.env.V24_DISPOSABLE_DB, 'yes');
assert.equal(process.env.TEST_DATABASE_URL, url.href);
assert.equal(url.protocol, 'mysql:');
assert.equal(url.hostname, '127.0.0.1');
assert.equal(url.pathname, '/phase5b_b02');
assert.equal(url.search + url.hash, '');

const { prisma: db } = require('../src/server/db/client');
const { buildOperatorScope } = require('../src/server/auth/tenant-scope');
const { readRevenueSeries } = require('../src/server/finance/revenue-series');
const { readDashboardFinancials, receiptWhere } = require('../src/server/finance/dashboard-financials');
const { parseAdenMonthRange } = require('../src/server/finance/aden-period');
const { readLaporan } = require('../src/server/finance/laporan');
const { collectReportRows, reportSummaryFields } = require('../../frontend/src/app/admin/laporan/report-pages');
const { saveReportExcel } = require('../../frontend/src/lib/report-export');

const key = 'b02-' + crypto.randomUUID().slice(0, 8);
const [site, outside, otherBranch] = [key + 'a', key + 'b', key + 'c'];
const routers = [site, outside].map(id => ({ id, name: id }));
const scope = buildOperatorScope({ id: key, collectorRouterIds: [site], areaId: key });
const operator = buildOperatorScope({ id: key, role: 'SUPER_ADMIN' });
const day = time => time.slice(0, 10);
const midnight = '2026-04-01T00:00:00.000+03:00';
const midday = '2026-02-10T12:00:00.000+03:00';
const report = (stamp, extra = {}, access = scope, legacy = false) =>
  readLaporan(db, access, new URLSearchParams({
    type: 'payment', status: 'completed', dateFrom: day(stamp), dateTo: day(stamp),
    ...(legacy ? {} : { page: '1' }), ...extra,
  }), { allowLegacy: true });
const dashboard = (stamp, access = scope, routerId = null) => {
  const period = parseAdenMonthRange(stamp.slice(0, 7));
  return readDashboardFinancials(db, access, routerId, routers, period, period.endExclusiveUtc);
};

let sequence = 0;
async function record(time, method, amount = 3000, { userId = site, status = 'completed', paymentMethod, topup = false } = {}) {
  const id = key + (++sequence);
  const paidAt = new Date(time);
  const createdAt = new Date(+paidAt - 86400000);
  await db.invoice.create({ data: {
    id, invoiceNumber: topup ? 'TOPUP-APPROVED-' + id : id, userId, paymentMethod,
    amount, invoiceType: topup ? 'TOPUP' : 'MONTHLY', createdAt, dueDate: paidAt, status: 'PAID', paidAt,
  } });
  await db.payment.create({ data: { id, invoiceId: id, paidAt, status, amount, method } });
  return id;
}

test('ب02 · External receipts, internal settlements and payment attempts', async t => {
  (await import('xlsx')).set_fs(require('node:fs'));
  const temp = await mkdtemp(join(tmpdir(), 'receipts-'));
  t.after(async () => {
    for (const model of [db.payment, db.invoice, db.pppoeUser, db.router, db.pppoeArea]) {
      await model.deleteMany({ where: { id: { startsWith: key } } });
    }
    await db.$disconnect();
    await rm(temp, { recursive: true, force: true });
  });
  await db.router.createMany({ data: routers.map(({ id }, i) => ({
    id, name: id, shortname: id, secret: 'fixture', ipAddress: '192.0.2.' + (i + 1), nasname: '192.0.2.' + (i + 1),
  })) });
  await db.pppoeArea.create({ data: { id: key, name: key } });
  await db.pppoeUser.createMany({ data: [site, outside, otherBranch].map(id => ({
    id, name: id, username: id, routerId: id === outside ? outside : site, areaId: id === otherBranch ? null : key,
    password: 'fixture', phone: '',
  })) });

  for (const stamp of [midday, midnight]) await t.test('cash top-up and spend at ' + stamp, async () => {
    await record(stamp, 'cash', 3000, { topup: true, paymentMethod: 'cash' });
    await record(stamp, 'wallet');
    await record(stamp, 'cash', 5100, { userId: outside });
    await record(stamp, 'cash', 6200, { userId: otherBranch });
    if (stamp === midnight) await record(new Date(Date.parse(stamp) - 1), 'cash', 900);
    const period = parseAdenMonthRange(stamp.slice(0, 7));
    const series = await readRevenueSeries(db, scope, site, period.startUtc, period.endExclusiveUtc, 'day');
    assert.equal(series.get(day(stamp)).broadband, 3000);
    const f = await dashboard(stamp);
    assert.equal(f.totals.collected, 3000);
    assert.equal(f.totals.paymentCount, 1);
    assert.equal(f.daily.find(row => row.date === day(stamp)).collected, 3000);
    assert.equal(f.sites.find(row => row.routerId === site).collected, 3000);
    const preview = await report(stamp);
    assert.deepEqual(preview.summary, { total: 2, totalAmount: 6000, collectedAmount: 3000, internalAmount: 3000, settledAmount: 6000 });
    assert.equal((await report(stamp, { routerId: outside })).summary.total, 0);
    assert.equal((await report(stamp, { routerId: site }, operator)).summary.collectedAmount, 9200);
    assert.equal((await dashboard(stamp, operator, site)).totals.collected, 9200);
    const legacy = await report(stamp, {}, scope, true);
    assert.equal(legacy.rows.length, 1);
    assert.equal(legacy.summary.totalAmount, 3000);
    const pages = {};
    const rows = await collectReportRows(preview, 'excel', async (limit, _, page) => {
      pages[page] = await report(stamp, { limit, page, snapshot: preview.meta.snapshot });
      return pages[page];
    });
    const file = join(temp, 'receipts');
    await saveReportExcel(rows, reportSummaryFields('payment', preview.summary), file, new AbortController().signal);
    const book = XLSX.readFile(file + '.xlsx');
    const lines = XLSX.utils.sheet_to_json(book.Sheets['البيانات']);
    const fields = Object.fromEntries(XLSX.utils.sheet_to_json(book.Sheets['نطاق التقرير'], { header: 1 }));
    assert.equal(fields['المقبوض الخارجي (ر.ي)'], 3000);
    assert.equal(fields['التسويات الداخلية (ر.ي)'], 3000);
    assert.equal(fields['إجمالي التسويات (ر.ي)'], 6000);
    for (const field of ['المقبوض الخارجي', 'التسوية الداخلية']) {
      assert.equal(lines.reduce((n, row) => n + row[field], 0), 3000);
    }
    if (process.env.B02_FIXTURES) {
      await writeFile(join(process.env.B02_FIXTURES, day(stamp) + '.json'), JSON.stringify({ preview, pages }));
    }
  });

  await t.test('Aden midnight is exclusive for the previous day and previous month', async () => {
    const stamp = '2026-03-31';
    assert.equal((await report(stamp)).summary.collectedAmount, 900);
    assert.equal((await dashboard(stamp)).totals.collected, 900);
  });

  await t.test('method on either side, legacy states and attempts remain distinct', async () => {
    const stamp = '2026-05-01T00:00:00+03:00';
    const bank = await record(stamp, 'manual_transfer', 3000, { status: 'success', topup: true });
    await record(stamp, 'cash', 150, { status: 'paid' });
    await record(stamp, 'balance', 300);
    await record(stamp, 'discount', 25);
    const discount = await record(stamp, 'cash', 3000, { paymentMethod: 'collector_discount' });
    await record(stamp, 'cash', 50, { paymentMethod: 'wallet' });
    for (const status of ['pending', 'failed', 'reversed']) await record(stamp, 'cash', 100, { status });
    const all = await report(stamp, { status: 'all' });
    assert.deepEqual(all.summary, { total: 9, totalAmount: 6825, collectedAmount: 3150, internalAmount: 3375, settledAmount: 6525 });
    assert.equal(all.rows.find(r => r['رقم الفاتورة'] === discount)['طريقة الدفع'], 'خصم المحصّل');
    assert.equal(all.rows.filter(r => r['نوع الحركة'] === 'غير مسوّاة').length, 3);
    assert.equal((await dashboard(stamp)).totals.collected, all.summary.collectedAmount);
    const range = parseAdenMonthRange('2026-05');
    const payments = await db.payment.aggregate({
      where: receiptWhere(range.startUtc, range.endExclusiveUtc, { routerId: site, areaId: key }),
      _sum: { amount: true },
    });
    assert.equal(payments._sum.amount, all.summary.collectedAmount);
    const first = await report(stamp, { limit: 1 });
    assert.equal(first.summary.total, 6);
    // Change only invoice-side classifications, preserving both sums and every payment.
    await db.invoice.update({ where: { id: bank }, data: { paymentMethod: 'balance' } });
    await db.invoice.update({ where: { id: discount }, data: { paymentMethod: 'cash' } });
    assert.deepEqual((await report(stamp)).summary, first.summary);
    await assert.rejects(report(stamp, { page: '2', limit: 1, snapshot: first.meta.snapshot }), { status: 409 });
  });
});
