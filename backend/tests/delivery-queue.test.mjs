import os from 'node:os';
import path from 'node:path';
import { rmSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ResilientDeliveryQueue,
  computeBackoffMs,
} from '../src/server/notifications/delivery-queue.ts';

test('DeliveryQueue: exponential backoff scales predictably and respects ceiling', () => {
  assert.equal(computeBackoffMs(1, 1000, 10_000), 1000);
  assert.equal(computeBackoffMs(2, 1000, 10_000), 2000);
  assert.equal(computeBackoffMs(3, 1000, 10_000), 4000);
  assert.equal(computeBackoffMs(10, 1000, 10_000), 10_000);
});

test('DeliveryQueue: deduplicates repeat alerts within TTL and retries transient failures to success', async () => {
  let clock = 1_000_000;
  const q = new ResilientDeliveryQueue({
    baseDelayMs: 500,
    defaultMaxAttempts: 3,
    dedupeTtlMs: 60_000,
    now: () => clock,
  });

  assert.equal(
    q.enqueue({ id: 'j1', channel: 'whatsapp', recipient: '9677' + '0'.repeat(8), payload: { msg: 'hi' }, dedupeKey: 'inv:1' }),
    true,
  );
  // Duplicate within TTL is suppressed
  assert.equal(
    q.enqueue({ id: 'j2', channel: 'whatsapp', recipient: '9677' + '0'.repeat(8), payload: { msg: 'hi' }, dedupeKey: 'inv:1' }),
    false,
  );

  let calls = 0;
  const flakyDispatcher = async () => {
    calls += 1;
    if (calls === 1) throw new Error('temporary gateway timeout');
  };

  // Attempt 1 fails and schedules retry at clock + 500
  const r1 = await q.processDue(flakyDispatcher);
  assert.equal(r1.failed, 1);
  assert.equal(q.getMetrics().retried, 1);

  // Before backoff expires, nothing is processed
  clock += 200;
  const r2 = await q.processDue(flakyDispatcher);
  assert.equal(r2.processed, 0);

  // After backoff expires, attempt 2 succeeds
  clock += 400;
  const r3 = await q.processDue(flakyDispatcher);
  assert.equal(r3.succeeded, 1);
  assert.equal(q.getMetrics().sent, 1);
  assert.equal(q.getMetrics().deduplicated, 1);
  assert.equal(q.getDeadLetters().length, 0);
});

test('DeliveryQueue: moves permanently failing jobs to bounded dead-letter queue', async () => {
  let clock = 10_000;
  const q = new ResilientDeliveryQueue({
    baseDelayMs: 100,
    defaultMaxAttempts: 2,
    now: () => clock,
  });

  q.enqueue({ id: 'bad-1', channel: 'telegram', recipient: '12345', payload: {} });
  const alwaysFail = async () => {
    throw new Error('chat not found');
  };

  await q.processDue(alwaysFail);
  clock += 150;
  await q.processDue(alwaysFail);

  assert.equal(q.getMetrics().deadLettered, 1);
  assert.equal(q.getDeadLetters()[0].job.id, 'bad-1');
  assert.equal(q.getDeadLetters()[0].lastError, 'chat not found');
});

test('ResilientDeliveryQueue: persists pending jobs and deduplication keys across restarts', async () => {
  const tmpFile = path.join(os.tmpdir(), `hr-queue-test-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
  try {
    const q1 = new ResilientDeliveryQueue({ storageFilePath: tmpFile, now: () => 10_000 });
    assert.equal(
      q1.enqueue({
        id: 'job-persist-1',
        channel: 'whatsapp',
        recipient: '+9677' + '0'.repeat(8),
        dedupeKey: 'inv:501:due',
        payload: { message: 'تذكير بالفاتورة' },
      }),
      true,
    );

    // Simulate process restart with a fresh queue instance pointing to the same storage file
    const q2 = new ResilientDeliveryQueue({ storageFilePath: tmpFile, now: () => 10_500 });
    assert.equal(q2.getMetrics().pending, 1);

    // Deduplication survives restart
    assert.equal(
      q2.enqueue({
        id: 'job-persist-dup',
        channel: 'whatsapp',
        recipient: '+9677' + '0'.repeat(8),
        dedupeKey: 'inv:501:due',
        payload: { message: 'تذكير مكرر' },
      }),
      false,
    );

    const dispatched = [];
    const res = await q2.processDue(async (job) => {
      dispatched.push(job.id);
    });
    assert.equal(res.succeeded, 1);
    assert.deepEqual(dispatched, ['job-persist-1']);

    // After restart again, queue stays drained (zero duplicate sends)
    const q3 = new ResilientDeliveryQueue({ storageFilePath: tmpFile, now: () => 11_000 });
    assert.equal(q3.getMetrics().pending, 0);
  } finally {
    rmSync(tmpFile, { force: true });
  }
});
