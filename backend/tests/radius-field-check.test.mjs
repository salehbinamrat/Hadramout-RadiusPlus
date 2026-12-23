import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fieldCheck } from '../src/server/services/radius/field-check.ts';

const now = new Date('2026-12-21T12:10:00.350Z');
const ago = (n) => new Date(+now - n);
const address = '192.0.2.1';
const sample = {
  id: 'a'.repeat(32),
  time: ago(30000),
  outcome: 'ACCEPT',
  source: address,
  declared: '192.0.2.3',
  card: 1n,
  sessionKey: 'b'.repeat(32),
  ack: null,
  started: ago(30350),
  updated: ago(5000),
  accounted: ago(29000),
  stopped: null,
  closed: null,
  inputBytes: 9007199254740993n,
  outputBytes: 0n,
};
async function read(...rows) {
  const db = {
    $queryRaw: async (sql, ...args) => {
      if (sql[0].startsWith('SELECT UTC_TIMESTAMP')) return [{ now }];
      const query = sql.join('?');
      assert.match(query, /source_ip IN \(\?,\?\)/);
      assert.match(query, /ORDER BY created_at,id LIMIT 31/);
      assert.match(query, /r.acctuniqueid=t.session_key AND r.nasipaddress=t.source_ip/);
      assert.match(query, /BINARY r.username=BINARY v.code/);
      assert.deepEqual(args, ['west', address, address, ago(60000), now]);
      return rows;
    },
  };
  return fieldCheck(db, 'west', [address], +ago(60000));
}

test('field report bounds the result, limits the reference and preserves exact octets including zero', async () => {
  const rows = Array.from({ length: 31 }, (_, i) => ({ ...sample, sessionKey: String(i).padStart(32, 'b') }));
  const report = await read(...rows);
  assert.equal(report.truncated, true);
  assert.equal(report.samples.length, 30);
  const [result] = report.samples;
  assert.equal(result.status, 'active');
  assert.equal(result.ref, 'aaaaaaaa');
  assert.equal(result.inputBytes, '9007199254740993');
  assert.equal(result.outputBytes, '0');
  assert.equal(result.differentAddress, true);
  assert.doesNotMatch(JSON.stringify(report), /a{32}|b{31}/);
  assert.equal((await read({ ...sample, source: '192.0.2.55' })).samples.length, 0);
  assert.equal((await read({ ...sample, inputBytes: null })).samples[0].inputBytes, null);
});

test('card evidence distinguishes missing, rejected, stale and administrative closure from a measured Stop', async () => {
  const missing = { sessionKey: null, accounted: null };
  for (const [attrs, status] of [
    [{ ...missing, time: ago(14999) }, 'waiting'],
    [{ ...missing, time: ago(15000) }, 'missing'],
    [{ outcome: 'AUTH' }, 'rejected'],
    [{ outcome: 'PENDING' }, 'pending'],
    [{ outcome: 'unrecognized' }, 'pending'],
    [{ card: 0n }, 'other'],
    [{ started: null }, 'mismatch'],
    [{ started: ago(31000) }, 'mismatch'],
    [{ updated: ago(-1) }, 'mismatch'],
    [{ outputBytes: -5n }, 'mismatch'],
    [{ closed: ago(3000) }, 'mismatch'],
    [{ closed: ago(3000), cause: 'NAS-Reboot' }, 'reboot'],
    [{ closed: ago(6000), cause: 'NAS-Reboot' }, 'mismatch'],
    [{ closed: ago(-1000), cause: 'NAS-Reboot' }, 'mismatch'],
    [{ closed: ago(3000), cause: 'NAS-Reboot', stopped: ago(3000), ack: 0n }, 'ended'],
    [{ closed: ago(3000), stopped: ago(2000) }, 'mismatch'],
    [{ stopped: ago(3000) }, 'mismatch'],
    [{ closed: ago(3000), stopped: ago(3000), ack: 0n }, 'ended'],
    [{ time: ago(950000), started: ago(920000), updated: ago(900000), accounted: ago(915000) }, 'stale'],
  ]) {
    const [row] = (await read({ ...sample, ...attrs })).samples;
    assert.equal(row.status, status);
    if (!['ended', 'stale'].includes(status)) assert.equal(row.inputBytes, null);
    if (status === 'ended') assert.equal(row.ack, false);
  }
  const duplicates = (await read(sample, { ...sample, id: 'c'.repeat(32) })).samples;
  assert.ok(duplicates.every((r) => r.status === 'mismatch' && r.inputBytes === null));
});
