// Only run in a disposable, migrated MariaDB database. Never use a live tenant.
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { importVoucherCsv } from '../src/server/services/radius/voucher-import';
import { syncVoucherToRadius } from '../src/server/services/radius/hotspot-sync.service';

async function run() {
  const url = new URL(process.env.DATABASE_URL!);
  assert.equal(process.env.V24_DISPOSABLE_DB, 'yes');
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.pathname, '/hadramout_import_lab');
  assert.equal(url.search, '');
  const db = new PrismaClient();
  try {
    const id = 'lab' + crypto.randomUUID().replaceAll('-', '').slice(0, 10);
    const batch = { batchCode: id, profileId: id, routerId: null };
    const csv = 'code,voucherType\n' + id + ',same';
    const groupname = 'hotspot-' + id + '-' + id;
    const counts = () => Promise.all([
      db.hotspotVoucher.count({ where: { code: id } }),
      db.radcheck.count({ where: { username: id } }),
      db.radusergroup.count({ where: { username: id } }),
      db.radgroupreply.count({ where: { groupname } }),
    ]);
    assert.deepEqual(await counts(), [0,0,0,0]);
    await db.hotspotProfile.create({ data: { id, name: id, costPrice: 1, sellingPrice: 2,
      speed: '', validityValue: 1, validityUnit: 'DAYS' } });
    let interrupt = true;
    let synced = 0;
    const attempt = () => importVoucherCsv(db, async (voucher, tx) => {
      const result = await syncVoucherToRadius(voucher, undefined, undefined, undefined, tx);
      assert.equal(result.success, true);
      synced++;
      if (interrupt) throw new Error('simulated failure after RADIUS writes');
      return result;
    }, csv, batch);
    assert.equal((await attempt()).failed, 1);
    assert.equal(synced, 1);
    assert.deepEqual(await counts(), [0,0,0,0]);
    interrupt = false;
    assert.equal((await attempt()).imported, 1);
    const expected = await counts();
    assert.deepEqual(expected.slice(0, 3), [1,1,1]);
    assert.ok(expected[3] >= 2);
    await db.radusergroup.deleteMany({ where: { username: id } });
    await db.hotspotProfile.update({ where: { id }, data: { sellingPrice: 3 } });
    assert.equal((await attempt()).reconciled, 1);
    assert.deepEqual(await counts(), expected);
    assert.equal((await db.hotspotVoucher.findUniqueOrThrow({ where: { code: id } })).snapshotSellingPrice, 2);
    assert.equal((await attempt()).reconciled, 1);
    assert.deepEqual(await counts(), expected);
    console.log('PASS MariaDB rollback, retry, repair, price snapshot and repeat', expected);
  } finally {
    await db.$disconnect();
  }
}
run().catch(() => { console.error('Voucher import lab failed'); process.exitCode = 1; });
