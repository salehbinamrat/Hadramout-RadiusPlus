import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDisplaySampler } from '../src/server/services/mikrotik/display-sampler.ts';

const incomplete = ({ freshness }) => new Set(freshness.observations
  .filter(o => o.status !== 'ready').map(o => o.routerId)).size;

test('concurrent dashboard reads share device requests without leaking another scope', async () => {
  const calls = [];
  const read = createDisplaySampler(async (id, type) => { calls.push(id+type); return [{routerId: id, type}]; });
  const [all, one] = await Promise.all([read(['a','b']), read(['b'])]);
  assert.equal(calls.length, 4);
  assert.deepEqual(one.sessions.map(r => r.routerId), ['b','b']);
  assert.equal(incomplete(one), 0);
  assert.equal(all.sessions.length, 4);
  await read(['a']);
  assert.equal(calls.length, 4);
  read.invalidate(['a']);
  await read(['a']);
  assert.equal(calls.length, 6);
});

test('poll deadline retains good readings and late results cannot modify the response', async () => {
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  const read = createDisplaySampler(async (id, type) => {
    if (id === 'failed') throw Error('offline');
    if (id === 'slow' && type === 'pppoe') return pending;
    return [{routerId: id, type}];
  });
  const result = await read(['slow','ok','failed'], null, 50);
  assert.equal(incomplete(result), 2);
  assert.equal(result.freshness.failed, 2);
  assert.equal(result.freshness.pending, 1);
  assert.deepEqual(result.sessions.map(r => r.routerId).sort(), ['ok','ok','slow']);
  finish([{routerId:'slow', type:'pppoe'}]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(result.sessions.length, 3);
  assert.equal(result.freshness.pending, 1);
  assert.equal((await read(['slow'])).freshness.ready, 2);
});

test('device concurrency is bounded and an empty successful read is a real zero', async () => {
  let running = 0;
  let max = 0;
  const read = createDisplaySampler(async () => {
    max = Math.max(++running, max);
    await new Promise(resolve => setImmediate(resolve));
    running--;
    return [];
  });
  const result = await read(Array.from({length:60}, (_,id)=>String(id)));
  assert.deepEqual(result.sessions, []);
  assert.equal(incomplete(result), 0);
  assert.equal(result.freshness.ready, 120);
  assert.equal(max, 8);
});
