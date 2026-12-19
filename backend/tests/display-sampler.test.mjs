import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createDisplaySampler, localAccountKey, localSessionCounts } from '../src/server/services/mikrotik/display-sampler.ts';

const row = (routerId, type) => ({routerId, type, username:'demo'});

test('one physical probe per router and protocol across 20 dashboard and list readers', async () => {
  const calls=[];
  let time=10000;
  const sample=createDisplaySampler(async (id,type)=>{
    calls.push([id,type]);
    await delay(10);
    return [row(id,type)];
  },{now:()=>time});
  const results=await Promise.all(Array.from({length:20},(_,i)=>sample(i%2?['a','b']:['b','b'], i%2?null:'pppoe')));
  assert.equal(calls.length,4);
  results.forEach(({sessions,freshness},i)=>{
    assert.equal(freshness.ready,i%2?4:1);
    if (!(i%2)) assert.deepEqual(sessions.map(s=>[s.routerId,s.type]),[['b','pppoe']]);
  });
  time+=300;
  const next=await sample(['a']);
  assert.equal(calls.length,4);
  assert.equal(next.freshness.oldestAgeMs,300);
  assert.equal(next.sessions[0].sampledAt,results[1].sessions[0].sampledAt);
  next.sessions[0].username='mutated';
  assert.equal((await sample(['a'])).sessions[0].username,'demo');
  sample.invalidate(['a'],'pppoe');
  await sample(['a']);
  assert.equal(calls.length,5);
});

test('expired rows are excluded during a slow refresh, and failure differs from a true empty reading', async () => {
  let now=1000, n=0, finish;
  const sample=createDisplaySampler(async (id,type)=>{
    n++;
    if (n===1) return [row(id,type)];
    if (n===2) {
      await new Promise(resolve=>{finish=resolve});
      throw new Error('fixture');
    }
    return [];
  },{now:()=>now,ttlMs:100,retryMs:20});
  const initial=await sample(['a'],'pppoe');
  now+=100;
  const late=await sample(['a'],'pppoe',10);
  assert.deepEqual(late.sessions,[]);
  assert.equal(late.freshness.ready,0);
  assert.equal(late.freshness.pending,1);
  assert.equal(late.freshness.stale,1);
  assert.equal(late.freshness.observations[0].sampledAt,initial.sessions[0].sampledAt);
  finish();
  const failed=await sample(['a'],'pppoe');
  assert.equal(failed.freshness.failed,1);
  assert.deepEqual(failed.sessions,[]);
  await sample(['a'],'pppoe');
  assert.equal(n,2);
  now+=20;
  const empty=await sample(['a'],'pppoe');
  assert.equal(empty.freshness.ready,1);
  assert.equal(empty.freshness.failed,0);
  assert.deepEqual(empty.sessions,[]);
});

test('bounded shared workers, foreign rows rejected, invalidated in-flight observations cannot repopulate the cache', async () => {
  let active=0, peak=0, calls=0;
  const sample=createDisplaySampler(async(id,type)=>{
    calls++;
    peak=Math.max(peak,++active);
    await delay(10);
    active--;
    return [row(id==='a'?'b':id,type)];
  },{concurrency:2});
  const first=sample(['a','b'],'pppoe');
  sample.invalidate(['b']);
  const [result,others]=await Promise.all([first,sample(['c','d','e'])]);
  assert.equal(result.freshness.failed,1);
  assert.equal(result.freshness.pending,1);
  assert.equal(result.sessions.length,0);
  assert.equal(others.freshness.ready,6);
  assert.equal(peak,2);
  assert.equal(calls,8);
  assert.equal((await sample(['b'],'pppoe')).freshness.ready,1);
  assert.equal(calls,9);
});

test('per-router identities distinguish devices and protocols, branch filtering never promotes a hotspot login to PPPoE', () => {
  const rows=[row('a','pppoe'),row('a','pppoe'),row('a','hotspot'),row('b','pppoe')];
  assert.deepEqual(localSessionCounts(rows),{pppoe:3,hotspot:1,pppoeUsers:2,hotspotUsers:1});
  assert.deepEqual(localSessionCounts(rows,new Set([localAccountKey(rows[0])])),{pppoe:2,hotspot:0,pppoeUsers:1,hotspotUsers:0});
});

test('independent protocols can be 3/4 ready and resolve without a duplicate probe', async () => {
  let release;
  const slow = new Promise(resolve => { release = resolve; });
  let calls = 0;
  const sample = createDisplaySampler(async (id, type) => {
    calls++;
    if (id === 'b' && type === 'hotspot') await slow;
    return [row(id,type)];
  }, {now: () => 5000});
  const first = await sample(['a','b'], null, 40);
  assert.equal(first.freshness.ready, 3);
  assert.equal(first.freshness.pending, 1);
  assert.equal(first.freshness.failed, 0);
  assert.deepEqual(localSessionCounts(first.sessions), {pppoe:2,hotspot:1,pppoeUsers:2,hotspotUsers:1});
  const retry = sample(['a','b']);
  release();
  const next = await retry;
  assert.equal(next.freshness.ready, 4);
  assert.equal(next.freshness.pending, 0);
  assert.deepEqual(localSessionCounts(next.sessions), {pppoe:2,hotspot:2,pppoeUsers:2,hotspotUsers:2});
  assert.equal(calls, 4);
});
