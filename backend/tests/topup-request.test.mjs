import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legacyTopup, maxProofSize, parseTopupForm, serializeTopup } from '../src/server/finance/topup-request.ts';

function form(amount = '10000', method = 'CASH') {
  const data = new FormData();
  data.append('amount', amount);
  data.append('paymentMethod', method);
  return data;
}

test('manual top-up demands one whole amount in wallet range, no duplicate fields', () => {
  for (const value of ['9999', '-10000', '1e5', '10000.80', '10000x', '2147483648', '']) {
    assert.ok(parseTopupForm(form(value)).error);
  }
  const data = form();
  data.append('amount', '15000');
  assert.ok(parseTopupForm(data).error);
  assert.equal(parseTopupForm(form('2147483647')).amount, 2147483647);
  assert.equal(parseTopupForm(form('10000', 'نقدي')).paymentMethod, 'CASH');
});

test('bank and e-wallet proofs are bounded, cash and mobile free-text methods remain supported', () => {
  assert.ok(parseTopupForm(form('10000', '')).error);
  for (const method of ['TRANSFER', 'EWALLET', 'تحويل بنكي']) {
    const data = form('10000', method);
    assert.ok(parseTopupForm(data).error);
    data.set('proof', new File(['fixture'], 'proof.jpg'));
    assert.equal(parseTopupForm(data).paymentMethod, method);
    data.set('proof', new File([new Uint8Array(maxProofSize + 1)], 'proof.jpg'));
    assert.ok(parseTopupForm(data).error);
  }
});

const original = {
  id: 'txn-10', category: { name: 'DEPOSIT_REQUEST', type: 'INCOME' }, amount: 10000, createdAt: new Date(0),
  createdBy: 'subscriber', type: 'INCOME', reference: 'TOPUP-subscriber-10', pppoeUserId: null,
};
const details = { status: 'PENDING', pppoeUserId: 'subscriber', requestedBy: 'عميل', paymentMethod: 'CASH' };
const row = { ...original, notes: JSON.stringify(details) };

test('a receipt, foreign entry or ambiguous old record cannot become a reviewable request', () => {
  for (const change of [
    { notes: null }, { notes: '{' }, { notes: '{}' }, { notes: 'null' }, { type: 'EXPENSE' },
    { id: 'fin-txn-10' }, { reference: 'TOPUP-APPROVED-txn-10' }, { reference: 'INV-10' },
    { createdBy: 'someone-else' }, { pppoeUserId: 'someone-else' },
    { category: { name: 'other', type: 'INCOME' } },
    { notes: JSON.stringify({ ...details, status: 'UNKNOWN' }) },
    { notes: JSON.stringify({ ...details, approvedAt: 'yesterday' }) },
    { notes: JSON.stringify({ ...details, source: 'topup_request_approval' }) },
  ]) assert.equal(legacyTopup({ ...row, ...change }), null);
});

test('legacy decision identity, status and timestamp survive list serialization', () => {
  assert.equal(serializeTopup(legacyTopup(row)).status, 'PENDING');
  const approvedAt = new Date(123).toISOString();
  const old = legacyTopup({ ...row, notes: JSON.stringify({
    ...details, status: 'SUCCESS', approvedBy: 'reviewer', approvedAt,
  }) });
  const view = serializeTopup(old);
  assert.equal(view.user.id, 'subscriber');
  assert.equal(view.status, 'SUCCESS');
  assert.equal(view.metadata.approvedAt, approvedAt);
  assert.equal(view.metadata.approvedBy, 'reviewer');
  assert.equal(view.metadata.rejectedAt, null);
});
