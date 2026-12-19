// Node --conditions=react-server --import tsx --test tests/customer-renewal.lab.cjs.
// Only run on an isolated migrated phase2_renew instance, without notification credentials or task workers.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

test('M12 | one priced renewal from customer web or phone', async t => {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(process.env.V24_DISPOSABLE_DB, 'yes');
  assert.equal(url.protocol, 'mysql:');
  assert.equal(url.host, '127.0.0.1:3306');
  assert.equal(url.pathname, '/phase2_renew');
  assert.equal(url.search, '');
  assert.equal(url.hash, '');
  const { prisma: db } = require('../src/server/db/client.ts');
  const { settleInvoice } = require('../src/server/finance/settle-invoice.ts');
  const { GET, POST } = require('../src/app/api/customer/renewal/route.ts');
  const { GET: packages } = require('../src/app/api/customer/packages/route.ts');
  const { issueRenewal } = require('../src/server/finance/renewal-quote.ts');
  const id = randomUUID(), plan = randomUUID(), token = randomUUID();
  const oldExpiry = new Date('2097-11-03T09:00:00Z');
  const expiry = '2097-11-10T09:00:00.000Z';
  const request = body => new Request('http://localhost/api/customer/renewal', {
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined,
  });
  const get = async (fn = GET) => {
    const res = await fn(request());
    assert.equal(res.status, 200);
    return res.json();
  };
  const post = body => POST(request(body));
  const customer = data => db.pppoeUser.update({ where: { id }, data });
  const update = data => db.pppoeProfile.update({ where: { id: plan }, data });
  const invoiceCount = () => db.invoice.count({ where: { userId: id } });
  const setPrice = snapshotMonthlyPrice => customer({ snapshotMonthlyPrice });
  try {
    await db.pppoeProfile.create({ data: {
      id: plan, name: 'test-' + plan, price: 5000, downloadSpeed: 12, uploadSpeed: 3, groupName: plan,
      validityUnit: 'DAYS', validityValue: 7, ppnActive: false,
    } });
    await db.pppoeUser.create({ data: {
      id, name: 'Test', username: id, password: randomUUID(), phone: '', profileId: plan, status: 'active',
      createdAt: new Date('2020-01-01T01:00:00Z'), expiredAt: oldExpiry,
      subscriptionType: 'PREPAID', snapshotMonthlyPrice: 5000, discount: 500,
    } });
    await db.customerSession.create({ data: {
      userId: id, phone: '', verified: true, token, expiresAt: new Date(Date.now() + 300000),
    } });
    const status = await get();
    const { quote } = status;
    const accepted = { profileId: plan, quoteVersion: quote.quoteVersion };
    await t.test('snapshot 5000, discount 500, 7 days and 4500 in both endpoints', async () => {
      assert.equal(status.canRenew, true);
      assert.equal(quote.price, 5000);
      assert.equal(quote.discount, 500);
      assert.equal(quote.taxAmount, 0);
      assert.equal(quote.amount, 4500);
      assert.equal(quote.validityLabel, '7 أيام');
      assert.equal(quote.newExpiredDate, expiry);
      assert.equal(quote.dueDate, '2097-11-03T20:59:59.999Z');
      const pkg = await get(packages);
      assert.deepEqual(pkg.quote, quote);
      assert.equal(pkg.packages[0].displayPrice, 4500);
    });
    await t.test('no invoice on missing price or invalid eligibility, stale quote, wrong plan or scope', async () => {
      await setPrice(null);
      assert.equal((await get()).quote, null);
      assert.equal((await post(accepted)).status, 409);
      await setPrice(5000);
      await update({ isActive: false });
      assert.equal((await get()).canRenew, false);
      await update({ isActive: true, ppnActive: true, ppnRate: 10 });
      assert.equal((await get()).quote.amount, 4950);
      assert.equal((await post(accepted)).status, 409);
      await update({ ppnActive: false, validityValue: 8 });
      assert.equal((await post(accepted)).status, 409);
      await update({ validityValue: 7, price: 8500 });
      assert.equal((await get()).quote.amount, 4500);
      assert.equal((await post({ ...accepted, profileId: 'other' })).status, 409);
      assert.equal((await post({})).status, 409);
      assert.equal((await issueRenewal(id, {kind:'admin', where: {id:'other'}})).code, 404);
      assert.equal(await invoiceCount(), 0);
    });
    let issued;
    await t.test('six parallel requests and a lost reply produce one invoice, same ID blocks retries', async () => {
      const replies = await Promise.all(Array.from({ length: 6 }, () => post(accepted)));
      assert.deepEqual(replies.map(r => r.status).sort(), [200,409,409,409,409,409]);
      issued = (await replies.find(r => r.status === 200).json()).invoice;
      assert.equal(issued.amount, 4500);
      assert.equal(issued.newExpiredDate, expiry);
      assert.equal(issued.dueDate, quote.dueDate);
      for (const reply of replies.filter(r => r.status === 409)) {
        assert.equal((await reply.json()).invoice.id, issued.id);
      }
      assert.equal((await post(accepted)).status, 409);
      assert.equal((await issueRenewal(id, { kind: 'admin', where: {} })).code, 409);
      const blocked = await get();
      assert.equal(blocked.canRenew, false);
      assert.equal(blocked.invoice.invoiceNumber, issued.invoiceNumber);
      assert.equal(blocked.invoice.amount, 4500);
      assert.equal(await invoiceCount(), 1);
      assert.equal((await db.pppoeUser.findUniqueOrThrow({where:{id}})).expiredAt.toISOString(), oldExpiry.toISOString());
      assert.equal((await db.invoice.findUniqueOrThrow({where:{id:issued.id}})).invoiceType, 'RENEWAL');
    });
    await t.test('oldest outstanding invoice wins, then payment keeps issued 7 days after price and duration change', async () => {
      const old = randomUUID();
      await db.invoice.create({ data: { id: old, userId: id, invoiceNumber: old, amount: 4500,
        status: 'OVERDUE', dueDate: new Date('2024-01-01T00:00:00Z') } });
      assert.equal((await get()).invoice.id, old);
      await db.invoice.update({ where: { id: old }, data: { status: 'CANCELLED' } });
      await update({ price: 12000, validityValue: 31 });
      const paid = await db.$transaction(tx => settleInvoice(tx, { invoiceId: issued.id, paidAt: new Date(),
        method: 'cash', paymentMethod: 'cash', expectedAmount: 4500, notes: 'simulated receipt' }));
      assert.equal(paid.newExpiredAt.toISOString(), expiry);
      assert.equal((await post(accepted)).status, 409);
      assert.equal(await invoiceCount(), 2);
      assert.equal(await db.payment.count({ where: { invoiceId: issued.id } }), 1);
    });
    await t.test('concurrent scheduled, operator and customer billing share one postpaid month', async () => {
      const ts = require('typescript');
      const fs = require('node:fs');
      const path = require('node:path');
      // Run the actual handlers. Scope this batch to one fixture. Intercept notifications only.
      const stubs = {
        '@/server/middleware/api-auth': { requirePermission: async () => ({ authorized: true, session: {} }) },
        '@/server/auth/resolve-operator-scope': { resolveSessionOperatorScope: async () => ({isGlobal: true}) },
        '@/server/services/notifications/push-templates.service': { pushInvoiceCreated() {} },
        '@/server/services/notifications/dispatcher.service': { NotificationService: { notifyInvoicesGenerated() {} } },
      };
      function compile(name) {
        const src = fs.readFileSync(path.resolve(__dirname, '../src', name + '.ts'), 'utf8');
        const { outputText } = ts.transpileModule(src, {
          compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
        });
        const exports = {};
        new Function('exports', 'require', outputText)(exports, key => stubs[key] ?? require(key));
        return exports;
      }
      await customer({ subscriptionType: 'POSTPAID', billingDay: 10, expiredAt: new Date(Date.now() - 86400000) });
      await update({validityValue: 7});
      const fresh = await get();
      assert.equal(fresh.canRenew, true);
      const admin = compile('app/api/admin/users/[id]/renewal/route');
      const params = { params: Promise.resolve({ id }) };
      const preview = await (await admin.GET(request(), params)).json();
      assert.deepEqual(preview.renewal.quote, fresh.quote);
      const bulk = compile('app/api/invoices/generate/route');
      const month = new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 7);
      stubs['@/server/db/client'] = { prisma: db.$extends({
        query: { pppoeUser: { findMany: ({args, query}) => query({ ...args, where: {...args.where, id} }) } },
      }) };
      const cron = compile('server/cron/invoice-jobs');
      const [job, batch, self, clerk] = await Promise.all([
        cron.runInvoiceGenerate({manual:true}),
        bulk.POST(request({targetMonth: month, userId: id, scope:'single'})).then(r=>r.json()),
        post({quoteVersion: fresh.quote.quoteVersion}), admin.POST(request({}), params),
      ]);
      assert.deepEqual(job.errors, []);
      assert.deepEqual(batch.errors, []);
      assert.equal(job.total, 1);
      assert.equal(job.generated + batch.generated + Number(self.ok) + Number(clerk.ok), 1);
      const open = await db.invoice.findMany({where:{userId:id,status:'PENDING'}});
      assert.equal(open.length, 1);
      assert.equal(open[0].amount, 4500);
      assert.equal(open[0].dueDate.toISOString(), fresh.quote.dueDate);
      await db.$transaction(tx => settleInvoice(tx, { invoiceId: open[0].id, paidAt: new Date(),
        method: 'cash', paymentMethod: 'cash', expectedAmount: 4500, notes: 'simulated receipt' }));
      assert.equal((await get()).canRenew, false);
      assert.equal((await post({quoteVersion:fresh.quote.quoteVersion})).status, 409);
      assert.equal(await invoiceCount(), 3);
    });
  } finally {
    await db.$disconnect();
  }
});
