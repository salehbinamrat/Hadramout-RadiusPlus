import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { removableOrderIds } from '../src/server/services/evoucher-cleanup.ts';

const source = readFileSync(new URL('../src/app/api/admin/evoucher/orders/bulk-delete/route.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;

function fixture(isGlobal = true) {
  const orders = new Map([
    ['expired', {status:'EXPIRED'}], ['cancelled', {status:'CANCELLED'}],
    ['paid', {status:'PAID'}], ['pending', {status:'PENDING'}],
    ['paid-before-cancellation', {status:'CANCELLED', paidAt:new Date()}],
    ['issued', {status:'EXPIRED', vouchers:1}],
  ]);
  let writes = 0;
  const prisma = {
    async $transaction(job, options) {
      assert.equal(options.isolationLevel, 'Serializable');
      const tx = new Map(orders);
      const result = await job({
        activityLog: { create: async () => {} },
        hotspotVoucher: { groupBy: async () => [] },
        transaction: { groupBy: async () => [] },
        webhookLog: { groupBy: async () => [] },
        qrisPending: { findMany: async () => [] },
        voucherOrder: {
          async findMany({where}) {
            return where.id.in.filter(id => tx.has(id)).map(id => ({
              ...tx.get(id), id, orderNumber: 'EVC-' + id, vouchers: Array(tx.get(id).vouchers || 0),
            }));
          },
          async deleteMany({where}) {
          assert.deepEqual(where.vouchers, {none:{}});
          assert.equal(where.paidAt, null);
          assert.deepEqual(where.status.in, ['EXPIRED', 'CANCELLED']);
          for (const id of where.id.in) {
            const o = tx.get(id);
            if (o && !o.vouchers && !o.paidAt && where.status.in.includes(o.status)) tx.delete(id);
          }
          return {count: orders.size - tx.size};
        }},
      });
      for (const id of orders.keys()) if (!tx.has(id)) orders.delete(id);
      writes++;
      return result;
    },
  };
  const deps = {
    'next/server': {NextResponse: Response},
    '@/server/db/client': {prisma},
    '@/server/middleware/api-auth': {requirePermission: async permission => {
      assert.equal(permission, 'invoices.delete');
      return {authorized:true, userId:'op', session:{user:{id:'op'}}};
    }},
    '@/server/auth/resolve-operator-scope': {resolveSessionOperatorScope: async () => ({isGlobal,isDenied:false})},
    '@/server/services/evoucher-cleanup': {removableOrderIds},
  };
  const exports = {};
  new Function('exports','require',compiled)(exports, key => deps[key]);
  const post = orderIds => exports.POST({json: async () => ({orderIds})});
  return {orders, post, writes: () => writes};
}

test('a changed, paid, pending or linked order prevents the entire cleanup', async () => {
  const {orders,post,writes} = fixture();
  for (const id of ['paid','pending','paid-before-cancellation','issued','gone']) {
    assert.equal((await post(['expired',id])).status,409);
    assert.equal(orders.size,6);
    assert.equal(writes(),0);
  }
  const result = await post(['expired','cancelled']);
  assert.equal(result.status,200);
  assert.equal((await result.json()).deleted,2);
  assert.equal(orders.size,4);
  assert.equal(writes(),1);
});

test('orders without router ownership require global scope and a bounded unique selection',async()=>{
  const scoped = fixture(false);
  assert.equal((await scoped.post(['expired'])).status,403);
  assert.equal(scoped.writes(),0);
  const {post,writes} = fixture();
  for (const ids of [null,[],['expired','expired'],[''],[{}],Array.from({length:501},(_,i)=>String(i))]) {
    assert.equal((await post(ids)).status,400);
  }
  assert.equal(writes(),0);
});

test('legacy batch, ledger, QR and timestamped gateway attempts protect cancelled orders', async () => {
  const db = {
    hotspotVoucher: { groupBy: async () => [{ batchCode: 'EVC-1900-0001' }] },
    transaction: { groupBy: async () => [{ reference: 'EVC-1900-0002' }] },
    webhookLog: { groupBy: async () => [{ orderId: 'EVC-1900-0003-111' }] },
    qrisPending: { findMany: async () => [{ orderId: 'EVC-1900-0004-123' }] },
  };
  const rows = [1,2,3,4,5].map(n => ({ id: String(n), orderNumber: 'EVC-1900-000' + n, status: 'CANCELLED', vouchers: [] }));
  assert.deepEqual([...await removableOrderIds(db, rows)], ['5']);
});
