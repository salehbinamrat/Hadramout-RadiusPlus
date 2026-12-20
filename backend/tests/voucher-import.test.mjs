import { test } from 'node:test';
import assert from 'node:assert/strict';
import { importVoucherCsv, ImportFormatError } from '../src/server/services/radius/voucher-import.ts';

const batch = { batchCode: 'LAB', profileId: 'test', routerId: 'local' };
function fixture() {
  const saved = new Map();
  const db = { async $transaction(fn, opts) {
    assert.equal(opts.isolationLevel, 'Serializable');
    const staged = new Map(saved);
    const empty = { count: async () => 0 };
    const result = await fn({
      voucherCodeHistory: { findUnique: async () => null, createMany: async ({ data }) => ({ count: data.length }) },
      pppoeUser: empty, radcheck: empty, radreply: empty, radusergroup: empty, radacct: empty, radacctUsageArchive: empty,
      voucherIssueBatch: { async findUnique() { return null } },
      hotspotVoucher: {
        async findUnique({ where }) { return staged.get(where.code) },
        async create({ data }) { staged.set(data.code, data); return data },
      },
      hotspotProfile: { async findUniqueOrThrow() { return { isActive: true, costPrice: 1, sellingPrice: 2, resellerFee: 0 } } },
      staged,
    });
    for (const [key, value] of staged) saved.set(key, value);
    return result;
  }};
  return { saved, db };
}
const sync = async () => ({ success: true });

test('import commits a row only after its RADIUS writes succeed and supports exact retries', async () => {
  const { db, saved } = fixture();
  const csv = 'code\nA\nB\nC';
  const result = await importVoucherCsv(db, async (id, tx) => {
    const code = [...tx.staged.values()].find(r => r.id === id).code;
    if (code === 'A') throw new Error('internal diagnostic');
    return { success: code === 'C' };
  }, csv, batch);
  assert.deepEqual([...saved.keys()], ['C']);
  assert.equal(result.success, 1);
  assert.equal(result.failed, 2);
  assert.doesNotMatch(JSON.stringify(result), /internal diagnostic/);
  const retry = await importVoucherCsv(db, sync, csv, batch);
  assert.deepEqual([retry.imported, retry.reconciled, retry.failed, saved.size], [2,1,0,3]);
});

test('import refuses conflicting, assigned, used, sold or differently scoped vouchers', async () => {
  const { db, saved } = fixture();
  const csv = 'code\nA';
  await importVoucherCsv(db, sync, csv, batch);
  const first = saved.get('A');
  for (const changed of [{ status: 'ACTIVE' }, { firstLoginAt: new Date() }, { expiresAt: new Date() },
    { agentId: 'a' }, { orderId: 'o' }, { lastUsedBy: 'test' }, { routerId: 'other' },
    { profileId: 'other' }, { batchCode: 'OTHER' }, { voucherType: 'different' }, { password: crypto.randomUUID() }]) {
    saved.set('A', { ...first, ...changed });
    let called = false;
    const result = await importVoucherCsv(db, async () => { called = true; return sync() }, csv, batch);
    assert.equal(result.failed, 1);
    assert.equal(called, false);
  }
});

test('import validates all login modes, normalizes only codes and reads quoted CSV', async () => {
  const { db, saved } = fixture();
  const csv = ['code,password,voucherType','A١,,username-only','B,B,same','C," x,١ ",different',
    'D,,different','E,E,different','F,z,username_only','G,,unknown','A1,,same','H,X,same','I,X'].join('\r\n');
  const result = await importVoucherCsv(db, sync, csv, batch);
  assert.equal(result.success, 3);
  assert.deepEqual(result.errors.map(e => e.line), [5,6,7,8,9,10,11]);
  assert.equal(saved.get('A1').voucherType, 'username_only');
  assert.equal(saved.get('B').password, null);
  assert.equal(saved.get('C').password, ' x,١ ');
  assert.doesNotMatch(JSON.stringify(result), /x,١/);
});

test('reject malformed, ambiguous and empty imports before writes', async () => {
  const { db, saved } = fixture();
  for (const csv of ['code', 'name\nA', 'code,code\nA,A', 'code,voucherType,loginMode\nA,,', 'code\n"abc']) {
    await assert.rejects(importVoucherCsv(db, sync, csv, batch), ImportFormatError);
  }
  assert.equal(saved.size, 0);
});
