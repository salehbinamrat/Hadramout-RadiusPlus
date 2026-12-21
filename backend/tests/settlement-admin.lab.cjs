// Run from backend/ with node --conditions=react-server --import tsx --test tests/settlement-admin.lab.cjs.
// MariaDB only. Replace the session, external transports and Next.js wrapper,
// while executing the actual invoice routes, accounting service and database.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const {PrismaClient} = require('@prisma/client');
const {payRenewalFromWallet} = require('../src/server/finance/wallet-renewal.ts');
const {prepaidDueDate} = require('../src/server/services/billing/invoice-schedule.ts');
const {hasFirstPeriodInvoice} = require('../src/server/services/billing/first-period.ts');

test('Phase 1 | admin cash, activation & automatic renewal', async t => {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(process.env.V24_DISPOSABLE_DB, 'yes');
  assert.equal(url.host, '127.0.0.1:3306');
  assert.equal(url.pathname, '/phase1_admin');
  assert.equal(url.search, '');
  const db = new PrismaClient();
  const prefix = 'post'+crypto.randomUUID().slice(0,8);
  const plan = prefix+'P';
  const day = 86400000, now = new Date(), end = new Date(+now + day);
  let failAt = '', scope = {isGlobal:true,isDenied:false,userId:'cashier',allowedRouterIds:null};
  const client = db.$extends({query:{$allModels:{async $allOperations({model,operation,args,query}){
    const result = await query(args);
    if (failAt === model+'.'+operation) throw Error('INTENTIONAL_ROLLBACK');
    return result;
  }}}});
  const ok = async()=>{};
  const stubs = {
    'server-only':{}, 'next/server':{NextResponse:Response}, '@/server/db/client':{prisma:client},
    '@/server/middleware/api-auth':{requirePermission:async()=>({authorized:true,userId:'cashier',session:{}})},
    '@/server/auth/resolve-operator-scope':{resolveSessionOperatorScope:async()=>scope},
    '@/server/services/collector-notification.service':{notifyCollectorsCustomerPaid:ok},
    '@/server/services/notifications/dispatcher.service':{NotificationService:{notifyPaymentReceived:ok}},
    '@/server/services/notifications/push-templates.service':{}, '@/server/services/billing/invoice.service':{},
    '@/server/services/billing/regulatory-report.service':{remindRegulatoryDeadline:ok},
    '@/server/services/billing/transaction-customer.service':{linkTransactionCustomers:ok},
    '@/server/services/billing/collector-ledger-backfill.service':{backfillCollectorLedger:async()=>0},
    '@/server/services/installer.service':{parseInstallerFilter:()=>null,installerInvoiceWhere:()=>({})},
    '@/server/services/billing/invoice-filter.service':{buildInvoiceListWhere:()=>({userId:{startsWith:prefix}})},
    '@/lib/api-response':{ok:data=>Response.json(data),badRequest:error=>Response.json({error},{status:400}),
      serverError:error=>Response.json({error},{status:500})},
  };
  function loadModule(path) {
    const source = fs.readFileSync(path,'utf8');
    const js = ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
    const handlers={};
    new Function('exports','require',js)(handlers,key=>stubs[key] ?? require(key));
    return handlers;
  }
  const route=name=>loadModule('src/app/api/'+name+'/route.ts');
  const invoices=route('invoices'), bulk=route('pppoe/users/[id]/mark-paid');
  const put=(id, fields={})=>invoices.PUT({json:async()=>({id,status:'PAID',expectedAmount:3000,...fields})});
  const payAll=id=>bulk.POST(new Request('http://localhost/api/pppoe/users/'+id+'/mark-paid', {
    method:'POST', headers:{'Content-Type':'application/json'}, body:'{}',
  }), {params:Promise.resolve({id})});
  const account=(id,balance=150,status='isolated',createdAt=new Date(+now-50*day))=>db.pppoeUser.create({data:{
    id, username:id, name:id, phone:'', password:crypto.randomUUID(), status, balance,
    profileId:plan, expiredAt:end, autoRenewal:true, createdAt, subscriptionType:'PREPAID', snapshotMonthlyPrice:3000,
  }});
  const read=id=>db.pppoeUser.findUniqueOrThrow({where:{id},include:{profile:true}});
  const bill=(id,userId,invoiceType='RENEWAL',amount=3000)=>db.invoice.create({data:{
    id,userId,invoiceNumber:id,amount,baseAmount:amount,dueDate:prepaidDueDate(end),invoiceType,
  }});
  const state=async id=>{
    const inv = await db.invoice.findUniqueOrThrow({where:{id}, include:{user:true}});
    return [inv.status,inv.user.balance,inv.user.status,(inv.user.expiredAt-end)/day,
      await db.payment.count({where:{invoiceId:id}}),await db.transaction.count({where:{reference:'INV-'+inv.invoiceNumber}}),
      await db.externalTask.count({where:{entityId:id,operation:'payment_activate'}})];
  };
  const initial=['PENDING',150,'isolated',0,0,0,0];
  try {
    await db.pppoeProfile.create({data:{id:plan,name:plan,price:3000,groupName:plan,downloadSpeed:2,uploadSpeed:1,validityUnit:'DAYS',validityValue:7}});
    await t.test('D16 equal timestamps cross from unassigned invoices to both installers', async () => {
      const {invoiceRemainder}=require('../src/server/services/billing/list-window.ts');
      const ids=['A0','A1','A2','A3'].map(key=>prefix+'cursor'+key);
      const first=prefix+'tech1', second=prefix+'tech2';
      await db.installer.createMany({data:[first,second].map(id=>({id,name:id}))});
      for(const id of ids) {
        await account(id);
        await bill(id,id);
      }
      await db.invoice.updateMany({where:{id:{in:ids}},data:{createdAt:now}});
      await db.pppoeUser.update({where:{id:ids[0]},data:{installerId:first}});
      await db.pppoeUser.update({where:{id:ids[1]},data:{installerId:second}});
      const seen=[];
      let remaining={};
      for (let n=0;n<=ids.length;n++){
        const row=await db.invoice.findFirst({
          where:{AND:[{id:{in:ids}},remaining]},
          orderBy:[{user:{installer:{name:'asc'}}},{createdAt:'desc'},{id:'desc'}],
          select:{id:true,createdAt:true,user:{select:{installer:{select:{name:true}}}}},
        });
        if (!row) break;
        seen.push(row.id);
        remaining=invoiceRemainder(row,row.user.installer?.name??null);
      }
      assert.deepEqual(seen,[ids[3],ids[2],ids[0],ids[1]]);
      await db.invoice.deleteMany({where:{id:{in:ids}}});
      await db.pppoeUser.deleteMany({where:{id:{in:ids}}});
    });
    await t.test('all writes fail together, lost reply and 8 retries produce one posting; pending status visible',async()=>{
      const id=prefix+'A'; await account(id); await bill(id,id);
      const get=async()=> (await (await invoices.GET(new Request('http://localhost/api/invoices'))).json()).invoices.find(i=>i.id===id);
      const proof=await db.paymentProof.create({data:{invoiceId:id,username:id,amount:3000}});
      const pending=await get();
      assert.equal(pending.transferPending,true);
      assert.equal('collectorProof' in pending,false);
      assert.equal((await put(id)).status,409);
      assert.deepEqual(await state(id),initial);
      await db.paymentProof.update({where:{id:proof.id},data:{status:'rejected'}});
      assert.equal((await get()).transferPending,false);
      for(const target of ['invoice.updateMany','pppoeUser.updateMany','payment.create','transaction.create','externalTask.createMany']){
        failAt=target;
        assert.equal((await put(id)).status,500,target);
        assert.deepEqual(await state(id),initial,target);
      }
      failAt='';
      const responses=await Promise.all(Array.from({length:8},()=>put(id)));
      assert.deepEqual(responses.map(r=>r.status),Array(8).fill(200));
      const data=await Promise.all(responses.map(r=>r.json()));
      assert.equal(data.filter(r=>r.state==='settled').length,1);
      assert.equal((await (await put(id)).json()).state,'replay');
      assert.deepEqual(await state(id),['PAID',150,'active',7,1,1,1]);
      assert.equal((await get()).activationStatus,'PENDING');
      await db.externalTask.updateMany({where:{entityId:id,operation:'payment_activate'},data:{status:'DEAD'}});
      assert.equal((await get()).activationStatus,'DEAD');
      assert.equal((await put(id,{status:'PENDING'})).status,400);
      assert.deepEqual(await state(id),['PAID',150,'active',7,1,1,1]);
    });
    await t.test('cash TOPUP blocked for stale data, transfer or other scope; mixed shortcut rejects all',async()=>{
      const id=prefix+'B'; await account(id); await bill(id,id,'TOPUP'); await bill(id+'r',id);
      assert.equal((await payAll(id)).status,409);
      assert.equal((await put(id,{expectedAmount:100})).status,409);
      assert.equal((await put(id,{paymentMethod:'transfer'})).status,400);
      scope={...scope,isGlobal:false,allowedRouterIds:['unrelated']};
      assert.equal((await put(id)).status,403);
      scope={...scope,isGlobal:true,allowedRouterIds:null};
      assert.deepEqual(await state(id),initial);
      assert.equal((await put(id)).status,200);
      assert.deepEqual(await state(id),['PAID',3150,'isolated',0,1,1,0]);
      assert.deepEqual(await state(id+'r'),['PENDING',3150,'isolated',0,0,0,0]);
    });
    await t.test('parallel invoices for the same subscriber extend independently, and no TOPUP counts as first period',async()=>{
      const id=prefix+'C'; await account(id,150,'active',now); await bill(id,id,'TOPUP');
      assert.equal((await put(id)).status,200);
      assert.equal(await hasFirstPeriodInvoice(db,{id,createdAt:now}),false);
      await bill(id+'1',id); await bill(id+'2',id);
      const results=await Promise.all([put(id+'1'),put(id+'2')]);
      assert.deepEqual(results.map(r=>r.status),[200,200]);
      assert.deepEqual(await state(id+'2'),['PAID',3150,'active',14,1,1,0]);
    });
    await t.test('wallet renewal leaves unrelated TOPUP pending, offsets cash, survives retries and late failure',async()=>{
      const uid=prefix+'D'; await account(uid,6150); await bill(uid,uid); await bill(uid+'top',uid,'TOPUP');
      const user=await read(uid);
      const run=()=>client.$transaction(tx=>payRenewalFromWallet(tx,user,now));
      failAt='externalTask.createMany';await assert.rejects(run(),/INTENTIONAL_ROLLBACK/); failAt='';
      assert.deepEqual(await state(uid),['PENDING',6150,'isolated',0,0,0,0]);
      assert.equal((await run()).state,'settled');
      assert.equal(await run(),null);
      assert.deepEqual(await state(uid),['PAID',3150,'active',7,1,1,1]);
      assert.deepEqual(await state(uid+'top'),['PENDING',3150,'active',7,0,0,0]);
      const ledger=await db.transaction.findMany({where:{pppoeUserId:uid},orderBy:{amount:'asc'}});
      assert.deepEqual(ledger.map(t=>t.amount),[-3000,3000]);
    });
    await t.test('ambiguous renewals and pending claims block wallet deduction; no open bill creates a separate receipt',async()=>{
      const uid=prefix+'F';await account(uid,5000);const user=await read(uid);
      const run=()=>db.$transaction(tx=>payRenewalFromWallet(tx,user,now));
      await bill(uid,uid);
      await db.paymentProof.create({data:{invoiceId:uid,username:uid,amount:3000}});
      await assert.rejects(run(),/إثبات/);
      await bill(uid+'r',uid);
      await assert.rejects(run(),/مطابقة/);
      assert.deepEqual(await state(uid),['PENDING',5000,'isolated',0,0,0,0]);
      const other=prefix+'G';await account(other,5000);const fresh=await read(other);
      const paid=await db.$transaction(tx=>payRenewalFromWallet(tx,fresh,now));
      assert.deepEqual(await state(paid.invoice.id),['PAID',2000,'active',7,1,1,1]);
    });
    await t.test('one-day service is charged once even if the same cron runs again with a fresh snapshot',async()=>{
      const uid=prefix+'I'; await account(uid,6150,'active');
      await db.pppoeProfile.update({where:{id:plan},data:{validityValue:1}});
      try {
        const candidate=await read(uid);
        const receipt=await db.$transaction(tx=>payRenewalFromWallet(tx,candidate,now));
        assert.equal(receipt.state,'settled');
        const fresh=await read(uid);
        assert.equal(await db.$transaction(tx=>payRenewalFromWallet(tx,fresh,now)),null);
        assert.equal((await read(uid)).balance,3150);
      } finally { await db.pppoeProfile.update({where:{id:plan},data:{validityValue:7}}); }
    });
    await t.test('bulk settlement of two renewal bills writes two receipts and extends 14 days',async()=>{
      const uid=prefix+'H'; await account(uid); await bill(uid,uid);await bill(uid+'r',uid);
      assert.equal((await payAll(uid)).status,200);
      assert.deepEqual(await state(uid),['PAID',150,'active',14,1,1,1]);
      assert.deepEqual(await state(uid+'r'),['PAID',150,'active',14,1,1,0]);
    });
    await t.test('reconciliation ignores pending attempts but flags unbalanced reversals and orphan receipts',async()=>{
      const {runFinancialReconciliation}=loadModule('src/server/cron/financial-reconciliation.ts');
      const uid=prefix+'J';
      await account(uid);
      for(const status of ['pending','completed','reversed']){
        const id=uid+status;
        await bill(id,uid,'TOPUP');
        if(status==='reversed') await db.invoice.update({where:{id},data:{status:'CANCELLED'}});
        await db.payment.create({data:{id,invoiceId:id,amount:3000,method:'cash',status}});
      }
      const {issues}=await runFinancialReconciliation();
      const orphans=issues.filter(i=>i.type==='orphan_payment' && i.entityId.startsWith(uid));
      assert.deepEqual(orphans.map(i=>i.entityId).sort(),[uid+'completed',uid+'reversed']);
    });
  } finally {
    const users={startsWith:prefix};
    const ids=(await db.invoice.findMany({where:{userId:users},select:{id:true}})).map(row=>row.id);
    await db.externalTask.deleteMany({where:{entityType:'invoice',entityId:{in:ids}}});
    await db.transaction.deleteMany({where:{pppoeUserId:users}});
    await db.paymentProof.deleteMany({where:{invoiceId:{in:ids}}});
    await db.payment.deleteMany({where:{invoiceId:{in:ids}}});
    await db.invoice.deleteMany({where:{userId:users}});
    await db.pppoeUser.deleteMany({where:{id:users}});
    await db.installer.deleteMany({where:{id:{in:[prefix+'tech1',prefix+'tech2']}}});
    await db.pppoeProfile.deleteMany({where:{id:plan}});
    await db.$disconnect();
    // Imported billing services can also open the shared pool in this worker.
    const shared = require.cache[require.resolve('../src/server/db/client')]?.exports?.prisma;
    if (shared && shared !== db) await shared.$disconnect();
  }
});
