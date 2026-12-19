import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dashboardReader } from '../src/server/services/mikrotik/dashboard-sessions.ts';

test('concurrent dashboard reads share device requests without leaking another scope', async () => {
  const calls = [];
  const read = dashboardReader(async (id, kind) => { calls.push(id+kind); return [id]; });
  const [all, one] = await Promise.all([read([{id:'a'},{id:'b'}]), read([{id:'b'}])]);
  assert.equal(calls.length, 4);
  assert.deepEqual(one, {sessions:['b','b'], incomplete:0});
  assert.equal(all.sessions.length, 4);
  await read([{id:'a'}]);
  assert.equal(calls.length, 6);
});

test('poll deadline retains good readings and late results cannot modify the response', async () => {
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  const read = dashboardReader(async (id, kind) => {
    if (id === 'failed') throw Error('offline');
    if (id === 'slow' && kind === 'pppoe') return pending;
    return [id];
  });
  const result = await read([{id:'slow'},{id:'ok'},{id:'failed'}], 10);
  assert.equal(result.incomplete, 2);
  assert.deepEqual([...result.sessions].sort(), ['ok','ok','slow']);
  finish(['late']);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(result.sessions.length, 3);
});

test('device concurrency is bounded and an empty successful read is a real zero', async () => {
  let running = 0;
  let max = 0;
  const read = dashboardReader(async () => {
    max = Math.max(++running, max);
    await new Promise(resolve => setImmediate(resolve));
    running--;
    return [];
  });
  assert.deepEqual(await read(Array.from({length:60}, (_,id)=>({id:String(id)}))), {sessions:[],incomplete:0});
  assert.equal(max,12);
});
