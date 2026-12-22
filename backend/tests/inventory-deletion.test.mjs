import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { expiredVoucherAction, deleteVoucherSelection, escapeVoucherSearch, voucherCreationRange } from '../src/server/services/voucher-deletion.ts';
const scope = { isGlobal: false, isDenied: false, userId: 'operator', allowedRouterIds: ['r1', 'r2'] };
const filters = { routerId: 'r1', profileId: 'p', batchCode: 'b', agentId: 'a', status: 'EXPIRED', search: 'Q' };
const row = (id, extra = {}) => ({
  id, code: 'Q' + id, status: 'EXPIRED', routerId: 'r1', profileId: 'p', batchCode: 'b', agentId: 'a',
  updatedAt: new Date('2025-08-01T00:00:00Z'), profile: { name: 'Test' }, ...extra,
});
const source = relative => readFileSync(new URL(relative, import.meta.url), 'utf8');

// The fake transaction only publishes its log on commit. No calls to a live database or router.
function fixture(rows = [row('1')]) {
  const history = { sales: [], orders: [], ledger: [], sessions: [], archived: [] };
  const committed = [];
  const writes = [];
  const db = {
    activityLog: { create: async () => {} },
    hotspotVoucher: {
      findMany: async ({ where, take }) => {
        if (where.status) assert.deepEqual(where, {
          status: 'EXPIRED', routerId: 'r1', agentId: 'a', batchCode: 'b', profileId: 'p', code: { contains: 'Q' },
        });
        assert.equal(where.routerId, 'r1');
        return rows.slice(0, take);
      },
      deleteMany: async ({ where }) => {
        const [original, ids] = where.AND;
        assert.equal(original.routerId, 'r1');
        writes.push(['vouchers', ids.id.in]);
        return { count: ids.id.in.length };
      },
    },
    agentSale: { groupBy: async () => history.sales },
    voucherOrder: { findMany: async () => history.orders },
    transaction: { groupBy: async () => history.ledger },
    radacct: { groupBy: async () => history.sessions },
    radacctUsageArchive: { findMany: async () => history.archived },
    pppoeUser: { findFirst: async () => null },
    radusergroup: { findMany: async ({ where }) => where.username ? [
      { username: 'Q1', groupname: 'hotspot-test-Q1' }, { username: 'Q1', groupname: 'hotspot-old-Q1' },
      { username: 'Q1', groupname: 'operator-shared' },
    ] : [{ groupname: 'hotspot-old-Q1' }] },
    radgroupreply: { deleteMany: async ({ where }) => writes.push(['groups', where.groupname.in]) },
    async $transaction(fn, options) {
      assert.equal(options.isolationLevel, 'Serializable');
      try {
        const result = await fn(db);
        committed.push(...writes);
        return result;
      } finally {
        writes.length = 0;
      }
    },
  };
  for (const table of ['radcheck', 'radreply', 'radusergroup']) {
    db[table] ??= {};
    db[table].deleteMany = async ({ where }) => {
      assert.equal(where.nas_identifier, null);
      writes.push([table, where.username.in]);
    };
  }
  const preview = () => expiredVoucherAction(db, scope, { action: 'preview', filters });
  const confirm = snapshot => expiredVoucherAction(db, scope, { action: 'delete', filters, snapshot });
  return { db, rows, history, committed, preview, confirm };
}

test('a creation day uses exclusive next midnight in Aden and cannot widen expired cleanup', async () => {
  assert.equal(voucherCreationRange(undefined), undefined);
  const day = voucherCreationRange('2028-02-29');
  assert.deepEqual(day, { gte: new Date('2028-02-28T21:00:00Z'), lt: new Date('2028-02-29T21:00:00Z') });
  for (const invalid of [null, '', 'all', '2027-02-29', '2028-04-31', '2028-02-29Z', '2028-02-29 00:00', ['2028-02-29']]) {
    assert.throws(() => voucherCreationRange(invalid), {code: 'VALIDATION'});
  }
  const { db, committed } = fixture();
  db.hotspotVoucher.findMany = async ({where}) => {
    assert.equal(where.routerId, 'r1');
    assert.equal(where.status, 'EXPIRED');
    assert.deepEqual(where.createdAt, day);
    return [row('1')];
  };
  const dated = { ...filters, createdOn: '2028-02-29' };
  const {snapshot} = await expiredVoucherAction(db, scope, {action:'preview', filters:dated});
  db.hotspotVoucher.findMany = async () => [row('1')];
  await assert.rejects(expiredVoucherAction(db, scope, {action:'delete', filters, snapshot}), {code: 'CONFLICT'});
  assert.deepEqual(committed, []);
});

test('expired action refuses old bodyless requests, unknown filters, missing snapshots and broad/out-of-scope inputs', async () => {
  const { db, committed } = fixture();
  for (const body of [null, {}, { action: 'delete', filters }, { action: 'preview', filters: {} },
    { action: 'preview', filters: { ...filters, status: 'WAITING' } },
    { action: 'preview', filters: { ...filters, routerId: 'all' } },
    { action: 'preview', filters: { ...filters, agentId: '' } },
    { action: 'preview', filters: { ...filters, routerId: ['r1'] } },
    { action: 'preview', filters: { ...filters, typo: 'abc' } }]) {
    await assert.rejects(expiredVoucherAction(db, scope, body), { code: 'VALIDATION' });
  }
  await assert.rejects(expiredVoucherAction(db, scope, { action: 'preview', filters: { ...filters, routerId: 'r3' } }), { code: 'FORBIDDEN' });
  await assert.rejects(fixture(Array.from({ length: 2001 }, (_, i) => row(String(i)))).preview(), { code: 'VALIDATION' });
  assert.deepEqual(committed, []);
});

test('a preview is tied to the actor and exact current set, including new financial links', async () => {
  const { db, rows, history, committed, preview, confirm } = fixture();
  const { snapshot } = await preview();
  await assert.rejects(expiredVoucherAction(db, { ...scope, userId: 'other' }, { action: 'delete', filters, snapshot }), { code: 'CONFLICT' });
  rows[0] = row('2');
  await assert.rejects(confirm(snapshot), { code: 'CONFLICT' });
  rows[0] = row('1');
  history.sales.push({ voucherCode: 'Q1' });
  await assert.rejects(confirm(snapshot), { code: 'CONFLICT' });
  assert.deepEqual(committed, []);
});

test('expired cleanup retains used, ordered, sold and accounting-linked vouchers and shared RADIUS groups', async () => {
  const { history, preview, confirm, committed } = fixture([
    row('1'), row('2', { firstLoginAt: new Date() }), row('3', { orderId: 'o' }), row('4'), row('5'),
    row('6'), row('7'), row('8', { batchCode: 'ORDER' }), row('9', { lastUsedBy: 'device' }),
  ]);
  history.sales.push({ voucherCode: 'Q4' });
  history.ledger.push({ reference: 'Q5' });
  history.sessions.push({ username: 'Q6' });
  history.archived.push({ username: 'Q7' });
  history.orders.push({ orderNumber: 'ORDER' });
  const data = await preview();
  assert.deepEqual(committed, []);
  assert.equal(data.count, 1);
  assert.equal(data.protectedCount, 8);
  assert.deepEqual(await confirm(data.snapshot), { count: 1, protectedCount: 8 });
  assert.deepEqual(committed, [
    ['radcheck', ['Q1']], ['radreply', ['Q1']], ['radusergroup', ['Q1']],
    ['groups', ['hotspot-test-Q1']], ['vouchers', ['1']],
  ]);
});

test('ordinary deletes refuse partially authorized or historically linked batches and roll back cleanup errors', async () => {
  const { db, rows, committed, preview, confirm } = fixture();
  const where = { routerId: 'r1', id: { in: ['1', '2'] } };
  await assert.rejects(deleteVoucherSelection(db, where, 2), { code: 'CONFLICT' });
  rows.push(row('2', { status: 'SOLD' }));
  await assert.rejects(deleteVoucherSelection(db, where, 2), { code: 'PROTECTED' });
  rows.pop();
  const data = await preview();
  db.radreply.deleteMany = async () => { throw new Error('simulated cleanup failure'); };
  await assert.rejects(confirm(data.snapshot), /simulated cleanup failure/);
  await assert.rejects(deleteVoucherSelection(db, where, 1), /simulated cleanup failure/);
  assert.deepEqual(committed, []);
});


test('the confirmation expires after five minutes and query wildcards are literal', async () => {
  const { preview, confirm, committed } = fixture();
  const original = Date.now;
  const { snapshot } = await preview();
  try {
    Date.now = () => original() + 301000;
    await assert.rejects(confirm(snapshot), { code: 'CONFLICT' });
  } finally {
    Date.now = original;
  }
  assert.equal(escapeVoucherSearch('1%_'), '1\\%\\_');
  assert.deepEqual(committed, []);
});

test('web and mobile preview on a URL that cannot trigger the legacy unconditional POST', () => {
  const web = source('../../frontend/src/app/admin/hotspot/voucher/page.tsx');
  const app = source('../../mobile/admin_app/lib/features/resources/hotspot_resources.dart');
  for (const text of [web, app]) {
    assert.ok(text.includes("'/api/hotspot/voucher/delete-expired/scoped'"));
    assert.ok(!text.includes("'/api/hotspot/voucher/delete-expired'"));
    assert.match(text, /'preview'/);
    assert.match(text, /'delete'/);
    assert.match(text, /snapshot/);
    assert.match(text, /protectedCount/);
  }
  assert.ok(source('../../mobile/admin_app/lib/core/crud/crud_list_screen.dart').includes("'query': _query(1)"));
});
