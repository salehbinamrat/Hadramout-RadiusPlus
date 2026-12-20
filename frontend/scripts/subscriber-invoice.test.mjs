import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { canInvoiceSubscriber, checkedPreview, issuedOneInvoice, subscriberInvoiceBody, validInvoiceMonth } from '../src/app/admin/pppoe/users/[id]/subscriber-invoice.ts';

const detail = readFileSync(new URL('../src/app/admin/pppoe/users/%5Bid%5D/page.tsx', import.meta.url), 'utf8');

test('subscriber invoice action cannot navigate to a missing route or the bulk generator', () => {
  assert.equal(detail.includes('/admin/invoices/create'), false, 'broken invoice link on the subscriber page');
  assert.doesNotMatch(detail, /href=\{?[`'"]\/admin\/invoices\?userId/);
  assert.match(detail, /hasPermission\('invoices\.create'\)/);
  assert.match(detail, /<SubscriberInvoiceDialog\b/);
});

const user = { id: 'customer-a', username: 'test01', name: 'مشترك', status: 'active', profile: { name: 'باقة الاختبار' } };
const month = '2026-12';
const quote = {
  userId: user.id, username: user.username, name: user.name, profileName: user.profile.name, targetMonth: month,
  token: 'a9'.repeat(32), amount: 12500, dueDate: '2026-12-31T08:00:00.000Z',
};

test('the selected account, status and create permission must all match', () => {
  assert.equal(canInvoiceSubscriber(user.id, user, true), true);
  assert.equal(canInvoiceSubscriber(user.id, { ...user, status: 'isolated' }, true), true);
  assert.equal(canInvoiceSubscriber(user.id, user, false), false);
  assert.equal(canInvoiceSubscriber('different-id', user, true), false);
  for (const changed of [{ status: 'blocked' }, { status: 'stop' }, { id: '' }, { id: ' ' }, { id: 'x'.repeat(192) }, { id: null }, { id: ['a'] }]) {
    const subscriber = { ...user, ...changed };
    assert.equal(canInvoiceSubscriber(subscriber.id, subscriber, true), false);
    assert.throws(() => subscriberInvoiceBody(subscriber, month, null));
  }
});

test('preview and confirmation omit legacy scope and target the same customer and billing period', () => {
  const body = { userId: user.id, targetMonth: month };
  assert.deepEqual(subscriberInvoiceBody(user, month, null), { ...body, preview: true });
  assert.deepEqual(subscriberInvoiceBody(user, month, { ...quote, scope: 'all', sendWa: true, skipExisting: false }),
    { ...body, previewToken: quote.token, skipExisting: true, sendWa: false });
  assert.throws(() => subscriberInvoiceBody(user, '2026-11', quote));
  for (const value of ['', '2026-1', '2026-13', '1999-12', '2101-01', null]) {
    assert.equal(validInvoiceMonth(value), false);
    assert.throws(() => subscriberInvoiceBody(user, value, null));
  }
  assert.ok(validInvoiceMonth('2000-01') && validInvoiceMonth('2100-12'));
});

test('unknown, stale, conflicting and incomplete previews cannot be used for issuance', () => {
  assert.throws(() => checkedPreview(user, month, undefined));
  for (const change of [
    { userId: 'customer-b' }, { username: 'other' }, { name: 'تغيير' }, { profileName: 'أخرى' },
    { targetMonth: '2026-11' }, { amount: -1 }, { amount: 1.2 }, { amount: '100' }, { amount: 2147483648 },
    { dueDate: 'invalid' }, { dueDate: '1' }, { token: '' }, { token: 'z'.repeat(64) }, { token: null },
  ]) {
    const changed = { ...quote, ...change };
    assert.throws(() => checkedPreview(user, month, changed));
    assert.throws(() => subscriberInvoiceBody(user, month, changed));
  }
});

test('only an unambiguous single issuance is shown as successful', () => {
  const receipt = { success: true, generated: 1, skipped: 0, notDue: 0, errors: [] };
  assert.equal(issuedOneInvoice(receipt), true);
  for (const reply of [null, {}, { success: true }, ...[
    { success: false }, { generated: 0 }, { generated: 2 }, { skipped: 1 }, { notDue: 1 },
    { errors: ['failure'] }, { errors: undefined },
  ].map(fields => ({ ...receipt, ...fields }))]) {
    assert.equal(issuedOneInvoice(reply), false);
  }
});
