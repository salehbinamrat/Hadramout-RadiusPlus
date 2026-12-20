// Migrated, disposable loopback MariaDB phase4_m23, DATABASE_URL=TEST_DATABASE_URL.
// From backend/: V24_DISPOSABLE_DB=yes node --conditions=react-server --import tsx --test tests/dashboard-financials.lab.cjs
// Real handlers and SQL. Replace auth, clock, OS probes and device transport.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const ts = require('typescript');
const url = new URL(process.env.DATABASE_URL);
assert.equal(process.env.V24_DISPOSABLE_DB, 'yes');
assert.equal(process.env.TEST_DATABASE_URL, url.href);
assert.equal(url.protocol, 'mysql:');
assert.equal(url.hostname, '127.0.0.1');
assert.equal(url.pathname, '/phase4_m23');
assert.equal(url.search + url.hash, '');

const { prisma: db } = require('../src/server/db/client.ts');
const { buildOperatorScope } = require('../src/server/auth/tenant-scope.ts');
const sampler = require('../src/server/services/mikrotik/display-sampler.ts');
const key = 'm23-' + crypto.randomUUID().slice(0, 8);
const [a, b, idle, outside] = ['a', 'b', 'idle', 'outside'].map(name => key + name);
const sites = [a, b, idle, outside];
const siteScope = (collectorRouterIds, areaId) => buildOperatorScope({ id: key, collectorRouterIds, areaId });
let scope = siteScope([a, b, idle]);
const start = new Date('2024-02-01T00:00:00+03:00');
const middle = new Date('2024-02-10T10:15:30+03:00');
const march = new Date('2024-03-01T00:00:00+03:00');
const last = new Date(+march - 1);
const prior = new Date(+start - 1);
const january = new Date('2024-01-01T00:00:00+03:00');
let now = march;
class Clock extends Date {
  constructor(...args) { super(...(args.length ? args : [+now])); }
}
const mocks = {
  '@/server/middleware/api-auth': { requirePermission: async () => ({ authorized: true, session: {} }) },
  '@/server/auth/resolve-operator-scope': { resolveSessionOperatorScope: async () => scope },
  '@/server/services/activity-log.service': { getRecentActivities: async () => [] },
  '@/server/services/mikrotik/display-sampler': {
    ...sampler,
    displaySessions: async ids => {
      assert.deepEqual(ids, []);
      return { sessions: [], freshness: { ready: 0, expected: 0, observations: [] } };
    },
  },
  child_process: { exec: (_cmd, _opts, done) => done(null, { stdout: 'active' }) },
};
function endpoint(name) {
  const code = ts.transpileModule(readFileSync('src/app/api/dashboard/' + name + '/route.ts', 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const compiled = {};
  new Function('exports', 'require', 'Date', code)(compiled, id => mocks[id] ?? require(id), Clock);
  return async (params = { month: '2024-02' }, status = 200) => {
    const response = await compiled.GET({ url: 'http://localhost/?' + new URLSearchParams(params) });
    assert.equal(response.status, status, name);
    return response.json();
  };
}
const [stats, analytics, trend, activity, customers] =
  ['stats', 'analytics', 'revenue-trend', 'payment-activity', 'new-customers'].map(endpoint);

async function seed() {
  for (const model of [db.invoice, db.payment, db.router, db.radacct, db.hotspotVoucher, db.transaction]) {
    assert.equal(await model.count(), 0, 'An empty disposable database is required');
  }
  await db.router.createMany({ data: sites.map((id, n) => ({
    id, name: id, shortname: id, nasname: '192.0.2.' + (1 + n), ipAddress: '192.0.2.' + (1 + n), secret: 'fixture',
  })) });
  await db.pppoeArea.create({ data: { id: key, name: key } });
  await db.pppoeUser.createMany({ data: [a, b, outside, a + 'other'].map((id, n) => ({
    id, name: id, username: id, routerId: n === 3 ? a : id, areaId: n < 2 ? key : null,
    phone: '', password: 'fixture', createdAt: n === 3 ? march : start,
  })) });
  const bills = [
    [a, 100, start, 'completed', 'cash'], [a, 200, last, 'success', 'manual_transfer'],
    [b, 400, middle, 'paid', 'transfer'], [outside, 800, middle], [a + 'other', 80, start],
    [null, 50, middle], [a, 40, january], [a, 60, prior], [a, 1600, march],
    [a, 1000, start, 'completed', 'wallet'], [a, 2000, start, 'completed', 'discount'],
    [a, 3000, start, 'failed'], [a, 4000, start, 'pending'], [a, 5000, start, 'reversed'],
    [a, 6000, start, null], [a, 7000, start, 'completed', 'cash', 'balance'],
  ];
  for (const [index, [userId, amount, paidAt, status = 'completed', method = 'cash', paymentMethod]] of bills.entries()) {
    const id = key + index;
    await db.invoice.create({ data: {
      id, invoiceNumber: id, userId, amount: index ? amount : 999, paymentMethod,
      dueDate: start, paidAt: index ? paidAt : prior, status: 'PAID',
    } });
    if (status) await db.payment.create({ data: { id, invoiceId: id, amount, paidAt, method, status } });
  }
  await db.hotspotProfile.create({ data: {
    id: key, name: key, sellingPrice: 9999, costPrice: 5000, speed: '1M', validityUnit: 'HOURS', validityValue: 1,
  } });
  await db.agent.create({ data: { id: key, name: key, phone: key, routerId: a } });
  const vouchers = [
    [a, 70, start], [a, 30, null, 'SOLD', last], [a, null, middle, 'EXPIRED'], [a, 0, middle],
    [b, 200, middle], [outside, 400, start], [a, 9, prior], [a, 900, march], [a, 1100, null, 'WAITING'],
  ];
  await db.hotspotVoucher.createMany({ data: vouchers.map(([routerId, snapshotSellingPrice, firstLoginAt, status = 'ACTIVE', createdAt = january], i) => ({
    id: key + 'v' + i, code: key + 'v' + i, routerId, snapshotSellingPrice, firstLoginAt, status, createdAt,
    agentId: routerId === a ? key : null, profileId: key,
  })) });
  // One PPPoE account and one voucher each use two devices on different NAS.
  const sessions = [[a, 1], [a, 2], [key + 'v0', 1], [key + 'v0', 2], [a, 4], [a, 1, 'closed'], [a, 1, 'mt-sync-1']];
  await db.radacct.createMany({ data: sessions.map(([username, ip, kind], i) => ({
    acctsessionid: kind || String(i), acctuniqueid: key + i, username, nasipaddress: '192.0.2.' + ip,
    acctstarttime: start, acctstoptime: kind === 'closed' ? middle : null,
    calledstationid: '', callingstationid: 'device' + i, acctterminatecause: '', framedipaddress: '192.0.2.20',
  })) });
}

function reconciles(financials) {
  for (const view of ['daily', 'sites']) {
    for (const [field, amount] of Object.entries(financials.totals)) {
      assert.equal(financials[view].reduce((sum, row) => sum + row[field], 0), amount, view + '.' + field);
    }
  }
}

test('M23 dashboard periods, receipts, site scopes and device counts', async t => {
  try {
    await seed();
    await t.test('one login with two devices across two authorized NAS per service', async () => {
      const data = await stats();
      assert.deepEqual(data.quality.unavailable, []);
      assert.equal(data.stats.onlinePppoeUsers, 1);
      assert.equal(data.stats.activeSessionsPPPoE, 2);
      assert.equal(data.stats.onlineHotspotUsers, 1);
      assert.equal(data.stats.activeSessionsHotspot, 2);
      const local = ['pppoe', 'hotspot'].flatMap(type => ['phone', 'pc'].map(sessionId => ({
        username: 'same', routerId: a, type, sessionId,
      })));
      assert.deepEqual(sampler.localSessionCounts(local), { pppoeUsers: 1, hotspotUsers: 1, pppoe: 2, hotspot: 2 });
    });

    await t.test('leap month includes both local boundaries and uses receipt data, not invoice face value', async () => {
      const data = await stats();
      const f = data.financials;
      assert.equal(f.monthKey, '2024-02');
      assert.equal(f.previousMonthKey, '2024-01');
      assert.equal(f.currency, 'YER');
      assert.equal(f.timezone, 'Asia/Aden');
      assert.equal(f.daily.length, 29);
      assert.equal(f.daily[0].collected, 180);
      assert.equal(f.daily[1].collected, 0);
      assert.equal(f.daily[28].collected, 200);
      assert.deepEqual(f.totals, { collected: 780, paymentCount: 4, voucherSales: 300, voucherCount: 5, missingPrices: 1 });
      assert.deepEqual(f.previous, { collected: 100, paymentCount: 2, voucherSales: 9, voucherCount: 1, missingPrices: 0 });
      assert.deepEqual(f.sites.map(row => row.routerId), [b, a, idle]);
      assert.equal(data.stats.voucherRevenue, 300);
      assert.equal(data.stats.invoiceRevenue, 780);
      assert.equal(data.stats.totalRevenueMonth, 1080);
      assert.deepEqual(data.agentSalesTotal, { count: 4, revenue: 100 });
      reconciles(f);
      const [row] = await db.$queryRaw`SELECT SUM(p.amount) AS receipts, COUNT(*) AS entries
        FROM payments p JOIN invoices i ON p.invoiceId=i.id JOIN pppoe_users u ON u.id=i.userId
        WHERE u.routerId IN (${a}, ${b}) AND p.paidAt BETWEEN ${start} AND ${last}
        AND p.status IN ('completed','success','paid') AND p.method IN ('cash','manual_transfer','transfer')
        AND COALESCE(i.paymentMethod,'') <> 'balance'`;
      assert.equal(Number(row.receipts), f.totals.collected);
      assert.equal(Number(row.entries), f.totals.paymentCount);
      const { activities } = await activity();
      assert.equal(activities.reduce((sum, r) => sum + r.amount, 0), f.totals.collected);
      assert.equal(activities[0].paidAt, last.toISOString());
      assert.equal((await activity({})).activities[0].amount, 1600);
      console.log('M23 SQL = receipts = daily = sites = card', f.totals);
    });

    await t.test('selected month anchors monthly series, 7/30/90-day trends and customer list', async () => {
      const data = (await analytics()).data;
      assert.equal(data.financial.incomeExpense.length, 6);
      assert.equal(data.financial.incomeExpense.at(-1).month, 'فبراير');
      assert.equal(data.hotspot.salesByProfile[0].sold, 5);
      assert.equal((await customers()).count, 2);
      const selected = await stats();
      assert.equal(data.financial.incomeExpense.at(-1).income, selected.stats.totalRevenueMonth);
      for (const days of [7, 30, 90]) {
        const series = await trend({ month: '2024-02', days });
        assert.equal(series.series.length, days);
        assert.equal(series.series.at(-1).date, '2024-02-29');
        assert.equal(series.series.at(-1).income, 230);
        assert.equal(series.totals.income, series.series.reduce((sum, r) => sum + r.income, 0));
      }
      assert.equal((await trend({})).series.at(-1).date, '2024-03-01');
      for (const read of [stats, analytics, trend, activity, customers]) {
        await read({ month: '2024-13' }, 400);
        await read({ routerId: outside, month: '2024-02' }, 403);
      }
    });

    await t.test('running month excludes future rows; previous comparison stops at same local time', async () => {
      now = middle;
      const f = (await stats()).financials;
      assert.equal(f.daily.length, 10);
      assert.equal(f.totals.collected, 580);
      assert.equal(f.previous.collected, 40);
      assert.equal(f.previous.voucherSales, 0);
      reconciles(f);
      assert.equal((await trend()).series.at(-1).date, '2024-02-10');
      assert.equal((await activity()).activities.length, 3);
      // Seven days earlier at 10:00 the final February receipt had not happened.
      now = new Date('2024-03-07T10:00:00+03:00');
      assert.equal((await trend({ month: '2024-03', days: 7 })).series.at(-1).previousIncome, 0);
      assert.equal((await trend({ days: 7 })).series.at(-1).previousIncome, 230);
      now = march;
    });

    await t.test('router and area intersection, area-only anonymity, unassigned global receipts', async () => {
      scope = siteScope([a, b], key);
      const params = { month: '2024-02', routerId: a };
      const selected = (await stats(params)).financials;
      assert.equal(selected.totals.collected, 300);
      assert.equal(selected.totals.voucherSales, 100);
      assert.deepEqual(selected.sites.map(r => r.routerId), [a]);
      assert.equal((await activity(params)).activities.length, 2);
      reconciles(selected);
      scope = siteScope([], key);
      const area = (await stats()).financials;
      assert.equal(area.totals.collected, 700);
      assert.equal(area.voucherSalesAvailable, false);
      assert.equal(area.totals.voucherSales, 0);
      assert.deepEqual(area.sites.map(r => r.routerId), [null]);
      reconciles(area);
      scope = buildOperatorScope({ id: key, role: 'SUPER_ADMIN' });
      const global = (await stats()).financials;
      assert.equal(global.totals.collected, 1630);
      assert.equal(global.sites.find(r => r.routerId === null).collected, 50);
      reconciles(global);
      scope = siteScope([]);
      await stats({}, 403);
    });

    await t.test('global ledger remains separate from receipts, gross sales and scoped income', async () => {
      scope = buildOperatorScope({ id: key, role: 'SUPER_ADMIN' });
      await db.transactionCategory.create({ data: { id: key, name: key, type: 'INCOME' } });
      await db.transaction.createMany({ data: [last, march].map((date, i) => ({
        id: key + i, description: key, categoryId: key, type: 'INCOME', amount: 25000 + i, date,
      })) });
      const feed = await trend({ month: '2024-02', days: 7 });
      assert.equal(feed.totals.income, 25000);
      assert.equal((await analytics()).data.financial.incomeExpense.at(-1).income, 25000);
      assert.equal((await stats()).financials.totals.collected, 1630);
      const selected = await trend({ month: '2024-02', days: 7, routerId: a });
      assert.equal(selected.totals.income, 230);
    });

    await t.test('an empty month and 5,001 same-instant payments have bounded daily detail and exact sums', async () => {
      scope = siteScope([a]);
      const date = new Date('2023-12-31T23:59:59.999+03:00');
      const params = { month: '2023-12', routerId: a };
      const initial = (await stats(params)).financials;
      assert.equal(initial.totals.paymentCount, 0);
      assert.equal(initial.daily.length, 31);
      reconciles(initial);
      for (let i = 0; i < 5001; i += 500) {
        const bills = Array.from({ length: Math.min(500, 5001 - i) }, (_, j) => {
          const id = key + 'bulk' + (i + j);
          return { id, invoiceNumber: id, userId: a, amount: 100, dueDate: date, status: 'PAID', paidAt: date };
        });
        await db.invoice.createMany({ data: bills });
        await db.payment.createMany({ data: bills.map(({ id, amount }) => ({
          id, invoiceId: id, amount, method: 'cash', status: 'completed', paidAt: date,
        })) });
      }
      const filled = (await stats(params)).financials;
      assert.equal(filled.daily.length, 31);
      assert.equal(filled.totals.paymentCount, 5001);
      assert.equal(filled.totals.collected, 500100);
      assert.equal(filled.daily.at(-1).collected, 500100);
      assert.equal(filled.sites.length, 1);
      assert.equal((await activity(params)).activities.length, 15);
      reconciles(filled);
      const januaryReport = (await stats({ month: '2024-01' })).financials;
      assert.equal(januaryReport.previousMonthKey, '2023-12');
      assert.equal(januaryReport.previous.collected, 500100);
    });
  } finally {
    await db.radacct.deleteMany({ where: { acctuniqueid: { startsWith: key } } });
    for (const model of [db.transaction, db.transactionCategory, db.hotspotVoucher, db.hotspotProfile, db.agent, db.payment, db.invoice, db.pppoeUser, db.pppoeArea, db.router]) {
      await model.deleteMany({ where: { id: { startsWith: key } } });
    }
    await db.$disconnect();
  }
});
