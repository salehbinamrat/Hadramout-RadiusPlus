// Input and state invariants. The separate MariaDB lab exercises the true
// settlement path, parallel connections, rollback and ledger constraints.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyCollectorReceipt, parseCollection, ReceiptConflict, submissionId } from '../src/server/finance/collector-receipt.ts';

const invoiceId = 'bill';
const userId = 'customer';
const collectorId = 'field';
const image = 'data:image/jpeg;base64,YQ==';
const target = { invoiceId, expectedAmount: 3000, expectedUserId: userId, expectedKind: 'TOPUP' };
const cash = parseCollection({ ...target, paymentMethod: 'cash' }, collectorId);
const transfer = parseCollection({ ...target, paymentMethod: 'transfer', collectorProof: image }, collectorId);
const approve = { kind: 'review', invoiceId, proofId: 'p1', reviewerId: 'finance', action: 'approve', reason: '' };
const reject = { ...approve, action: 'reject', reason: 'الصورة غير واضحة' };

function fixture() {
  const invoice = {
    id: invoiceId, invoiceNumber: '42', amount: 3000, status: 'OVERDUE', dueDate: new Date(0),
    invoiceType: 'TOPUP', additionalFees: null, user: { id: userId, username: 'subscriber', routerId: 'router' },
  };
  const proofs = [];
  const logs = [];
  const settlements = [];
  const matches = (row, where) => Object.entries(where).every(([k, v]) => row[k] === v);
  const tx = {
    $queryRaw: async () => [{ userId }],
    invoice: { findUnique: async () => invoice },
    manualPayment: { findFirst: async () => null },
    paymentAttempt: { findFirst: async () => null },
    qrisPending: { findFirst: async () => null },
    activityLog: {
      create: async ({ data }) => logs.push(data),
      findUnique: async ({ where }) => logs.find(l => matches(l, where)),
    },
    paymentProof: {
      findFirst: async ({ where }) => proofs.find(p => matches(p, where)),
      create: async ({ data }) => {
        const proof = { ...data, id: 'p' + (proofs.length + 1) };
        proofs.push(proof);
        return proof;
      },
      findUnique: async ({ where }) => proofs.find(p => matches(p, where)),
      updateMany: async ({ where, data }) => {
        const row = proofs.find(p => matches(p, where));
        if (!row) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      },
    },
  };
  const run = (request, canAccess = true) => applyCollectorReceipt(tx, request, {
    canAccess: user => canAccess && user.routerId === 'router',
    classify: bill => bill.invoiceType,
    settle: async (db, input) => {
      assert.equal(db, tx);
      assert.equal(proofs.some(p => p.status === 'pending'), false);
      settlements.push(input);
      return { state: 'settled', kind: invoice.invoiceType };
    },
  });
  return { run, invoice, proofs, logs, settlements };
}

test('collector submission validates method, photo, subscriber and amount', () => {
  for (const body of [
    {}, { paymentMethod: 'transfer' }, { paymentMethod: 'transfer', collectorProof: '  ' },
    { paymentMethod: 'discount' }, { paymentMethod: 'cash', collectorProof: image },
    { paymentMethod: 'cash', expectedAmount: 3000.1 }, { paymentMethod: 'cash', expectedUserId: 2 },
  ]) assert.throws(() => parseCollection({ invoiceId, ...body }, collectorId), ReceiptConflict);
});

test('collector rejects stale or out of scope requests before creating a proof or payment', async () => {
  const { run, invoice, proofs, settlements } = fixture();
  for (const mismatch of [{ expectedKind: 'RENEWAL' }, { expectedAmount: 150 }, { expectedUserId: 'another' }]) {
    await assert.rejects(run({ ...cash, ...mismatch }), ReceiptConflict);
  }
  await assert.rejects(run(transfer, false), { status: 403 });
  invoice.status = 'CANCELLED';
  await assert.rejects(run(transfer), ReceiptConflict);
  assert.deepEqual([proofs.length, settlements.length], [0, 0]);
});

test('collector transfer creates only one pending claim and retains a service snapshot', async () => {
  const { run, proofs, logs, settlements } = fixture();
  assert.deepEqual(await run(transfer), { state: 'pending', replay: false });
  assert.deepEqual(await run(transfer), { state: 'pending', replay: true });
  await assert.rejects(run(cash), ReceiptConflict);
  await assert.rejects(run({ ...transfer, collectorId: 'different' }), ReceiptConflict);
  assert.equal(proofs.length, 1);
  assert.equal(logs[0].id, submissionId(proofs[0].id));
  assert.equal(JSON.parse(logs[0].metadata).invoiceType, 'TOPUP');
  assert.equal(logs[0].metadata.includes(image), false);
  assert.equal(settlements.length, 0);
});

test('approval credits the original collector while retaining the independent reviewer', async () => {
  const { run, proofs, settlements } = fixture();
  await run(transfer);
  await assert.rejects(run({ ...approve, reviewerId: collectorId }), { status: 403 });
  assert.equal((await run(approve)).state, 'settled');
  assert.equal((await run(approve)).replay, true);
  await assert.rejects(run(reject), ReceiptConflict);
  assert.equal(proofs[0].reviewedById, 'finance');
  assert.equal(settlements.length, 1);
  assert.equal(settlements[0].paidById, collectorId);
  assert.equal(settlements[0].actorId, 'finance');
  assert.equal(settlements[0].method, 'collector_transfer');
  assert.deepEqual(settlements[0].paidAt, proofs[0].reviewedAt);
});

test('rejection requires a reason, permits a new receipt, never posts service', async () => {
  const { run, proofs, settlements } = fixture();
  await run(transfer);
  await assert.rejects(run({ ...reject, reason: '  ' }), ReceiptConflict);
  assert.equal((await run(reject)).state, 'rejected');
  assert.equal((await run(reject)).replay, true);
  assert.equal(proofs[0].rejectReason, reject.reason);
  await assert.rejects(run(approve), ReceiptConflict);
  await assert.rejects(run(transfer), ReceiptConflict);
  await run({ ...transfer, proofImage: 'data:image/png;base64,Yg==' });
  assert.equal(proofs.length, 2);
  assert.equal(settlements.length, 0);
});

test('customer history derives the channel from the posted method, not the existence of a row', async () => {
  const { invoicePaymentSource } = await import('../src/server/finance/payment-source.ts');
  const bill = { status: 'PAID', paymentMethod: null, paidById: null, manualPayments: [{ status: 'REJECTED' }] };
  for (const [method, source] of [
    ['collector_cash', 'collector_cash'], ['collector_transfer', 'collector_transfer'],
    ['wallet', 'wallet'], ['manual_transfer', 'manual'], ['cash', 'cash'], ['qris_own', 'gateway'],
  ]) {
    assert.equal(invoicePaymentSource({ ...bill, payments: [{ method }] }), source);
  }
  assert.equal(invoicePaymentSource({ ...bill, status: 'PENDING', payments: [{ method: 'cash' }] }), null);
});
