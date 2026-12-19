// Run against a migrated, disposable phase3_reports MariaDB with both URLs
// matching and V24_DISPOSABLE_DB=yes. M08_BASELINE can point to a previous
// checkout's admin/laporan/route.ts for a same-database comparison.
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const ts = require('typescript');
const url = process.env.DATABASE_URL;
if (!url || process.env.V24_DISPOSABLE_DB !== 'yes' || process.env.TEST_DATABASE_URL !== url ||
    new URL(url).protocol !== 'mysql:' || new URL(url).search || new URL(url).hash ||
    new URL(url).host !== '127.0.0.1:3306' || new URL(url).pathname !== '/phase3_reports') {
  throw new Error('Requires a disposable local phase3_reports database.');
}

const { prisma: db } = require('../src/server/db/client');
const { readLaporan } = require('../src/server/finance/laporan');
const scope = { userId: 'm08', isGlobal: true, isDenied: false, allowedRouterIds: null, allowedAreaId: null };
const sizes = [4999, 5000, 5001, 9999, 10000, 10001, 14999, 15000, 15001];
const day = n => sizes.findIndex(size => n <= size) + 1;
const dayString = n => '2026-11-0' + day(n);
const created = n => new Date(dayString(n) + 'T00:00:00+03:00');
const params = (type, n, extra = {}) => ({ type, dateFrom: '2026-11-01', dateTo: dayString(n), ...extra });
const read = (type, n, extra, operator = scope) => readLaporan(db, operator, new URLSearchParams(params(type, n, extra)));

async function createBatches(model, count, make) {
  for (let start = 0; start < count; start += 500) {
    const data = Array.from({ length: Math.min(count - start, 500) }, (_, i) => make(start + i + 1));
    await model.createMany({ data });
  }
}

async function seed() {
  await db.invoice.deleteMany({ where: { userId: 'm08-renewal' } });
  for (const model of [db.payment, db.invoice, db.pppoeUser, db.pppoeArea, db.router, db.pppoeProfile, db.installer]) {
    await model.deleteMany({ where: { id: { startsWith: 'm08-' } } });
  }
  await createBatches(db.installer, 501, n => ({ id: 'm08-t' + n, name: 'فني ' + n, isActive: n !== 501 }));
  await createBatches(db.router, 2, n => ({ id: 'm08-r' + n, name: 'm08-' + n, shortname: 'm08-' + n,
    nasname: '192.0.2.' + n, ipAddress: '192.0.2.' + n, secret: 'fixture' }));
  await createBatches(db.pppoeArea, 2, n => ({ id: 'm08-a' + n, name: 'm08-a' + n }));
  await createBatches(db.pppoeProfile, 2, n => ({ id: 'm08-g' + n, name: 'الباقة الحالية ' + n,
    price: 9999, downloadSpeed: 1, uploadSpeed: 1, groupName: 'm08-g' + n }));
  await createBatches(db.pppoeUser, 5001, n => ({
    id: 'm08-u' + n, username: 'm08-u' + n, name: 'مشترك ' + n, phone: 'fixture', password: 'fixture',
    routerId: 'm08-r' + (n % 2 + 1), areaId: 'm08-a' + (n % 3 === 0 ? 1 : 2),
    profileId: 'm08-g1', snapshotMonthlyPrice: n === 5000 ? null : 850, createdAt: created(n),
    status: ['active','isolated','stop','stopped','expired'][n % 5],
    installerId: n % 502 === 0 ? null : 'm08-t' + (n % 502),
  }));
  await createBatches(db.invoice, 15001, n => ({
    id: 'm08-i' + n, invoiceNumber: 'm08-invoice-' + n, customerName: 'مشترك ' + n,
    userId: 'm08-u' + ((n - 1) % 5001 + 1), createdAt: new Date(+created(n) + (n === 1 ? 0 : 3600000)), dueDate: created(n),
    amount: 100 + n, status: n === 1 ? 'PAID' : ['PAID','PENDING','OVERDUE','CANCELLED'][n % 4],
    ...(n === 1 ? {} : n === 2 ? { invoiceType: 'RENEWAL', additionalFees: { renewal: { profileId: 'old', price: 111 } } }
      : n === 3 ? { invoiceType: 'ADDON', baseAmount: 333, additionalFees: { items: [{ metadata: {
        type: 'package_change', newPackageId: 'old', newPackageName: 'تغيير قديم' } }] } }
      : { issuedProfileId: 'm08-g1', issuedProfileName: 'الباقة وقت الإصدار', issuedProfilePrice: n % 5 === 0 ? 0 : 750 }),
  }));
  await createBatches(db.payment, 5001, n => ({
    id: 'm08-p' + n, invoiceId: 'm08-i' + n, amount: n + 100, paidAt: created(n),
    status: n % 3 === 0 ? 'reversed' : 'completed', method: 'cash',
  }));
}

// Run the actual route, replacing only HTTP auth and workload dependencies.
function loadApi(file, permission) {
  const module = {};
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const mock = {
    'next/server': { NextResponse: Response },
    '@/server/auth/collector-auth': { verifyCollector: () => null },
    '@/server/middleware/api-auth': { requirePermission: async key => {
      assert.equal(key, permission);
      return { authorized: true, session: {} };
    } },
    '@/server/auth/resolve-operator-scope': { resolveSessionOperatorScope: async () => scope },
    '@/server/runtime/workload-guard': { workloadGuard: { acquire: () => ({ acquired: true }) } },
  };
  new Function('exports', 'require', code)(module, path => mock[path] || require(path));
  return module;
}
function route(file) {
  const module = loadApi(file, 'reports.view');
  return async (type, n, extra) => module.GET({ url: 'http://localhost/?' + new URLSearchParams(params(type, n, extra)) });
}

async function expected(n) {
  const [row] = await db.$queryRaw`SELECT COUNT(*) AS quantity, SUM(amount) AS amount,
    SUM(IF(status='PAID', amount,0)) AS paid, SUM(IF(status='PENDING', amount,0)) AS pending,
    SUM(IF(status='OVERDUE', amount,0)) AS overdue, SUM(IF(status='CANCELLED', amount,0)) AS cancelled
    FROM invoices WHERE createdAt >= ${created(1)} AND createdAt < ${new Date(+created(n) + 86400000)}`;
  assert.equal(Number(row.quantity), n);
  return Object.fromEntries(Object.entries(row).map(([k, v]) => [k, Number(v)]));
}

// Small on-screen page followed by an export with a different page size.
async function exportRows(type, n) {
  const first = await read(type, n);
  assert.equal(first.meta.truncated, false);
  assert.equal(first.meta.limit, 100);
  const all = [];
  for (let page = 1; page <= Math.ceil(first.meta.total / 1000); page++) {
    const result = await read(type, n, { page, limit: 1000, snapshot: first.meta.snapshot });
    assert.deepEqual(result.summary, first.summary);
    assert.equal(result.meta.hasMore, page * 1000 < first.meta.total);
    all.push(...result.rows);
  }
  assert.equal(all.length, first.summary.total);
  assert.deepEqual(first.rows, all.slice(0, 100));
  return { rows: all, summary: first.summary };
}

const sum = (rows, key) => rows.reduce((s, row) => s + row[key], 0);
test('M08 · unbounded SQL totals, paginated report and export', async t => {
  t.after(() => db.$disconnect());
  await seed();
  const baseline = process.env.M08_BASELINE && route(process.env.M08_BASELINE);
  const current = route('./src/app/api/admin/laporan/route.ts');
  for (const n of sizes) await t.test('SQL = screen = export @ ' + n, async () => {
    const sql = await expected(n);
    const type = n <= 5001 ? 'invoice' : n <= 10001 ? 'profile' : 'installer';
    const { rows, summary } = await exportRows(type, n);
    assert.equal(summary.invoiceCount, n);
    assert.equal(summary.paidAmount, sql.paid);
    assert.equal(summary.collectedAmount, sql.paid);
    assert.equal(summary.outstandingAmount, sql.pending + sql.overdue);
    assert.equal(summary.pendingAmount, sql.pending);
    assert.equal(summary.overdueAmount, sql.overdue);
    assert.equal(summary.cancelledAmount, sql.cancelled);
    const exported = type === 'invoice' ? sum(rows, 'المبلغ') : sum(rows, 'الإيرادات');
    const reference = type === 'invoice' ? sql.amount : sql.paid;
    assert.equal(exported, reference);
    const old = baseline && await (await baseline(type, n)).json();
    const previous = old && (type === 'invoice' ? old.summary.totalAmount : old.summary.collectedAmount);
    console.log(JSON.stringify({ type, n, SQL: reference, baseline: previous, baselineTruncated: old?.meta.truncated,
      screen: type === 'invoice' ? summary.totalAmount : summary.collectedAmount, exported, rows: rows.length }));
    if (type === 'invoice') {
      assert.equal(summary.total, n);
      assert.equal(summary.totalAmount, sql.amount);
      assert.equal(new Set(rows.map(x => x['رقم الفاتورة'])).size, n);
      assert.equal(rows.find(x => x['رقم الفاتورة'] === 'm08-invoice-1')['السعر'], null);
      assert.equal(rows.find(x => x['رقم الفاتورة'] === 'm08-invoice-2')['السعر'], 111);
      assert.equal(rows.find(x => x['رقم الفاتورة'] === 'm08-invoice-3')['الباقة'], 'تغيير قديم');
      assert.equal(rows.find(x => x['رقم الفاتورة'] === 'm08-invoice-5')['السعر'], 0);
      const payments = await exportRows('payment', n);
      const [paymentSql] = await db.$queryRaw`SELECT COUNT(*) AS quantity, SUM(amount) AS amount,
        SUM(IF(status='completed', amount, 0)) AS received FROM payments WHERE paidAt < ${new Date(+created(n) + 86400000)}`;
      assert.equal(payments.summary.total, Number(paymentSql.quantity));
      assert.equal(payments.summary.collectedAmount, Number(paymentSql.received));
      assert.equal(sum(payments.rows, 'المبلغ'), Number(paymentSql.amount));
      const subscribers = await exportRows('customer', n);
      assert.equal(subscribers.summary.total, n);
      assert.equal(new Set(subscribers.rows.map(x => x['اسم المستخدم'])).size, n);
      assert.equal(subscribers.rows.find(x => x['اسم المستخدم'] === 'm08-u1')['سعر الباقة'], '850');
      if (n >= 5000) assert.equal(subscribers.rows.find(x => x['اسم المستخدم'] === 'm08-u5000')['سعر الباقة'], 'غير مثبت');
    } else {
      assert.equal(sum(rows, 'إجمالي الفواتير'), n);
      assert.equal(sum(rows, 'معلّقة'), sql.pending);
      assert.equal(sum(rows, 'متأخرة'), sql.overdue);
      assert.equal(summary.totalAmount, sql.amount - sql.cancelled);
      if (type === 'installer') {
        assert.equal(rows.length, 502);
        assert.equal(sum(rows, 'عدد المشتركين'), 5001);
        assert.ok(rows.some(row => row['الفني المركّب'] === 'فني 501 (غير نشط)'));
      }
    }
  });

  await t.test('old invoices keep their terms after changing the subscription AND catalog', async () => {
    const before = await read('profile', 15001);
    await db.pppoeUser.updateMany({ where: { profileId: 'm08-g1' }, data: { profileId: 'm08-g2', snapshotMonthlyPrice: 1234 } });
    await db.pppoeProfile.update({ where: { id: 'm08-g1' }, data: { name: 'اسم جديد', price: 3210 } });
    const after = await read('profile', 15001, { snapshot: before.meta.snapshot });
    assert.deepEqual(after, before);
    assert.ok(before.rows.some(r => r['السعر'] === 750 && r['الباقة'] === 'الباقة وقت الإصدار'));
    assert.ok(before.rows.some(r => r['السعر'] === null && r['الباقة'] === 'غير مثبت'));
  });

  await t.test('a newly issued renewal keeps the agreed pre-discount price, not the profile catalog price', async t => {
    const { issueRenewal } = require('../src/server/finance/renewal-quote');
    const id = 'm08-renewal';
    t.after(async () => {
      await db.invoice.deleteMany({ where: { userId: id } });
      await db.pppoeUser.deleteMany({ where: { id } });
    });
    await db.pppoeUser.create({ data: {
      id, username: id, password: 'fixture', name: id, phone: '', profileId: 'm08-g2',
      subscriptionType: 'PREPAID', snapshotMonthlyPrice: 2300, discount: 200,
      expiredAt: new Date('2097-01-01T12:30:00Z'),
    } });
    const issued = await issueRenewal(id, { kind: 'admin', where: { id } });
    assert.equal(issued.ok, true);
    assert.equal(issued.invoice.issuedProfileId, 'm08-g2');
    assert.equal(issued.invoice.issuedProfileName, 'الباقة الحالية 2');
    assert.equal(issued.invoice.issuedProfilePrice, 2300);
    assert.equal(issued.invoice.amount, 2100);
    // Fix the report period independently of the host clock.
    await db.invoice.update({ where: { id: issued.invoice.id }, data: { createdAt: new Date('2096-06-01T00:00:00Z') } });
    await db.pppoeUser.update({ where: { id }, data: { profileId: 'm08-g1', snapshotMonthlyPrice: 100 } });
    await db.pppoeProfile.update({ where: { id: 'm08-g2' }, data: { name: 'تغيّر اسم الباقة', price: 7000 } });
    const report = await read('invoice', 1, { dateFrom: '2096-06-01', dateTo: '2096-06-01' });
    assert.equal(report.rows[0]['الباقة'], 'الباقة الحالية 2');
    assert.equal(report.rows[0]['السعر'], 2300);
    assert.equal(report.summary.totalAmount, 2100);
  });

  await t.test('invoice PDF source, export preview and Excel all keep historical labels after subscription changes', async () => {
    const pdf = loadApi('./src/app/api/invoices/[id]/pdf/route.ts', 'invoices.view');
    const list = loadApi('./src/app/api/invoices/export/route.ts', 'invoices.view');
    const names = new Map([[1,'غير مثبت'], [3,'تغيير قديم'], [5,'الباقة وقت الإصدار']]);
    for (const [n, label] of names) {
      const response = await pdf.GET({}, { params: Promise.resolve({ id: 'm08-i' + n }) });
      assert.equal(response.status, 200);
      assert.equal((await response.json()).data.items[0].description, 'باقة الإنترنت - ' + label);
    }
    const id = 'm08-i1200'; // amount 1,300 = 1,000 base + 100 tax + 200 untaxed add-on
    await db.invoice.update({ where: { id }, data: {
      baseAmount: 1000, taxRate: 10, addonAmount: 200,
      invoiceAddons: { create: { addonName: 'خدمة إضافية', amount: 200 } },
    } });
    const invoice = (await (await pdf.GET({}, { params: Promise.resolve({ id }) })).json()).data;
    assert.equal(invoice.tax.taxAmount, 100);
    assert.equal(invoice.subtotal, 1200);
    assert.deepEqual(invoice.items.map(item => item.total), [1000, 200]);
    assert.equal(invoice.subtotal + invoice.tax.taxAmount, invoice.total);
    const url = 'http://localhost/?ids=m08-i1,m08-i3,m08-i5&format=';
    const preview = await list.GET({ url: url + 'pdf' });
    assert.equal(preview.status, 200);
    for (const row of (await preview.json()).pdfData.rows) {
      assert.equal(row[3], names.get(Number(row[1].split('-').pop())));
    }
    const xlsx = await list.GET({ url: url + 'excel' });
    assert.equal(xlsx.status, 200);
    const workbook = new (require('exceljs').Workbook)();
    await workbook.xlsx.load(await xlsx.arrayBuffer());
    const sheet = workbook.worksheets[0];
    assert.equal(sheet.rowCount, names.size + 1);
    for (let i = 2; i <= sheet.rowCount; i++) {
      const row = sheet.getRow(i);
      assert.equal(row.getCell(6).value, names.get(Number(row.getCell(2).value.split('-').pop())));
    }
  });

  await t.test('scope, stable order, changed detail, malformed inputs and empty periods', async () => {
    const operator = { ...scope, isGlobal: false, allowedRouterIds: ['m08-r1'], allowedAreaId: 'm08-a1' };
    const scoped = await read('invoice', 5001, { installerId: 'none' }, operator);
    assert.equal(scoped.summary.total, 3);
    const branch = { ...operator, allowedRouterIds: [] };
    for (const type of ['invoice', 'payment', 'customer', 'profile', 'installer']) {
      const filtered = await read(type, 5001, { installerId: 'none' }, operator);
      assert.equal(filtered.summary.invoiceCount ?? filtered.summary.total, 3);
      const allowed = await read(type, 5001, {}, branch);
      assert.equal(allowed.summary.invoiceCount ?? allowed.summary.total, 1667);
    }
    assert.equal((await read('customer', 5001, {}, operator)).summary.total, 833);
    await assert.rejects(read('invoice', 4999, {}, { ...branch, allowedAreaId: null }), { status: 403 });
    assert.equal((await read('invoice', 5001, { routerId: 'm08-r2' }, operator)).summary.total, 0);
    assert.equal((await read('invoice', 5001, { installerId: 'm08-t1', status: 'paid' })).summary.pending, 0);
    assert.equal((await read('customer', 5001, { status: 'stopped' })).summary.stopped, 2000);
    await assert.rejects(read('invoice', 4999, {}, { ...scope, isDenied: true }), { status: 403 });
    const empty = await read('invoice', 5001, { dateFrom: '2026-10-31', dateTo: '2026-10-31' });
    assert.equal(empty.summary.total, 0);
    assert.equal(empty.summary.totalAmount, 0);
    assert.equal(empty.meta.hasMore, false);
    for (const extra of [{ dateFrom: '2026-11-31' }, { dateFrom: '2026-12-01' }, { page: '0' }, { limit: 1001 }]) {
      assert.equal((await current('invoice', 4999, extra)).status, 400);
    }
    const first = await (await current('invoice', 5001)).json();
    const { snapshot } = first.meta;
    assert.equal(first.rows[0]['تاريخ الإنشاء'], '03/11/2026');
    assert.equal((await current('invoice', 5001, { snapshot, page: 2 })).status, 200);
    assert.equal((await current('customer', 5001, { snapshot })).status, 409);
    await db.invoice.update({ where: { id: 'm08-i42' }, data: { notes: 'تعديل نصي فقط' } });
    assert.equal((await current('invoice', 5001, { snapshot, page: 2 })).status, 409);
    const shown = await read('payment', 5001);
    await db.installer.update({ where: { id: 'm08-t1' }, data: { name: 'تغيّر اسم الفني' } });
    await assert.rejects(read('payment', 5001, { snapshot: shown.meta.snapshot }), { status: 409 });
  });
});
