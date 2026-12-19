// From backend, use a dedicated migrated phase2_collect MariaDB instance.
// node --conditions=react-server --import tsx --test tests/collector-selection.lab.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

test('M16 | one selected invoice across reminders, payment links, promises and receipts', async t => {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(process.env.V24_DISPOSABLE_DB, 'yes');
  assert.equal(process.env.DATABASE_URL, process.env.TEST_DATABASE_URL);
  assert.equal(url.host, '127.0.0.1:3306');
  assert.equal(url.pathname, '/phase2_collect');
  assert.equal(url.search, '');
  const { prisma: db } = require('../src/server/db/client.ts');
  const prefix = 'field-' + crypto.randomUUID().slice(0, 8);
  const userId = prefix + '-user';
  const area = prefix + '-area';
  const profileId = prefix + '-profile';
  const one = prefix + '-01', two = prefix + '-02';
  const collector = {id: prefix + '-collector', name:'مختبر'};
  const notices = [];
  const scope = { areaId: area, routerIds: [] };
  const stubs = {
    'server-only': {}, 'next/server': { NextResponse: Response },
    '@/server/auth/collector-auth': { verifyCollector: async () => collector },
    '@/server/auth/collector-scope': { ...require('../src/server/auth/collector-scope.ts'), getCollectorScope: async () => scope },
    '@/server/services/notifications/event-notices.service': {
      notifyAdmins: async data => notices.push(data.message),
      pushToCustomer: async (_, __, message) => notices.push(message),
    },
    '@/server/services/mikrotik/ppp-secret.service': {},
    '@/server/services/radius/coa-handler.service': {},
    '@/server/services/ont-removal-task.service': { cancelPendingOntTasksForPaidUser: async () => {} },
    '@/server/services/notifications/dispatcher.service': {
      NotificationService: { notifyPaymentReceived: async data => notices.push(data.invoiceId) },
    },
    '@/server/services/notifications/whatsapp.service': {},
  };
  // Call the actual handlers, settlement and SQL. Stub only the session, assignment,
  // Next response wrapper and external transports. No device or network traffic.
  function load(path) {
    const source = fs.readFileSync('src/' + path + '.ts', 'utf8');
    const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
    const methods = {};
    new Function('exports', 'require', js)(methods, key => stubs[key] ?? require(key));
    return methods;
  }
  stubs['@/server/services/payment/collector-payment.service'] = load('server/services/payment/collector-payment.service');
  const templates = load('server/services/notifications/whatsapp-templates.service');
  stubs['@/server/services/notifications/whatsapp-templates.service'] = {
    ...templates, loadInvoiceReminderContext: async () => ({
      reminder: '{{invoiceNumber}} {{amount}} {{dueDate}} {{paymentLink}}',
      overdue: '{{invoiceNumber}} {{amount}} {{dueDate}} {{paymentLink}}', bankAccountsText: '',
    }),
  };
  const routes = Object.fromEntries(['promise','invoice-draft','mark-paid','users'].map(key => [key, load('app/api/collector/' + key + '/route')]));
  const post = async (key, body, status = 200) => {
    const result = await routes[key].POST({json: async () => body});
    const data = await result.json();
    assert.equal(result.status, status, key + ' ' + (data.error || ''));
    return data;
  };
  const read = id => db.invoice.findUniqueOrThrow({where:{id}});
  const now = Date.now(), day = 86400000;
  const fields = {
    userId, invoiceId: two, expectedAmount: 4500, expectedKind: 'RENEWAL',
    expectedInvoiceNumber: two, expectedDueDate: new Date(now + 2 * day).toISOString(),
  };
  const draft = { ...fields, action:'reminder' };
  const promise = { ...fields, promiseDate:new Date(now + day).toISOString(), latitude:15, longitude:48 };
  const pay = { ...fields, expectedUserId: userId, paymentMethod:'cash' };
  try {
    assert.equal(await db.company.count(), 0, 'Use a disposable database without a company');
    await db.company.create({ data: { id: prefix, name: prefix, baseUrl: 'https://billing.invalid' } });
    await db.pppoeArea.create({ data: { id: area, name: area } });
    await db.pppoeProfile.create({data:{id:profileId, name:profileId, groupName:profileId, price:4500, downloadSpeed:1, uploadSpeed:1, validityUnit:'DAYS',validityValue:7}});
    await db.pppoeUser.create({data:{
      id:userId, username:userId, name:'مختبر', phone:'700000000', password:crypto.randomUUID(), status:'active',
      areaId:area, profileId, subscriptionType:'PREPAID', expiredAt:new Date(now + 3 * day), createdAt:new Date(now - 7 * day),
    }});
    for (const id of [one, two]) {
      await db.invoice.create({data:{id, userId, invoiceNumber:id, amount:4500, invoiceType:'RENEWAL',
        status:'PENDING', dueDate:new Date(now + (id === one ? day : 2 * day)),
        paymentToken: id === one ? crypto.randomUUID() : null }});
    }
    const untouched = await read(one);
    await t.test('two identical amounts, distinct dates and no implicit reminder or exposed payment token in the list', async () => {
      const result = await routes.users.GET({url:'http://localhost/api/collector/users?filter=unpaid'});
      const {users:[user]} = await result.json();
      assert.equal(user.unpaid_amount, 9000);
      assert.deepEqual(user.invoices.map(i=>i.id), [one, two]);
      assert.ok(!('wa_message' in user));
      assert.ok(user.invoices.every(i => !('paymentToken' in i)));
      const reminder = await post('invoice-draft', draft);
      assert.equal(reminder.invoiceId, two);
      assert.ok(reminder.message.includes(two) && reminder.message.includes('4,500') && !reminder.message.includes(one));
      assert.equal((await read(two)).paymentToken, null);
    });
    await t.test('generated links are repeatable and identify only selected invoice, without dispatch', async () => {
      const [a,b] = await Promise.all([1,2].map(() => post('invoice-draft',{ ...draft, action:'payment-link' })));
      const bill = await read(two);
      assert.equal(a.message, b.message);
      assert.ok(bill.paymentToken && a.message.includes('https://billing.invalid/pay/' + bill.paymentToken));
      assert.ok(!a.message.includes(untouched.paymentToken));
      assert.equal(notices.length, 0);
    });
    await t.test('reject changed dates, IDs, scope and wrong subscriber before any action', async () => {
      await post('promise', {...promise,invoiceId:undefined},400);
      await post('invoice-draft', {...draft, userId:'other'},409);
      for (const [key,payload] of [['invoice-draft',draft],['mark-paid',pay],['promise',promise]]) {
        await post(key, {...payload, expectedDueDate:untouched.dueDate.toISOString()},409);
        await post(key, {...payload, invoiceId:one},409);
        scope.areaId = 'other';
        await post(key, payload,403);
        scope.areaId = area;
      }
      assert.equal(await db.paymentPromise.count({where:{pppoeUserId:userId}}),0);
    });
    await t.test('parallel promise requests create one promise and notices for the selected number', async () => {
      const results = await Promise.all([1,2].map(()=>routes.promise.POST({json:async()=>promise})));
      assert.deepEqual(results.map(r=>r.status).sort(), [201,409]);
      const row = await db.paymentPromise.findFirstOrThrow({where:{pppoeUserId:userId}});
      assert.equal(row.invoiceId,two);
      assert.equal(row.status,'active');
      assert.equal(notices.length,2);
      assert.ok(notices.every(s=>s.includes(two) && !s.includes(one)));
    });
    await t.test('one cash receipt fulfills only selected promise, blocks new reminders and leaves earlier bill untouched', async () => {
      const receipt = await post('mark-paid',pay);
      assert.equal(receipt.invoiceId,two);
      assert.equal((await read(two)).status,'PAID');
      assert.equal((await db.paymentPromise.findFirstOrThrow({where:{invoiceId:two}})).status,'fulfilled');
      assert.equal(await db.payment.count({where:{invoiceId:two,amount:4500}}),1);
      assert.equal(await db.payment.count({where:{invoiceId:one}}),0);
      assert.deepEqual(await read(one), untouched);
      await post('invoice-draft',draft,409);
      await post('promise',promise,409);
      await post('mark-paid',pay,409);
    });
    await t.test('pending evidence blocks a second payment link and promise', async () => {
      const first = {...fields,invoiceId:one,expectedInvoiceNumber:one,expectedDueDate:untouched.dueDate.toISOString()};
      await post('mark-paid',{...pay,...first,paymentMethod:'transfer',collectorProof:'data:image/jpeg;base64,YQ=='},202);
      await post('invoice-draft',{...first,action:'payment-link'},409);
      await post('promise',{...promise,...first},409);
      assert.equal((await read(one)).status,'PENDING');
    });
  } finally {
    await db.company.deleteMany({ where:{id:prefix} });
    await db.$disconnect();
  }
});
