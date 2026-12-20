import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { ManualTopupAttempt } from '../src/lib/manual-topup.ts';

const resolver = registerHooks({
  resolve(name, context, next) {
    if (name === './client' && context.parentURL?.endsWith('/lib/api/customer.ts')) {
      return next('./client.ts', context);
    }
    return next(name, context);
  },
});
const { customerApi } = await import('../src/lib/api/customer.ts');
resolver.deregister();

const cash = { amount: 10000, paymentMethod: 'CASH', note: 'private note' };
const receipt = status => ({ success: true, transaction: { id: 'id1', amount: cash.amount, status, reference: 'TOPUP-id1' } });
function storage(t) {
  const rows = new Map();
  let owner = 'subscriber-a';
  const values = {
    localStorage: { getItem: () => JSON.stringify({ id: owner }) },
    sessionStorage: { getItem: k => rows.get(k), setItem: (k, v) => rows.set(k, v), removeItem: k => rows.delete(k) },
  };
  for (const [name, value] of Object.entries(values)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => original ? Object.defineProperty(globalThis, name, original) : delete globalThis[name]);
  }
  return { rows, switchUser: id => { owner = id; } };
}

test('lost reply and reload retry one multipart request ID, then a new payment gets a new ID', async t => {
  const { rows } = storage(t);
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    assert.equal(path, '/api/customer/topup-request');
    assert.equal(options.method, 'POST');
    assert.deepEqual([...options.body.keys()].sort(), ['amount', 'note', 'paymentMethod', 'requestId']);
    sent.push(options.body.get('requestId'));
    if (sent.length === 1) throw new Error('lost reply');
    return Response.json(receipt(sent.length === 2 ? 'SUCCESS' : 'PENDING'));
  });
  const first = new ManualTopupAttempt();
  const request = first.submit(cash, customerApi.topupRequest);
  await assert.rejects(first.submit(cash, customerApi.topupRequest), /قيد الإرسال/);
  await assert.rejects(request, /lost reply/);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /^[a-f0-9]{32}$/);
  assert.equal(rows.size, 1);
  assert.doesNotMatch(JSON.stringify([...rows]), /private note|subscriber-a|CASH/);
  assert.equal(await new ManualTopupAttempt().submit(cash, customerApi.topupRequest), 'SUCCESS');
  assert.equal(sent[1], sent[0]);
  assert.equal(rows.size, 0);
  assert.equal(await new ManualTopupAttempt().submit(cash, customerApi.topupRequest), 'PENDING');
  assert.notEqual(sent[2], sent[1]);
});

test('amount, method, note, proof contents and subscriber distinguish attempts', async t => {
  const { switchUser } = storage(t);
  const proof = data => new File([data], 'private.jpg', { type: 'image/jpeg' });
  const draft = { ...cash, paymentMethod: 'TRANSFER', proof: proof('a') };
  const seen = [];
  async function tryWith(data) {
    await assert.rejects(new ManualTopupAttempt().submit(data, async ({ requestId }) => {
      seen.push(requestId);
      throw Error('timeout');
    }), /timeout/);
  }
  await tryWith(draft);
  await tryWith({ ...draft, proof: proof('a') });
  assert.equal(seen.shift(), seen[0]);
  await tryWith({ ...draft, proof: proof('b') });
  await tryWith({ ...draft, amount: 10001 });
  await tryWith({ ...draft, paymentMethod: 'EWALLET' });
  await tryWith({ ...draft, note: '' });
  switchUser('subscriber-b');
  await tryWith(draft);
  assert.equal(new Set(seen).size, 6);
});

test('unconfirmed receipt keeps the key in memory even when storage is denied', async t => {
  storage(t);
  t.mock.method(localStorage, 'getItem', () => { throw Error('blocked'); });
  const attempt = new ManualTopupAttempt();
  const keys = [];
  await assert.rejects(attempt.submit(cash, async ({ requestId }) => {
    keys.push(requestId);
    return { success: true };
  }), /التحقق/);
  assert.equal(await attempt.submit(cash, async ({ requestId }) => {
    keys.push(requestId);
    return receipt('FAILED');
  }), 'FAILED');
  assert.equal(keys[1], keys[0]);
  await assert.rejects(attempt.submit(cash, customerApi.topupRequest), /قيد الإرسال/);
});

test('reselecting identical proof after timeout preserves the key without tab storage', async t => {
  const { switchUser } = storage(t);
  t.mock.method(sessionStorage, 'getItem', () => { throw Error('blocked'); });
  t.mock.method(sessionStorage, 'setItem', () => { throw Error('blocked'); });
  const attempt = new ManualTopupAttempt();
  const seen = [];
  const submit = bytes => attempt.submit({ ...cash, paymentMethod: 'TRANSFER', proof: new File([bytes], 'same.jpg') },
    async ({ requestId }) => { seen.push(requestId); throw Error('lost'); });
  await assert.rejects(submit('a'), /lost/);
  await assert.rejects(submit('a'), /lost/);
  await assert.rejects(submit('b'), /lost/);
  switchUser('subscriber-b');
  await assert.rejects(submit('b'), /تغيّر حساب/);
  assert.equal(seen[0], seen[1]);
  assert.notEqual(seen[1], seen[2]);
  assert.equal(seen.length, 3);
});

test('a malformed receipt does not unlock a fresh payment on retry', async t => {
  storage(t);
  const attempt = new ManualTopupAttempt();
  const keys = new Set();
  for (const reply of [
    { ...receipt('PENDING'), success: 'false' },
    { success: true, transaction: { ...receipt('PENDING').transaction, id: '  ' } },
    { success: true, transaction: { ...receipt('PENDING').transaction, id: {} } },
  ]) {
    await assert.rejects(attempt.submit(cash, async input => {
      keys.add(input.requestId);
      return reply;
    }), /التحقق/);
  }
  assert.equal(await attempt.submit(cash, async input => {
    keys.add(input.requestId);
    return receipt('PENDING');
  }), 'PENDING');
  assert.equal(keys.size, 1);
});
