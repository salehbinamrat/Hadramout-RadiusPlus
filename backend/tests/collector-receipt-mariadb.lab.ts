// Disposable fixture only. Run from backend after migration with tsx. This
// test inspects queued work and never dispatches external operations.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { applyCollectorReceipt, parseCollection, submissionId } from '../src/server/finance/collector-receipt';

async function run() {
  assert.equal(process.env.DATABASE_URL, process.env.TEST_DATABASE_URL);
  assert.match(process.env.DATABASE_URL ?? '', /^mysql:\/\/fixture:fixture@127\.0\.0\.1:3306\/(?:phase1_receipts|phase1_qa|hadramout_schema_lab)$/);
  const { prisma: db } = await import('../src/server/db/client');
  const { settleInvoice, classifyInvoice } = await import('../src/server/finance/settle-invoice');
  const { decideManualReceipt, submitManualReceipt, attachManualProof } = await import('../src/server/finance/manual-receipt');
  const { reserveInvoicePayment } = await import('../src/server/finance/payment-reservation');
  const collectorId = randomUUID();
  const reviewerId = randomUUID();
  const profileId = randomUUID();
  const targetProfile = randomUUID();
  const users: string[] = [];
  const invoices: string[] = [];
  const day = 86_400_000;
  const expiredAt = new Date(Date.now() + 3 * day);
  const image = 'data:image/jpeg;base64,YQ==';
  async function fixture(invoiceType: 'TOPUP' | 'MONTHLY' | 'ADDON' = 'TOPUP', packageChange = false) {
    const userId = randomUUID();
    const invoiceId = randomUUID();
    users.push(userId);
    invoices.push(invoiceId);
    await db.pppoeUser.create({ data: {
      id: userId, username: userId, name: 'Collector lab', phone: '', password: randomUUID(),
      status: packageChange ? 'active' : 'isolated', profileId, expiredAt, subscriptionType: 'PREPAID', balance: 150,
      createdAt: new Date(Date.now() - 10 * day),
    } });
    const invoiceNumber = 'TEST-' + invoiceId;
    await db.invoice.create({ data: {
      id: invoiceId, invoiceNumber, userId, invoiceType, amount: 3000, baseAmount: 3000,
      paymentToken: invoiceId, dueDate: new Date(), status: 'OVERDUE',
      ...(packageChange && { additionalFees: { items: [{ metadata: {
        type: 'package_change', newPackageId: targetProfile, oldPackageId: profileId,
      } }] } }),
    } });
    const req = (method: 'transfer' | 'cash') => parseCollection({
      invoiceId, paymentMethod: method, expectedUserId: userId, expectedAmount: 3000,
      ...(method === 'transfer' && { collectorProof: image }),
    }, collectorId);
    const proof = () => db.paymentProof.findFirstOrThrow({ where: { invoiceId }, orderBy: { createdAt: 'desc' } });
    const review = async () => ({ kind: 'review', invoiceId, reviewerId, proofId: (await proof()).id,
      action: 'approve', reason: '' } as const);
    const manual = () => db.$transaction(tx => submitManualReceipt(tx, {
      invoiceId, userId, amount: 3000, paymentDate: new Date(), bankName: 'test', accountName: 'test',
    }, { id: userId }));
    const gateway = () => reserveInvoicePayment(db, {
      invoiceId, orderId: invoiceId, gateway: 'test', amount: 3000, paymentToken: invoiceId,
    });
    const details = async () => {
      const user = await db.pppoeUser.findUniqueOrThrow({ where: { id: userId } });
      const bill = await db.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
      const payments = await db.payment.findMany({ where: { invoiceId } });
      const ledger = await db.transaction.findMany({ where: { reference: 'INV-' + invoiceNumber } });
      const tasks = await db.externalTask.findMany({ where: { entityType: 'invoice', entityId: invoiceId } });
      return { user, bill, payments, ledger, tasks };
    };
    const expectTopup = async (method: string) => {
      const { user, bill, payments, ledger, tasks } = await details();
      assert.equal(bill.status, 'PAID');
      assert.equal(payments.length, 1);
      assert.equal(payments[0].method, method);
      assert.equal(payments[0].amount, 3000);
      assert.equal(ledger.length, 1);
      assert.equal(ledger[0].amount, 3000);
      assert.equal(ledger[0].type, 'INCOME');
      assert.equal(user.balance, 3150);
      assert.equal(user.status, 'isolated');
      assert.deepEqual(user.expiredAt, expiredAt);
      assert.equal(tasks.filter(t => t.operation === 'payment_topup').length, 1);
      assert.equal(tasks.filter(t => t.operation === 'payment_activate').length, 0);
      return { bill, ledger };
    };
    return { invoiceId, userId, req, proof, review, manual, gateway, details, expectTopup };
  }
  type Request = Parameters<typeof applyCollectorReceipt>[1];
  const apply = (request: Request, rollback = false) => db.$transaction(async tx => {
    const out = await applyCollectorReceipt(tx, request, {
      canAccess: () => true, classify: classifyInvoice, settle: settleInvoice,
    });
    if (rollback) throw Error('fixture rollback after all writes');
    return out;
  });
  try {
    for (const id of [profileId, targetProfile]) {
      await db.pppoeProfile.create({ data: {
        id, name: id, groupName: id, price: 3000, downloadSpeed: 1, uploadSpeed: 1,
        validityUnit: 'DAYS', validityValue: 7,
      } });
    }

    const cash = await fixture();
    const charges = await Promise.allSettled([apply(cash.req('cash')), apply(cash.req('cash'))]);
    assert.equal(charges.filter(r => r.status === 'fulfilled').length, 1);
    const cashResult = await cash.expectTopup('collector_cash');
    assert.equal(cashResult.bill.paidById, collectorId);
    assert.equal(cashResult.ledger[0].createdBy, collectorId);
    console.log('PASS cash TOPUP 150 + 3000 = 3150, parallel calls, unchanged service and one posting');

    const transfer = await fixture();
    const initial = await transfer.details();
    const submit = transfer.req('transfer');
    const submissions = await Promise.all([apply(submit), apply(submit)]);
    assert.equal(submissions.filter(r => r.state === 'pending' && !r.replay).length, 1);
    assert.equal(await db.paymentProof.count({ where: { invoiceId: transfer.invoiceId } }), 1);
    await assert.rejects(transfer.manual());
    assert.equal((await transfer.gateway()).state, 'conflict');
    await assert.rejects(apply(transfer.req('cash')));
    const review = await transfer.review();
    await assert.rejects(apply(review, true), /fixture rollback/);
    assert.deepEqual(await transfer.details(), initial);
    assert.equal((await transfer.proof()).status, 'pending');
    const decisions = await Promise.all([apply(review), apply({ ...review, reviewerId: 'second' })]);
    assert.equal(decisions.filter(r => r.state === 'settled').length, 1);
    assert.equal(decisions.filter(r => r.state === 'approved' && r.replay).length, 1);
    await assert.rejects(apply({ ...review, action: 'reject', reason: 'late' }));
    const accepted = await transfer.proof();
    const transferResult = await transfer.expectTopup('collector_transfer');
    assert.equal(transferResult.bill.paidById, collectorId);
    assert.equal(transferResult.ledger[0].createdBy, accepted.reviewedById);
    assert.ok(accepted.reviewedAt && [reviewerId, 'second'].includes(accepted.reviewedById!));
    console.log('PASS transfer TOPUP 150 + 3000 = 3150, duplicate submission, conflicting channels, full rollback, parallel approval and audit');

    const rejected = await fixture();
    const before = await rejected.details();
    await apply(rejected.req('transfer'));
    const reject = { ...await rejected.review(), action: 'reject', reason: 'incorrect amount' } as const;
    await apply(reject);
    assert.equal((await apply(reject)).replay, true);
    assert.deepEqual(await rejected.details(), before);
    assert.equal((await rejected.proof()).reviewedById, reviewerId);
    assert.equal((await rejected.proof()).rejectReason, reject.reason);
    await assert.rejects(apply(rejected.req('transfer')));
    console.log('PASS rejection, replay and unchanged overdue billing/service state');

    const changed = await fixture();
    await apply(changed.req('transfer'));
    const changedReview = await changed.review();
    await db.invoice.update({ where: { id: changed.invoiceId }, data: { invoiceType: 'MONTHLY' } });
    await assert.rejects(apply(changedReview), /تغيّرت بيانات الفاتورة/);
    assert.equal((await changed.proof()).status, 'pending');
    assert.equal((await changed.details()).payments.length, 0);
    const legacy = await fixture();
    await db.invoice.update({ where: { id: legacy.invoiceId }, data: {
      status: 'PAID', paymentMethod: 'transfer', paidById: collectorId, collectorProof: image, paidAt: new Date(),
    } });
    await db.paymentProof.create({ data: {
      invoiceId: legacy.invoiceId, amount: 3000, collectorId, username: legacy.userId, proofImage: image,
    } });
    const historical = await legacy.details();
    const old = await legacy.review();
    await assert.rejects(apply(old), /تحويل قديم/);
    await assert.rejects(apply({ ...old, action: 'reject', reason: 'legacy' }), /تحويل قديم/);
    assert.deepEqual(await legacy.details(), historical);
    assert.equal((await legacy.proof()).status, 'pending');
    console.log('PASS changed service blocked, legacy posted transfer preserved for manual reconciliation');

    const service = await fixture('MONTHLY');
    await apply(service.req('cash'));
    const paid = await service.details();
    assert.equal(paid.user.expiredAt?.getTime(), expiredAt.getTime() + 7 * day);
    assert.equal(paid.user.status, 'active');
    assert.equal(paid.user.balance, 150);
    assert.equal(paid.tasks.filter(t => t.operation === 'payment_activate').length, 1);
    const addon = await fixture('ADDON');
    await assert.rejects(apply(addon.req('cash')));
    await assert.rejects(apply(addon.req('transfer')));
    assert.equal((await addon.details()).payments.length, 0);
    const change = await fixture('ADDON', true);
    await apply(change.req('transfer'));
    await apply(await change.review());
    const switched = await change.details();
    assert.equal(switched.user.profileId, targetProfile);
    assert.deepEqual(switched.user.expiredAt, expiredAt);
    assert.equal(switched.user.balance, 150);
    console.log('PASS 7-day renewal, unsupported ADDON held, package transfer changes plan without extending expiry');

    const bank = await fixture();
    const saved = await bank.manual();
    await assert.rejects(bank.manual());
    await assert.rejects(apply(bank.req('transfer')));
    await assert.rejects(apply(bank.req('cash')));
    assert.equal((await bank.gateway()).state, 'conflict');
    const attachment = { id: saved.id, userId: saved.userId, invoiceId: saved.invoiceId, receiptImage: '/lab/test.jpg' };
    await db.$transaction(tx => attachManualProof(tx, attachment));
    const fresh = await db.manualPayment.findUniqueOrThrow({ where: { id: saved.id } });
    const decision = () => db.$transaction(tx => decideManualReceipt(tx, {
      ...attachment, action: 'APPROVE', actorId: reviewerId, updatedAt: fresh.updatedAt, reason: '',
    }, { id: saved.userId }));
    const approved = await Promise.all([decision(), decision()]);
    assert.equal(approved.filter(o => o.state === 'approved').length, 1);
    assert.equal(approved.filter(o => o.state === 'replay').length, 1);
    await assert.rejects(db.$transaction(tx => attachManualProof(tx, attachment)));
    assert.equal((await db.manualPayment.findUniqueOrThrow({ where: { id: saved.id } })).approvedBy, reviewerId);
    await bank.expectTopup('manual_transfer');
    const gateway = await fixture();
    assert.equal((await gateway.gateway()).state, 'reserved');
    await assert.rejects(gateway.manual());
    await assert.rejects(apply(gateway.req('transfer')));
    await assert.rejects(apply(gateway.req('cash')));
    console.log('PASS manual TOPUP, payment-channel exclusions, duplicate approval and late file upload blocked');
  } finally {
    const targets = { invoiceId: { in: invoices } };
    const proofs = await db.paymentProof.findMany({ where: targets, select: { id: true } });
    await db.activityLog.deleteMany({ where: { id: { in: proofs.map(p => submissionId(p.id)) } } });
    await db.externalTask.deleteMany({ where: { entityType: 'invoice', entityId: { in: invoices } } });
    await db.transaction.deleteMany({ where: { reference: { in: invoices.map(id => 'INV-TEST-' + id) } } });
    await db.paymentAttempt.deleteMany({ where: targets });
    await db.manualPayment.deleteMany({ where: targets });
    await db.payment.deleteMany({ where: targets });
    await db.paymentProof.deleteMany({ where: targets });
    await db.invoice.deleteMany({ where: { id: { in: invoices } } });
    await db.pppoeUser.deleteMany({ where: { id: { in: users } } });
    await db.pppoeProfile.deleteMany({ where: { id: { in: [profileId, targetProfile] } } });
    await db.$disconnect();
  }
}
run().catch(error => {
  console.error('Collector lab failed', error);
  process.exitCode = 1;
});
