import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canDisconnect, disconnectSessions } from '../src/app/admin/sessions/disconnect.ts';

const row = (id, router = 'a', sessionId = id) => ({ id, username: 'shared', sessionId, router: { id: router } });
const success = sessionId => ({ sessionId, success: true, method: 'coa', username: 'shared' });
function answer(...results) {
  const total = results.length;
  const successful = results.filter(result => result.success).length;
  return { success: successful === total, summary: { total, successful, failed: total - successful }, results };
}

test('only confirmed rows are cleared, even if results are reordered', async () => {
  const seen = [];
  const ids = await disconnectSessions([row('a'), row('b')], async body => {
    seen.push(body);
    return answer({ sessionId: 'b', success: false }, success('a'));
  });
  assert.deepEqual(seen, [{ routerId: 'a', sessionIds: ['a', 'b'] }]);
  assert.deepEqual([...ids], ['a']);
});

test('identical account and session identifiers on different routers are scoped independently', async () => {
  const seen = [];
  const rows = [row('1', 'a', '42'), row('2', 'b', '42'), row('3', 'b', 'local:b:pppoe:*1:shared')];
  const confirmed = await disconnectSessions(rows, async body => {
    seen.push(body);
    if (body.routerId === 'a') throw Error('timeout');
    return answer(success('42'), { ...success(rows[2].sessionId), method: 'api' });
  });
  assert.deepEqual(seen, [
    { routerId: 'a', sessionIds: ['42'] },
    { routerId: 'b', sessionIds: ['42', rows[2].sessionId] },
  ]);
  assert.deepEqual([...confirmed], ['2', '3']);
});

test('missing, ambiguous or unknown targets are never submitted', async () => {
  const blank = [row('1', 'unknown'), row('2', 'a', ''), { ...row('3'), router: null }];
  assert.ok(blank.every(s => !canDisconnect(s)));
  let sent = false;
  await disconnectSessions([...blank, row('4', 'b', 'same'), row('5', 'b', 'same')], async () => { sent = true; });
  assert.equal(sent, false);
  const confirmed = await disconnectSessions([row('4', 'b', 'same'), row('5', 'b', 'same'), row('6', 'b')], async body => {
    assert.deepEqual(body, { routerId: 'b', sessionIds: ['6'] });
    return answer(success('6'));
  });
  assert.deepEqual([...confirmed], ['6']);
});

test('a 200 response alone, mismatched identifiers, methods or totals cannot confirm a disconnect', async () => {
  for (const body of [
    {}, null, answer({ sessionId: '1', success: false }), answer(success('2')),
    answer({ ...success('1'), username: 'another' }), answer({ ...success('1'), method: 'api' }),
    { ...answer(success('1')), success: false }, { ...answer(success('1')), summary: { total: 1, successful: 0, failed: 1 } },
  ]) {
    assert.equal((await disconnectSessions([row('1')], async () => body)).size, 0);
  }
});
