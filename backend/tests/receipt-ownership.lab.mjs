// node --conditions=react-server --import tsx tests/receipt-ownership.lab.mjs
// Only an isolated, newly migrated, empty phase5b_b08 database is accepted.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const url = new URL(process.env.DATABASE_URL);
assert.equal(url.href, process.env.TEST_DATABASE_URL);
assert.equal(url.hostname, '127.0.0.1');
assert.equal(url.protocol, 'mysql:');
assert.equal(url.pathname, '/phase5b_b08');
assert.equal(url.search, '');
assert.equal(process.env.V24_DISPOSABLE_DB, 'yes');

const { prisma: db } = await import('../src/server/db/client.ts');
const { buildOperatorScope } = await import('../src/server/auth/tenant-scope.ts');
const { listManualReceipts } = await import('../src/server/finance/manual-receipt-list.ts');
const { paymentWriteScope } = await import('../src/server/finance/payment-review-scope.ts');
const { GET: history } = await import('../src/app/api/customer/payments/route.ts');
const { lockCustomerSession } = await import('../src/server/auth/customer-session.ts');
const { GET: legacy } = await import('../src/app/api/customer/payment-history/route.ts');
const id = randomUUID();
const old = id + 'o', current = id + 'c', other = id + 'r';
const operator = buildOperatorScope({ id, role: 'FINANCE', collectorRouterIds: [id], isActive: true });
const list = (changes = {}) => db.$transaction(tx => listManualReceipts(tx, {
  operator, page: 1, limit: 1, status: 'PENDING', userId: null, routerId: null, month: null, ...changes,
}), { isolationLevel: 'RepeatableRead' });
const review = () => db.$transaction(tx => paymentWriteScope(tx, operator, ['invoices.view','invoices.approve']));
try {
  assert.equal(await db.pppoeUser.count(), 0);
  assert.equal(await db.adminUser.count(), 0);
  await db.router.createMany({ data: [id, other].map((name, i) => ({
    id: name, name, secret: id, shortname: name, nasname: '192.0.2.' + (i + 1), ipAddress: '192.0.2.' + (i + 1),
  })) });
  await db.adminUser.create({ data: { id, name: id, username: id, password: id, role: 'FINANCE', collectorRouterIds: [id] } });
  for (const key of ['invoices.view','invoices.approve']) {
    await db.permission.create({ data: { key, name: key, category: 'INVOICES', rolePermissions: { create: { role: 'FINANCE' } } } });
  }
  assert.equal((await review()).userId, id);
  await db.userPermission.create({ data: { user: { connect: { id } }, permission: { connect: { key: 'invoices.view' } } } });
  assert.equal(await review(), null);
  for (const name of [old, current]) {
    await db.pppoeUser.create({ data: { id: name, username: name, name, password: id, phone: '', routerId: id } });
    await db.customerSession.create({ data: { id: name, userId: name, phone: '', token: name, verified: true,
      expiresAt: new Date(Date.now() + 120000) } });
    await db.invoice.create({ data: { id: name, invoiceNumber: name, userId: name, amount: 1000, dueDate: new Date() } });
    await db.manualPayment.create({ data: { invoiceId: name, userId: name, amount: 1000, paymentDate: new Date(),
      bankName: 'bank', accountName: name, receiptImage: '/uploads/payments/' + name + '.jpg' } });
  }
  const read = async (route, token) => {
    const r = await route(new Request('http://localhost/', { headers: { authorization: 'Bearer ' + token } }));
    assert.equal(r.status, 200);
    return r.text();
  };
  assert.ok((await read(history,old)).includes(old + '.jpg'));
  assert.equal((await list()).pagination.total, 2);
  assert.equal((await list({ page: 2 })).data.length, 1);
  assert.equal(await list({ routerId: other }), null);
  await db.invoice.update({ where: { id: old }, data: { userId: current } });
  assert.equal((await list()).pagination.total, 1);
  assert.equal((await list({ userId: old })).data.length, 0);
  assert.equal((await list({ page: 2 })).data.length, 0);
  assert.equal((await list()).data[0].userId, current);
  assert.ok(!(await read(history,current)).includes(old + '.jpg'));
  assert.ok(!(await read(legacy,current)).includes('"manualPaymentAccountName":"' + old + '"'));
  await db.pppoeUser.update({ where: { id: current }, data: { routerId: other } });
  assert.equal((await list()).pagination.total, 0);
  const request = new Request('http://localhost/', { headers: { authorization: 'Bearer ' + old } });
  assert.equal(await db.$transaction(tx => lockCustomerSession(tx, request, old)), true);
  assert.equal(await db.$transaction(tx => lockCustomerSession(tx, request, current)), false);
  await db.customerSession.update({ where: { id: old }, data: { verified: false } });
  assert.equal(await db.$transaction(tx => lockCustomerSession(tx, request, old)), false);
  console.log('PASS: revoked and reassigned customer session rejected before mutation.');
  console.log('PASS: two owners, exact pagination after reassignment, old receipt, router transfer and revoked reviewer.');
} finally { await db.$disconnect(); }
