import test from 'node:test';
import assert from 'node:assert/strict';
import { dispatchAfterAccounting as dispatch } from '../src/server/services/radius/accounting-dispatch.ts';

test('bound disconnect work, suppress duplicate cards and release capacity after failures', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let active = 0, peak = 0, completed = 0, duplicates = 0;
  const blocked = async () => {
    peak = Math.max(peak, ++active);
    await gate;
    active--;
    completed++;
  };
  const jobs = Array.from({ length: 64 }, (_, i) => dispatch('quota:' + i, blocked));
  assert.equal(active, 8);
  const trace = [];
  const saved = console.warn;
  try {
    console.warn = (...args) => trace.push(args.join(' '));
    await dispatch('quota:0', async () => { duplicates++; });
    await dispatch('quota:63', async () => { duplicates++; });
    await dispatch('quota:64', async () => { duplicates++; });
    assert.equal(trace.length, 1);
    assert.equal(duplicates, 0);
    release();
    await Promise.all(jobs);
    assert.equal(peak, 8);
    assert.equal(completed, 64);
    await dispatch('pause:private', async () => { throw Error('private'); });
    await dispatch('pause:private', blocked);
    assert.equal(completed, 65);
    assert.equal(trace.length, 2);
    assert.doesNotMatch(trace.join(' '), /private/);
  } finally {
    release();
    console.warn = saved;
  }
});
