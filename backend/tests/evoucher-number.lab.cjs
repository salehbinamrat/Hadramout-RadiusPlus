// Run on a migrated disposable phase2_orders schema. Only delivery is simulated.
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {readFileSync} = require('node:fs');
const {randomBytes} = require('node:crypto');
const ts = require('typescript');
const {PrismaClient} = require('@prisma/client');
const service = require('../src/server/services/evoucher-order.ts');
const {createVoucherOrder} = service;
test('M13 | independent daily numbering, cleanup, concurrency and retry', async () => {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(process.env.V24_DISPOSABLE_DB, 'yes');
  assert.equal(process.env.TEST_DATABASE_URL, url.href);
  assert.equal(url.host, '127.0.0.1:3306');
  assert.equal(url.pathname, '/phase2_orders');
  assert.equal(url.search, '');
  const db = new PrismaClient();
  const id = 'demo-order-' + crypto.randomUUID();
  const today = '20261219', tomorrow = '20261220', imported = '20261221';
  const days = [today, tomorrow, imported];
  const at = new Date('2026-12-19T20:59:59.999Z');
  const next = new Date(+at+1);
  const base = 'https://example.invalid';
  const input = {profileId:id, customerName:'Demo', customerPhone:'000000000',customerEmail:null,
    expectedSellingPrice:200, quantity:1};
  const buy = (data=input,clock=at) => createVoucherOrder(db, data, base, clock);
  const counter = async day => (await db.voucherOrderDay.findUniqueOrThrow({where:{day}})).lastNumber;
  const notify = [];
  const source = readFileSync('src/app/api/evoucher/purchase/route.ts','utf8');
  const deps = {
    'next/server': {NextResponse: Response}, '@/server/db/client': {prisma:db},
    '@/server/services/evoucher-order': {...service, createVoucherOrder:(db,data) => createVoucherOrder(db,data,base,next)},
    '@/server/services/notifications/voucher-order-notify.service': {
      sendVoucherOrderMessage:async (_,o) => {notify.push(o.orderNumber); throw Error('no external provider');}},
  };
  const mod = {};
  new Function('exports','require',ts.transpileModule(source,{compilerOptions:{
    target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText)(mod,key => deps[key]);
  const post = data => mod.POST({json:async () => ({...data,notificationMethod:'whatsapp'})});
  let seeded = false;
  try {
    assert.equal(await db.voucherOrder.count(),0);
    assert.equal(await db.voucherOrderDay.count(),0);
    await db.hotspotProfile.create({data:{
      id,name:id,costPrice:150,sellingPrice:200,speed:'2M',validityUnit:'DAYS',validityValue:7}});
    seeded = true;
    const ids=[];
    for (let i=1;i<=20;i++) {
      const {order} = await buy();
      assert.equal(order.orderNumber,'EVC-20261219-'+String(i).padStart(4,'0'));
      ids.push(order.id);
    }
    const eligible = {id:{in:ids.slice(0,10)}};
    await db.voucherOrder.updateMany({where:eligible,data:{status:'CANCELLED'}});
    assert.equal((await db.voucherOrder.deleteMany({where:{...eligible,status:'CANCELLED'}})).count,10);
    const pair = await Promise.all([buy(), buy()]);
    const numbers = pair.map(x=>x.order.orderNumber).sort();
    assert.deepEqual(numbers,['EVC-20261219-0021','EVC-20261219-0022']);
    console.log('20 orders, cancelled and removed 1–10, simultaneous purchases:', numbers);
    const highest={orderNumber:numbers[1]};
    await db.voucherOrder.update({where:highest,data:{status:'EXPIRED'}});
    await db.voucherOrder.delete({where:highest});
    assert.equal((await buy()).order.orderNumber,'EVC-20261219-0023');
    console.log('Highest order removed. Next is 0023, no reuse.');
    const failed = db.$extends({query:{voucherOrder:{async create({args,query}){
      await query(args);throw Error('ORDER_WRITE_FAILURE');
    }}}});
    await assert.rejects(createVoucherOrder(failed,input,base,at),/ORDER_WRITE_FAILURE/);
    assert.equal(await counter(today),23n);
    assert.equal(await db.voucherOrder.count(),12);
    const key = randomBytes(32).toString('hex');
    const request = {...input,requestKey:key, quantity:2};
    const responses=await Promise.all(Array.from({length:6},()=>post(request)));
    assert.deepEqual(responses.map(r=>r.status).sort(),[200,200,200,200,200,201]);
    const records=await Promise.all(responses.map(r=>r.json()));
    assert.equal(new Set(records.map(r=>r.order.paymentLink)).size,1);
    assert.equal(new Set(records.map(r=>r.order.id)).size,1);
    assert.equal(records[0].order.totalAmount,400);
    assert.deepEqual(notify,['EVC-20261220-0001']);
    assert.equal(await counter(tomorrow),1n);
    assert.equal((await post({...request,quantity:3})).status,409);
    assert.equal((await post({...request,requestKey:'bad'})).status,400);
    await db.hotspotProfile.update({where:{id},data:{sellingPrice:500}});
    assert.equal((await post(input)).status,409);
    const again=await (await post(request)).json();
    assert.equal(again.order.totalAmount,400);
    assert.equal(notify.length,1);
    assert.equal(await counter(tomorrow),1n);
    await assert.rejects(buy(request,new Date(+next+86400000)),{status:409});
    console.log('Aden midnight reset, six concurrent retries, one order, one notification attempt; stale price, expired replay and forced rollback checked.');
    const firstImport = {...input,expectedSellingPrice:500};
    await db.voucherOrder.createMany({data:['9999','10005'].map(n=>({
      id:crypto.randomUUID(), orderNumber:'EVC-'+imported+'-'+n, profileId:id,
      customerName:'Demo',customerPhone:'demo',totalAmount:200,status:'CANCELLED',
    }))});
    const burst=await Promise.all(Array.from({length:12},()=>buy(firstImport,new Date(+next+86400000))));
    assert.deepEqual(burst.map(o=>o.order.orderNumber).sort(),Array.from({length:12},(_,i)=>'EVC-20261221-'+(10006+i)));
    console.log('Imported gap, numeric suffix >9999 and 12 concurrent allocations verified.');
  } finally {
    if(seeded) {
      await db.voucherOrder.deleteMany({where:{profileId:id}});
      await db.voucherOrderDay.deleteMany({where:{day:{in:days}}});
      await db.hotspotProfile.delete({where:{id}});
    }
    await db.$disconnect();
  }
});
