import {test} from 'node:test';
import assert from 'node:assert/strict';
import {notifyAfterCommit} from '../src/server/services/notifications/after-commit.ts';

test('delivery failures are isolated and never become receipt errors', async () => {
  const calls = [];
  const outcome = await notifyAfterCommit([
    () => { throw Error('private provider response'); },
    async () => { calls.push('admin'); },
    async () => { throw Error('private provider response'); },
    async () => { calls.push('balance'); },
  ]);
  assert.equal(outcome, 'incomplete');
  assert.deepEqual(calls, ['admin', 'balance']);
  assert.equal(await notifyAfterCommit([async () => {}]), 'settled');
});

test('a slow channel cannot delay a receipt indefinitely or trigger another send', async () => {
  const delayed = Promise.withResolvers();
  const calls = [];
  const outcome = await notifyAfterCommit([
    () => { calls.push('slow'); return delayed.promise; },
    async () => { calls.push('admin'); },
  ], 10);
  assert.equal(outcome, 'pending');
  delayed.reject(new Error('late delivery failure'));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ['slow','admin']);
});
