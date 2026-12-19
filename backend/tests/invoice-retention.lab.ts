// Opt-in on disposable MariaDB only. From backend: node --import tsx --test tests/invoice-retention.lab.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { settleInvoice } from '../src/server/finance/settle-invoice';
import { reverseCashTopup, ReversalConflict, isReconciledReversal } from '../src/server/finance/invoice-reversal';
import { deleteManualLedgerRows, LedgerConflict } from '../src/server/finance/invoice-ledger-guard';
import { ADEN_OFFSET_MS } from '../src/server/finance/aden-period';

const url = new URL(process.env.DATABASE_URL || '');
assert.equal(url.protocol, 'mysql:');
assert.equal(url.hostname, '127.0.0.1');
assert.equal(url.pathname, '/phase1_inv');
assert.ok(!url.search && !url.hash);
const db = new PrismaClient();

test('M03: finance and balance are corrected as a unit after independent review', async t => {
  t.after(() => db.$disconnect());
  const [reviewer, clerk] = [randomUUID(), randomUUID()];
  for (const id of [reviewer, clerk]) {
    await db.adminUser.create({ data: { id, username: id, password: randomUUID(), name: 'Lab', role: 'SUPER_ADMIN' } });
  }
  const amount = 3000, reason = 'تسجيل قبض لم يتم بالخطأ';
  const expiredAt = new Date('2030-04-09T07:30:00.000Z');
  const entry = async (collector: boolean) => {
    const userId = randomUUID(), invoiceId = randomUUID(), invoiceNumber = 'TOPUP-' + invoiceId;
    await db.pppoeUser.create({ data: {
      id: userId, name: 'Lab', username: userId, password: randomUUID(), phone: '', balance: 150, expiredAt,
    }});
    await db.invoice.create({ data: {
      id: invoiceId, userId, amount, invoiceNumber, invoiceType: 'TOPUP', dueDate: new Date(),
    }});
    const paidAt = new Date();
    const result = await db.$transaction(tx => settleInvoice(tx, {
      invoiceId, paidAt, method: collector ? 'collector_cash' : 'cash', actorId: clerk,
      paidById: collector ? clerk : null, paymentMethod: 'cash', notes: 'Lab',
    }));
    assert.equal(result.state, 'settled');
    const input = { invoiceId, invoiceNumber, reason, amount };
    const snapshot = async () => {
      const invoice = await db.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
      const user = await db.pppoeUser.findUniqueOrThrow({ where: { id: userId } });
      const payment = await db.payment.findUniqueOrThrow({ where: { invoiceId } });
      const ledger = await db.transaction.findMany({ where: { pppoeUserId: userId }, orderBy: { amount: 'desc' } });
      const logs = await db.activityLog.findMany({ where: { action: 'INVOICE_TOPUP_REVERSED', metadata: { contains: invoiceId } } });
      return { user, invoice, payment, ledger, logs };
    };
    const before = await snapshot();
    assert.equal(before.user.balance, 3150);
    assert.deepEqual(before.user.expiredAt, expiredAt);
    assert.equal(before.ledger.length, 1);
    return { input, snapshot, before, userId, paidAt };
  };

  await t.test('independent reviewer, amount and reason are mandatory; late audit failure rolls back', async () => {
    const { input, snapshot, before } = await entry(false);
    await assert.rejects(reverseCashTopup(db, input, clerk), ReversalConflict);
    await assert.rejects(reverseCashTopup(db, { ...input, amount: 3001 }, reviewer), ReversalConflict);
    await assert.rejects(reverseCashTopup(db, { ...input, reason: ' ' }, reviewer), ReversalConflict);
    const fault = db.$extends({query: { activityLog: { async create() { throw Error('AUDIT_FAULT'); } }}});
    await assert.rejects(reverseCashTopup(fault as unknown as PrismaClient, input, reviewer), /AUDIT_FAULT/);
    assert.deepEqual(await snapshot(), before);
  });

  for (const collector of [false, true]) {
    await t.test('two simultaneous reversals preserve one original receipt and one correction, ' +
      (collector ? 'collector' : 'admin'), async () => {
      const { input, snapshot, before, userId } = await entry(collector);
      const outcomes = await Promise.allSettled([1, 2].map(() => reverseCashTopup(db, input, reviewer)));
      assert.equal(outcomes.filter(r => r.status === 'fulfilled').length, 1);
      assert.ok(outcomes.some(r => r.status === 'rejected' && r.reason instanceof ReversalConflict));
      const { invoice, payment, ledger, user, logs } = await snapshot();
      assert.equal(invoice.status, 'CANCELLED');
      assert.equal(payment.status, 'reversed');
      assert.equal(payment.id, before.payment.id);
      assert.equal(payment.notes, before.payment.notes);
      assert.equal(user.balance, 150);
      assert.deepEqual(user.expiredAt, expiredAt);
      assert.equal(ledger.length, 2);
      assert.deepEqual(ledger[0], before.ledger[0]);
      assert.ok(isReconciledReversal({ ...payment, invoice }, ledger));
      assert.equal(ledger.reduce((sum, row) => sum + row.amount, 0), 0);
      assert.equal(logs.length, 1);
      assert.equal(logs[0].userId, reviewer);
      assert.equal(JSON.parse(logs[0].metadata!).reason, reason);
      await assert.rejects(reverseCashTopup(db, input, reviewer), ReversalConflict);
      const manual = await db.transaction.create({ data: {
        id: randomUUID(), amount: 10, categoryId: ledger[0].categoryId, type: 'INCOME', description: 'Lab', pppoeUserId: userId,
      }});
      await assert.rejects(deleteManualLedgerRows(db, { pppoeUserId: userId }), LedgerConflict);
      await assert.rejects(deleteManualLedgerRows(db, { id: { in: [manual.id, ledger[1].id] } }, 2), LedgerConflict);
      assert.equal((await snapshot()).ledger.length, 3);
      assert.equal((await deleteManualLedgerRows(db, { id: manual.id }, 1)).count, 1);
      assert.equal((await snapshot()).ledger.length, 2);
      await assert.rejects(db.$transaction(tx => settleInvoice(tx, {
        invoiceId: invoice.id, method: 'cash', paymentMethod: 'cash', actorId: clerk, notes: '', paidAt: new Date(),
      })));
      assert.equal((await snapshot()).user.balance, 150);
    });
  }

  await t.test('changed wallet, legacy payment and settled collector day require review', async () => {
    const changed = await entry(false);
    await db.pppoeUser.update({ where: { id: changed.userId }, data: { balance: 3000 } });
    await assert.rejects(reverseCashTopup(db, changed.input, reviewer), ReversalConflict);
    assert.equal((await changed.snapshot()).user.balance, 3000);
    const legacy = await entry(false);
    await db.payment.update({ where: { invoiceId: legacy.input.invoiceId }, data: { notes: 'Legacy' } });
    await assert.rejects(reverseCashTopup(db, legacy.input, reviewer), ReversalConflict);
    const day = await entry(true);
    await db.collectorSettlementConfirmation.create({data: {
      collectorId: clerk, confirmedBy: reviewer, date: new Date(day.paidAt.getTime() + ADEN_OFFSET_MS).toISOString().slice(0,10),
    }});
    await assert.rejects(reverseCashTopup(db, day.input, reviewer), ReversalConflict);
    assert.deepEqual(await day.snapshot(), day.before);
  });
});
