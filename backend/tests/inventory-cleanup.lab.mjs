// Run explicitly against a disposable migrated MariaDB. No external routers or payment services.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { PrismaClient } from '@prisma/client';
import { expiredVoucherAction, deleteVoucherSelection } from '../src/server/services/voucher-deletion.ts';
import { removableOrderIds } from '../src/server/services/evoucher-cleanup.ts';

const url = new URL(process.env.TEST_DATABASE_URL);
assert.equal(url.protocol, 'mysql:');
assert.equal(url.hostname, '127.0.0.1');
assert.equal(url.pathname, '/phase1_stock');
assert.equal(url.search, '');
assert.equal(process.env.DATABASE_URL, url.href);
const db = new PrismaClient({ datasourceUrl: url.href });
const root = 'stock-' + randomUUID().slice(0, 8);
const scope = { userId: root, username: root, role: 'SUPER_ADMIN', isGlobal: true, isDenied: false, allowedRouterIds: null };
const siteA = root + '-a', siteB = root + '-b', batchCode = root + '-batch';
const id = n => root + '-' + n;
const ids = Array.from({length: 10}, (_, n) => id(n));
const filters = { routerId: siteA, profileId: root, batchCode, agentId: root, status: 'EXPIRED', search: root };
const preview = () => expiredVoucherAction(db, scope, { action: 'preview', filters });
const confirm = (snapshot, target = db) => expiredVoucherAction(target, scope, { action: 'delete', filters, snapshot });
const remaining = () => db.hotspotVoucher.count({ where: { profileId: root } });
const radcheckCount = () => db.radcheck.count({ where: { username: { in: ids }, nas_identifier: null } });
const profile = { id: root, name: root, costPrice: 10, sellingPrice: 50, speed:'1M', validityUnit: 'DAYS', validityValue: 1 };
const cancelled = id('cancel'), paid = id('paid'), attempted = id('attempt'), issued = id('issued');
const orderNumber = key => 'EVC-' + root + '-' + key;

// Invoke the actual route, replacing only its HTTP/auth adapters with a known operator.
function handler(path) {
  const source = readFileSync(new URL('../src/app/api/admin/evoucher/orders/' + path + 'route.ts', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const deps = {
    'next/server': {NextResponse: Response}, '@/server/db/client': {prisma:db},
    '@/server/middleware/api-auth': {requirePermission: async () => ({authorized:true, session:{user:scope}})},
    '@/server/auth/resolve-operator-scope': {resolveSessionOperatorScope: async () => scope},
    '@/server/services/evoucher-cleanup': {removableOrderIds},
  };
  const exports = {};
  new Function('exports','require',compiled)(exports, key => deps[key]);
  return exports;
}
const bulk = handler('bulk-delete/').POST;
const post = orderIds => bulk({json: async () => ({orderIds})});
try {
  await db.hotspotProfile.create({data: profile});
  await db.router.createMany({ data: [siteA, siteB].map((name,i) => ({
    id:name, name, shortname:name, ipAddress:'192.0.2.' + (i+1), nasname:'192.0.2.' + (i+1), secret:root,
  })) });
  await db.agent.create({ data: { id:root, name:root, phone:root } });
  await db.hotspotVoucher.createMany({ data: ids.map((code,i) => ({
    id:code, code, profileId:root, agentId:root, routerId:i<3?siteA:siteB, batchCode, status:'EXPIRED',
  })) });
  await db.radcheck.createMany({data:ids.map(username=>({username, attribute:'Session-Timeout', value:'60'}))});
  await db.radcheck.create({data:{username:id(2), attribute:'Session-Timeout', value:'75', nas_identifier:siteB}});
  const stale = await preview();
  assert.equal(stale.count, 3);
  await db.hotspotVoucher.update({where:{id:id(0)},data:{status:'ACTIVE'}});
  await assert.rejects(confirm(stale.snapshot), {code:'CONFLICT'});
  assert.equal(await remaining(), 10);
  assert.equal(await radcheckCount(), 10);
  const fresh = await preview();
  assert.equal(fresh.count, 2);
  // Force an exception after both voucher and RADIUS writes, before commit.
  const broken = db.$extends({query:{activityLog:{create:async () => {throw new Error('forced audit error');}}}});
  await assert.rejects(confirm(fresh.snapshot,broken), /forced audit error/);
  assert.equal(await remaining(), 10);
  assert.equal(await radcheckCount(), 10);
  const confirmations = await Promise.allSettled([confirm(fresh.snapshot),confirm(fresh.snapshot)]);
  assert.equal(confirmations.filter(x=>x.status==='fulfilled' && x.value.count===2).length,1);
  assert.equal(confirmations.filter(x=>x.status==='rejected' && ['CONFLICT','P2034'].includes(x.reason.code)).length,1);
  assert.equal(await remaining(),8);
  assert.equal(await radcheckCount(),8);
  assert.equal(await db.radcheck.count({where:{username:id(2),nas_identifier:siteB}}),1);
  assert.equal(await db.hotspotVoucher.count({where:{routerId:siteB}}),7);
  assert.equal(await db.hotspotVoucher.count({where:{routerId:siteA,status:'ACTIVE'}}),1);
  assert.equal(await db.activityLog.count({where:{userId:root,action:'DELETE_EXPIRED_VOUCHERS'}}),1);
  console.log('M02 PASS: 3 + 7, activation invalidates preview, audit failure rolls back both tables, concurrent confirmations delete 2 once, 1 active + 7 retained.');
  // Older imports can retain a booked sale/commission or agent sale after the status flag was reset.
  const alt = { ...filters, routerId: siteB };
  const noLinks = await expiredVoucherAction(db, scope, { action: 'preview', filters: alt });
  assert.equal(noLinks.count,7);
  await db.transactionCategory.create({data:{id:root, name:root, type:'INCOME'}});
  await db.transaction.createMany({data: ['VOUCHER-', 'COMMISSION-'].map((prefix,n)=>({
    id:id(n), categoryId:root, type:'INCOME', description:'fixture', amount:5, reference:prefix+id(n+3),
  }))});
  await db.agentSale.create({data:{id:'sale_'+id(5), agentId:root, voucherCode:id('legacy'), profileName:root, amount:5}});
  await assert.rejects(expiredVoucherAction(db, scope, {action:'delete', filters:alt, snapshot:noLinks.snapshot}), {code:'CONFLICT'});
  const linked = await expiredVoucherAction(db, scope, { action: 'preview', filters: alt });
  assert.equal(linked.protectedCount,3);
  assert.equal(linked.count,4);
  assert.equal(await remaining(),8);
  assert.equal(await radcheckCount(),8);
  console.log('M02 PASS: two ledger references and an agent sale invalidate preview, all linked records retained.');
  await db.voucherOrder.createMany({data:[cancelled,paid,attempted].map(key=>({
    id:key, orderNumber:orderNumber(key), profileId:root, customerName:root, customerPhone:root, totalAmount:50,
    status:key===paid?'PAID':'CANCELLED', paidAt:key===paid?new Date():null,
  }))});
  await db.webhookLog.create({data:{id:root, gateway:'fixture', orderId:orderNumber(attempted)+'-12345', status:'pending'}});
  await db.hotspotVoucher.create({data:{id:issued,code:issued,orderId:paid,profileId:root,status:'EXPIRED'}});
  await assert.rejects(deleteVoucherSelection(db,{id:issued}),{code:'PROTECTED'});
  const list=await (await handler('').GET()).json();
  assert.deepEqual(list.orders.filter(o=>o.profileId===root&&o.canDelete).map(o=>o.id),[cancelled]);
  for(const protectedId of [paid,attempted]) {
    assert.equal((await post([cancelled,protectedId])).status,409);
    assert.equal(await db.voucherOrder.count({where:{profileId:root}}),3);
    assert.equal(await db.hotspotVoucher.count({where:{orderId:paid}}),1);
  }
  const res = await Promise.all([post([cancelled]),post([cancelled])]);
  assert.deepEqual(res.map(r=>r.status).sort(),[200,409]);
  assert.equal(await db.activityLog.count({where:{userId:root,action:'BULK_DELETE_ORDERS'}}),1);
  assert.equal(await db.voucherOrder.count({where:{profileId:root}}),2);
  assert.equal(await db.hotspotVoucher.count({where:{orderId:paid}}),1);
  console.log('M05 PASS: mixed selections rejected, paid voucher and open gateway attempt retained, concurrent cleanup removes only eligible order once.');
} finally {
  try {
    await db.activityLog.deleteMany({where:{userId:root}});
    await db.radcheck.deleteMany({where:{username:{in:ids}}});
    await db.hotspotVoucher.deleteMany({where:{profileId:root}});
    await db.webhookLog.deleteMany({where:{id:root}});
    await db.voucherOrder.deleteMany({where:{profileId:root}});
    await db.hotspotProfile.deleteMany({where:{id:root}});
    await db.transaction.deleteMany({where:{categoryId:root}});
    await db.transactionCategory.deleteMany({where:{id:root}});
    await db.agent.deleteMany({where:{id:root}});
    await db.router.deleteMany({where:{id:{in:[siteA,siteB]}}});
  } finally { await db.$disconnect(); }
}
