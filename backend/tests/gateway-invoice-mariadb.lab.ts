/**
 * Migrated scratch database only. Run in backend/ using:
 * node --conditions=react-server --import tsx --test tests/gateway-invoice-mariadb.lab.ts
 * No provider, router or outbound messaging transport is called.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PrismaClient, type InvoiceType } from '@prisma/client';
import { canOpenGatewayCheckout, gatewayInvoiceId, postGatewayInvoice } from '../src/server/finance/gateway-invoice';
import { hasOpenGatewayPayment, reserveInvoicePayment, saveGatewayLink } from '../src/server/finance/payment-reservation';
import { receiveQris } from '../src/server/finance/qris-receipt';

test('Gateway | receipt, balance, service and retry are a single transaction', async t => {
  const url = new URL(process.env.DATABASE_URL!);
  assert.ok(url.hostname === '127.0.0.1' && /^\/(phase1_gateway|phase1_qa|v24_test)$/.test(url.pathname));
  const db = new PrismaClient();
  const tag = 'gw' + crypto.randomUUID().slice(0, 8);
  const uid = tag + 'U';
  const paidAt = new Date();
  const expiry = new Date('2090-03-20T17:00:00.000Z');
  const callback = (orderId: string) => ({
    orderId, paymentType: 'test', transactionId: tag + '-' + orderId, amount: 3000, paidAt, gateway: 'midtrans',
  });
  const account = () => db.pppoeUser.findUniqueOrThrow({ where: { id: uid } });
  const create = async (suffix: string, invoiceType: InvoiceType = 'TOPUP', prefix = 'TOPUP') => {
    const id = tag + suffix;
    return db.invoice.create({ data: {
      id, invoiceNumber: prefix + '-' + id + '-00101', amount: 3000, baseAmount: 3000, invoiceType,
      paymentToken: crypto.randomUUID(), dueDate: expiry, userId: uid,
    } });
  };
  const counts = async (invoiceId: string) => {
    const invoice = await db.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
    return [
      invoice.status,
      await db.payment.count({ where: { invoiceId, amount: 3000, status: 'completed' } }),
      await db.transaction.count({ where: { reference: 'INV-' + invoice.invoiceNumber, amount: 3000, type: 'INCOME' } }),
      await db.paymentAttempt.count({ where: { invoiceId, status: 'PAID' } }),
      await db.externalTask.count({ where: { entityId: invoiceId } }),
    ];
  };
  try {
    for (const id of [tag, tag + '2']) await db.pppoeProfile.create({ data: {
      id, name: id, groupName: id, price: 3000, downloadSpeed: 1, uploadSpeed: 1, validityUnit: 'DAYS', validityValue: 7,
    } });
    await db.pppoeUser.create({ data: {
      id: uid, username: uid, name: uid, phone: uid, password: crypto.randomUUID(), balance: 150,
      subscriptionType: 'PREPAID', expiredAt: expiry, status: 'isolated', profileId: tag,
      createdAt: new Date('2024-01-01T00:00:00Z'),
    } });

    await t.test('3000 wallet credit: conflicting ledger rolls back, eight retries win once, expiry unchanged', async () => {
      const invoice = await create('A');
      assert.equal(canOpenGatewayCheckout(invoice, await account()), true);
      const orderId = invoice.invoiceNumber;
      const input = callback(orderId);
      await db.paymentAttempt.create({ data: { invoiceId: invoice.id, orderId, gateway: input.gateway, amount: input.amount } });
      await db.transactionCategory.create({ data: { id: tag, type: 'INCOME', name: tag } });
      await db.transaction.create({ data: {
        id: tag, categoryId: tag, amount: 1, type: 'INCOME', reference: 'INV-' + orderId, description: 'fixture',
      } });
      await assert.rejects(postGatewayInvoice(db, input), /مطابقة/);
      assert.deepEqual(await counts(invoice.id), ['PENDING', 0, 0, 0, 0]);
      assert.equal((await account()).balance, 150);
      await db.transaction.delete({ where: { id: tag } });
      const results = await Promise.all(Array.from({ length: 8 }, () => postGatewayInvoice(db, input)));
      assert.equal(results.filter(r => r.state === 'settled').length, 1);
      assert.deepEqual(await counts(invoice.id), ['PAID', 1, 1, 1, 1]);
      const user = await account();
      assert.deepEqual([user.balance, user.status, user.expiredAt], [3150, 'isolated', expiry]);
      assert.equal(await saveGatewayLink(db, invoice.id, orderId, input.gateway, 'https://example.invalid'), null);
      await assert.rejects(postGatewayInvoice(db, { ...input, transactionId: 'other' }), /ALREADY_SETTLED/);
    });

    await t.test('unresolved temporary numbers, wrong provider, amount and pending transfer rejected', async () => {
      const bill = await create('B');
      const data = { invoiceId: bill.id, orderId: bill.invoiceNumber, gateway: 'midtrans', amount: 3000, paymentToken: bill.paymentToken! };
      const proof = await db.paymentProof.create({ data: { invoiceId: bill.id, username: uid, amount: 3000 } });
      assert.equal((await reserveInvoicePayment(db, data)).state, 'conflict');
      await db.paymentProof.update({ where: { id: proof.id }, data: { status: 'rejected' } });
      assert.equal((await reserveInvoicePayment(db, data)).state, 'reserved');
      await assert.rejects(postGatewayInvoice(db, callback('TOPUP-TEMP-' + Date.now())), /UNRESOLVED/);
      await assert.rejects(postGatewayInvoice(db, { ...callback(data.orderId), gateway: 'other' }), /CONFLICT/);
      await assert.rejects(postGatewayInvoice(db, { ...callback(data.orderId), amount: 3500 }), /MISMATCH/);
      assert.equal((await db.paymentAttempt.findUniqueOrThrow({ where: { orderId: data.orderId } })).mismatchFlagged, true);
      assert.deepEqual(await counts(bill.id), ['PENDING', 0, 0, 0, 0]);
      assert.equal((await account()).balance, 3150);
    });

    await t.test('QRIS receipt remains visible on failure, retry closes it and only posts base amount', async () => {
      const invoice = await create('C', 'TOPUP', 'INV');
      const orderId = invoice.invoiceNumber + '-' + Date.now() + '-12345678';
      const qr = await db.qrisPending.create({ data: {
        orderId, invoiceId: invoice.id, id: tag + 'QR', userId: uid, baseAmount: 3000, uniqueAmount: 3017,
        expiresAt: new Date(+paidAt + 60000), qrString: 'test',
      } });
      const claims = await Promise.all([receiveQris(db, qr, 'test', paidAt), receiveQris(db, qr, 'test', paidAt)]);
      assert.equal(claims.filter(Boolean).length, 1);
      const input = { ...callback(orderId), transactionId: qr.id, gateway: 'qris_own' };
      await db.externalTask.create({ data: {
        entityType: 'invoice', entityId: invoice.id, operation: 'payment_topup', payload: { fixture: true },
      } });
      await assert.rejects(postGatewayInvoice(db, input), { code: 'P2002' });
      assert.deepEqual(await counts(invoice.id), ['PENDING', 0, 0, 0, 1]);
      assert.equal(await hasOpenGatewayPayment(db, invoice.id), true);
      assert.equal(await db.webhookLog.count({ where: { orderId, success: false, status: 'error' } }), 1);
      assert.equal((await account()).balance, 3150);
      await db.externalTask.deleteMany({ where: { entityId: invoice.id } });
      assert.equal((await postGatewayInvoice(db, input)).state, 'settled');
      assert.equal((await postGatewayInvoice(db, { ...input, paymentType: 'manual_retry' })).state, 'replay');
      assert.deepEqual(await counts(invoice.id), ['PAID', 1, 1, 1, 1]);
      assert.equal((await db.qrisPending.findUniqueOrThrow({ where: { orderId } })).status, 'paid');
      assert.equal(await db.webhookLog.count({ where: { orderId, success: true, status: 'settlement' } }), 1);
      assert.equal((await account()).balance, 6150);
      assert.deepEqual((await account()).expiredAt, expiry);
    });

    await t.test('renewal reactivates once and enqueues the device task without contacting it', async () => {
      const invoice = await create('D', 'RENEWAL', 'INV');
      const orderId = invoice.invoiceNumber + '-' + Date.now();
      const result = await Promise.all(Array.from({ length: 4 }, () => postGatewayInvoice(db, callback(orderId))));
      assert.equal(result.filter(r => r.state === 'settled').length, 1);
      const user = await account();
      assert.equal(user.status, 'active');
      assert.equal(user.balance, 6150);
      assert.equal(+user.expiredAt! - +expiry, 7 * 86400000);
      assert.equal(await db.externalTask.count({ where: { entityId: invoice.id, status: 'PENDING', operation: 'payment_activate' } }), 1);
    });

    await t.test('legacy package change keeps expiry, unsupported ADDON leaves no movement', async () => {
      const invoice = await create('E', 'ADDON', 'INV');
      assert.equal(canOpenGatewayCheckout(invoice, await account()), false);
      const orderId = 'INV-' + invoice.invoiceNumber + '-' + Date.now();
      assert.equal(await gatewayInvoiceId(db, orderId), invoice.id);
      await assert.rejects(postGatewayInvoice(db, callback(orderId)), /نوع الفاتورة/);
      assert.deepEqual(await counts(invoice.id), ['PENDING', 0, 0, 0, 0]);
      const before = await account();
      await db.invoice.update({ where: { id: invoice.id }, data: {
        additionalFees: { items: [{ metadata: { type: 'package_upgrade', oldPackageId: tag, newPackageId: tag + '2' } }] },
      } });
      assert.equal((await postGatewayInvoice(db, callback(orderId))).kind, 'PACKAGE');
      const after = await account();
      assert.deepEqual([after.expiredAt, after.balance, after.profileId], [before.expiredAt, before.balance, tag + '2']);
    });

    await t.test('one provider reference cannot fund two different subscribers concurrently', async () => {
      const other = uid + '2';
      await db.pppoeUser.create({ data: {
        id: other, username: other, name: other, phone: other, password: crypto.randomUUID(), balance: 0,
      } });
      const a = await create('F');
      const b = await create('G');
      await db.invoice.update({ where: { id: b.id }, data: { userId: other } });
      const inputs = [a, b].map(inv => ({ ...callback(inv.invoiceNumber), transactionId: tag + '-same' }));
      for (const bill of [a, b]) {
        await db.payment.create({ data: {
          id: crypto.randomUUID(), invoiceId: bill.id, status: 'pending', amount: 3000, method: 'midtrans',
        } });
      }
      const total = async () => (await db.pppoeUser.aggregate({
        where: { id: { in: [uid, other] } }, _sum: { balance: true },
      }))._sum.balance!;
      const before = await total();
      const attempts = await Promise.allSettled(inputs.map(input => postGatewayInvoice(db, input)));
      assert.equal(attempts.filter(r => r.status === 'fulfilled').length, 1);
      assert.equal(await total(), before + 3000);
      assert.equal(await db.invoice.count({ where: { id: { in: [a.id, b.id] }, status: 'PAID' } }), 1);
      assert.equal(await db.payment.count({ where: { invoiceId: { in: [a.id, b.id] }, status: 'completed' } }), 1);
      assert.equal(await db.transaction.count({ where: {
        reference: { in: ['INV-' + a.invoiceNumber, 'INV-' + b.invoiceNumber] },
      } }), 1);
    });
  } finally {
    const invoiceId = { startsWith: tag };
    const subscriberIds = { in: [uid, uid + '2'] };
    await db.webhookLog.deleteMany({ where: { orderId: { contains: tag } } });
    await db.qrisPending.deleteMany({ where: { invoiceId } });
    await db.paymentProof.deleteMany({ where: { invoiceId } });
    await db.externalTask.deleteMany({ where: { entityId: invoiceId } });
    await db.transaction.deleteMany({ where: { OR: [{ id: tag }, { pppoeUserId: subscriberIds }] } });
    await db.transactionCategory.deleteMany({ where: { id: tag } });
    await db.payment.deleteMany({ where: { invoiceId } });
    await db.paymentAttempt.deleteMany({ where: { invoiceId } });
    await db.invoice.deleteMany({ where: { userId: subscriberIds } });
    await db.pppoeUser.deleteMany({ where: { id: subscriberIds } });
    await db.pppoeProfile.deleteMany({ where: { id: { in: [tag, tag + '2'] } } });
    await db.$disconnect();
  }
});
