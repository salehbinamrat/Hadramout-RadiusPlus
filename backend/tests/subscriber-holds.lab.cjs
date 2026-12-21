// Use an empty migrated disposable MariaDB database on loopback. No device or notification transports.
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {randomUUID} = require('node:crypto');

test('subscriber holds, promises, atomic NAS writes and settlement', async t => {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(process.env.V24_DISPOSABLE_DB, 'yes');
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.pathname, '/phase4_radius');
  assert.equal(process.env.DATABASE_URL, process.env.TEST_DATABASE_URL);
  const db = globalThis.prisma = new (require('@prisma/client').PrismaClient)();
  t.after(() => db.$disconnect());
  assert.equal(await db.pppoeUser.count(), 0, 'use a fresh, empty lab database');
  const ignored = async () => {};
  let scope = {isGlobal:true,isDenied:false,allowedRouterIds:null};
  for (const [key, exports] of Object.entries({
    '@/server/auth/collector-auth': {verifyCollector:async()=>({id:'field',name:'Lab'})},
    '@/server/auth/collector-scope': {getCollectorScope:async()=>({}),inScope:()=>true},
    '@/server/services/notifications/event-notices.service': {notifyAdmins:ignored,pushToCustomer:ignored},
    '@/server/middleware/api-auth': {requirePermission:async p=>({authorized:p==='customers.isolate',session:{}})},
    '@/server/auth/resolve-operator-scope': {resolveSessionOperatorScope:async()=>scope},
    '@/server/services/radius/coa-handler.service': {disconnectPPPoEUser:ignored, addToMikrotikAddressList:ignored},
    '@/server/services/notifications/isolation-notice.service': {sendIsolationNotice:ignored},
    '@/server/services/notifications/push-templates.service': {pushInvoiceCreated:ignored},
    '@/server/services/notifications/dispatcher.service': {NotificationService:{notifyInvoicesGenerated:ignored}},
    '@/server/services/external-task-processor.service': {processSingleTask:async ()=>'no_task'},
  })) {
    const path = require.resolve(key);
    require.cache[path] = {id:path, filename:path, loaded:true, exports};
  }
  const {runAutoIsolir,runAutoStop} = require('../src/server/cron/auto-isolir');
  const {runInvoiceStatusUpdate,runInvoiceGenerate,runSuspendCheck} = require('../src/server/cron/invoice-jobs');
  const {settleInvoice} = require('../src/server/finance/settle-invoice');
  const {POST:fieldPromise} = require('../src/app/api/collector/promise/route');
  const {POST:isolate} = require('../src/app/api/admin/isolate-user/route');
  const {POST:authorize} = require('../src/app/api/radius/authorize/route');
  const base = randomUUID().slice(0,8), day=86400000;
  const future=new Date(Date.now()+5*day), past=new Date(Date.now()-60*day);
  const ids={startsWith:base}, nas=base+'nas', ip='192.0.2.25';
  const account=(id,extra={})=>({id,username:id,name:'Lab',password:randomUUID(),phone:'',
    profileId:base,status:'active',expiredAt:past,subscriptionType:'PREPAID',autoIsolationEnabled:true,
    snapshotMonthlyPrice:3000,...extra});
  const user=(id,extra)=>db.pppoeUser.create({data:account(id,extra)});
  const read=id=>db.pppoeUser.findUniqueOrThrow({where:{id}});
  const bill=(id,invoiceType)=>db.invoice.create({data:{
    id,invoiceNumber:id,userId:id,invoiceType,amount:3000,baseAmount:3000,dueDate:past,
  }});
  const pay=id=>db.$transaction(tx=>settleInvoice(tx,{invoiceId:id,method:'cash',paymentMethod:'cash',notes:'Lab',paidAt:new Date()}));
  const access=async username=>(await authorize(new Request('http://localhost/api/radius/authorize',{
    method:'POST',body:JSON.stringify({username,nasIp:ip}),
  }))).status;
  await db.router.create({data:{id:nas,name:nas,nasname:ip,ipAddress:ip,shortname:nas,
    authMode:'radius',secret:randomUUID(),isActive:true}});
  await db.pppoeProfile.create({data:{id:base,name:base,price:3000,downloadSpeed:10,uploadSpeed:2,
    groupName:base,validityUnit:'DAYS',validityValue:7,ppnActive:false}});
  try {
    await t.test('renewal between discovery and the conditional transition wins', async () => {
      const id=base+'race';
      await user(id);
      const find=db.pppoeUser.findMany;
      let injected=false;
      try {
        db.pppoeUser.findMany=async args=>{
          const rows=await find(args);
          if (!injected && rows.some(r=>r.id===id)) {
            injected=true;
            await db.pppoeUser.update({where:{id},data:{expiredAt:future}});
          }
          return rows;
        };
        const result=await runAutoIsolir();
        assert.ok(injected);
        assert.equal(result.isolated,0);
        assert.equal((await read(id)).status,'active');
        assert.equal(await db.radusergroup.count({where:{username:id}}),0);
      } finally {db.pppoeUser.findMany=find;}
    });
    await t.test('failure rolls back status and groups, retry changes only the general NAS',async()=>{
      const id=base+'retry';
      await user(id);
      for(const nas_identifier of [null,nas]){
        const target={username:id,nas_identifier};
        await db.radusergroup.create({data:{...target,groupname:base}});
        await db.radreply.create({data:{...target,attribute:'Framed-IP-Address',value:ip}});
        await db.radcheck.create({data:{...target,attribute:'Cleartext-Password',value:randomUUID()}});
      }
      const transact=db.$transaction.bind(db);
      let injected=false;
      try {
        db.$transaction=(fn,...opts)=>transact(async tx=>{await fn(tx);injected=true;throw Error('lab rollback');},...opts);
        const r=await runAutoIsolir();
        assert.equal(injected,true);
        assert.equal(r.errors.length,1);
        assert.equal((await read(id)).status,'active');
        assert.equal(await db.radusergroup.count({where:{username:id,groupname:base}}),2);
      } finally {db.$transaction=transact;}
      const [a,b]=await Promise.all([runAutoIsolir(),runAutoIsolir()]);
      assert.equal(a.isolated+b.isolated,1);
      assert.equal((await read(id)).status,'isolated');
      assert.equal(await db.radcheck.count({where:{username:id,nas_identifier:null}}),1);
      await db.pppoeUser.update({where:{id},data:{updatedAt:past}});
      const promise=await db.paymentPromise.create({data:{pppoeUserId:id,promiseDate:future}});
      assert.equal((await runAutoStop()).stopped,0);
      await db.paymentPromise.update({where:{id:promise.id},data:{promiseDate:past}});
      assert.equal((await runAutoStop()).stopped,1);
      for(const table of [db.radusergroup,db.radreply,db.radcheck]){
        assert.equal(await table.count({where:{username:id,nas_identifier:nas}}),1);
        assert.equal(await table.count({where:{username:id,nas_identifier:null}}),0);
      }
    });
    await t.test('manual isolation checks operator scope, preserves unrelated NAS rows and staff blocks',async()=>{
      const id=base+'manual';
      await user(id,{expiredAt:future});
      await db.radusergroup.create({data:{username:id,nas_identifier:nas,groupname:'other'}});
      const submit=()=>isolate(new Request('http://localhost/api/admin/isolate-user',{
        method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:id}),
      }));
      const globalScope=scope;
      try {
        scope={isGlobal:false,isDenied:false,allowedRouterIds:[nas]};
        assert.equal((await submit()).status,404);
        assert.equal((await read(id)).status,'active');
      } finally {scope=globalScope;}
      assert.equal((await submit()).status,200);
      assert.equal((await submit()).status,200);
      assert.equal(await db.radusergroup.count({where:{username:id,nas_identifier:nas,groupname:'other'}}),1);
      assert.equal(await db.radusergroup.count({where:{username:id,nas_identifier:null,groupname:'isolir'}}),1);
      await db.pppoeUser.update({where:{id},data:{status:'blocked'}});
      assert.equal((await submit()).status,409);
      assert.equal((await read(id)).status,'blocked');
    });
    await t.test('collector restores only matching service promises outside an approved suspension',async()=>{
      for(const [kind,leave] of [['RENEWAL',false],['TOPUP',false],['RENEWAL',true]]){
        const id=base+'field'+kind+(leave?'leave':'');
        await user(id,{status:'isolated',approvalStatus:'approved'});
        await bill(id,kind);
        await db.radusergroup.create({data:{username:id,nas_identifier:nas,groupname:'other'}});
        if(leave)await db.suspendRequest.create({data:{userId:id,status:'APPROVED',startDate:past,endDate:future}});
        const result=await fieldPromise(new Request('http://localhost/api/collector/promise',{
          method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({
            userId:id,invoiceId:id,promiseDate:future.toISOString(),latitude:15,longitude:48,
          }),
        }));
        assert.equal(result.status,201,await result.text());
        const restore=kind==='RENEWAL'&&!leave;
        assert.equal((await read(id)).status,restore?'active':'isolated');
        assert.equal(await db.radusergroup.count({where:{username:id,nas_identifier:null,groupname:base}}),Number(restore));
        assert.equal(await db.radusergroup.count({where:{username:id,nas_identifier:nas,groupname:'other'}}),1);
        assert.equal(await db.externalTask.count({where:{entityId:id}}),0);
      }
    });
    await t.test('service promises protect expired subscribers until the deadline, including RADIUS',async()=>{
      const id=base+'promise';
      await user(id,{routerId:nas});
      const promise=await db.paymentPromise.create({data:{pppoeUserId:id,promiseDate:future}});
      await runAutoIsolir();
      assert.equal((await read(id)).status,'active');
      assert.equal(await access(id),204);
      await db.paymentPromise.update({where:{id:promise.id},data:{promiseDate:past}});
      assert.equal(await access(id),200);
      await runAutoIsolir();
      assert.equal((await read(id)).status,'isolated');
    });
    await t.test('late wallet checkout never causes postpaid isolation or protects a service debt',async()=>{
      const id=base+'wallet';
      await user(id,{subscriptionType:'POSTPAID',expiredAt:future});
      await bill(id,'TOPUP');
      await runInvoiceStatusUpdate();
      assert.equal((await db.invoice.findUniqueOrThrow({where:{id}})).status,'PENDING');
      await db.invoice.update({where:{id},data:{status:'OVERDUE'}});
      await runAutoIsolir();
      assert.equal((await read(id)).status,'active');
      await db.paymentPromise.create({data:{pppoeUserId:id,invoiceId:id,promiseDate:future}});
      await db.invoice.create({data:{id:id+'service',invoiceNumber:id+'service',userId:id,invoiceType:'MONTHLY',amount:3000,dueDate:past}});
      await runInvoiceStatusUpdate();
      await runAutoIsolir();
      assert.equal((await read(id)).status,'isolated');
    });
    await t.test('renewal records money but preserves staff blocks and current suspensions',async()=>{
      for(const status of ['blocked','stop','stopped','suspended','isolated']){
        const id=base+status;
        await user(id,{status});
        if(status==='isolated')await db.suspendRequest.create({data:{userId:id,status:'APPROVED',startDate:past,endDate:future}});
        await bill(id,'RENEWAL');
        await pay(id);
        assert.equal((await read(id)).status,status);
        assert.equal((await db.invoice.findUniqueOrThrow({where:{id}})).status,'PAID');
        assert.equal(await db.externalTask.count({where:{entityId:id,operation:'payment_activate'}}),0);
      }
    });
    await t.test('postpaid service remains restricted until all overdue service debt is cleared', async()=>{
      const id=base+'debt';
      await user(id,{subscriptionType:'POSTPAID',status:'isolated'});
      await bill(id,'MONTHLY');
      await db.invoice.create({data:{id:id+'two',userId:id,invoiceNumber:id+'two',invoiceType:'MONTHLY',amount:3000,dueDate:past}});
      await runInvoiceStatusUpdate();
      await pay(id);
      assert.equal((await read(id)).status,'isolated');
      await pay(id+'two');
      assert.equal((await read(id)).status,'active');
      assert.equal(await db.externalTask.count({where:{entityId:{startsWith:id},operation:'payment_activate'}}),1);
    });
    await t.test('suspension and return on a general account keep the other NAS intact', async()=>{
      const id=base+'leave';
      await user(id,{expiredAt:future});
      await db.radusergroup.create({data:{username:id,nas_identifier:nas,groupname:'other'}});
      const leave=await db.suspendRequest.create({data:{userId:id,status:'APPROVED',startDate:past,endDate:future}});
      const second=await db.suspendRequest.create({data:{userId:id,status:'APPROVED',startDate:past,endDate:future}});
      const first=await runSuspendCheck();
      assert.deepEqual(first.errors,[]);
      assert.equal(first.suspended,1);
      assert.equal((await read(id)).status,'isolated');
      await db.suspendRequest.update({where:{id:leave.id},data:{endDate:new Date(+past+day)}});
      await runSuspendCheck();
      assert.equal((await read(id)).status,'isolated');
      await db.suspendRequest.update({where:{id:second.id},data:{endDate:new Date(+past+day)}});
      assert.equal((await runSuspendCheck()).restored,1);
      assert.equal((await read(id)).status,'active');
      assert.equal(await db.radusergroup.count({where:{username:id,nas_identifier:nas,groupname:'other'}}),1);
      assert.equal(await db.radusergroup.count({where:{username:id,nas_identifier:null,groupname:base}}),1);
    });
    await t.test('a committed hold records only the assigned NAS sessions, without sending to a device', async()=>{
      const id=base+'sessions';
      await user(id,{routerId:nas,createdAt:past});
      for (const [i,address] of [ip,'192.0.2.26'].entries()) {
        await db.radacct.create({data:{
          username:id,acctsessionid:id+i,acctuniqueid:id+i,nasipaddress:address,framedipaddress:'192.0.2.80',
          acctstarttime:new Date(),calledstationid:'lab',callingstationid:'lab',acctterminatecause:'',
        }});
      }
      await runAutoIsolir();
      assert.equal((await read(id)).status,'isolated');
      const task=await db.externalTask.findFirstOrThrow({where:{entityId:id,operation:'coa_disconnect'}});
      assert.equal(task.status,'PENDING');
      assert.deepEqual(task.payload.sessions.map(s=>s.nasipaddress),[ip]);
      assert.equal(task.payload.expected.updatedAt,(await read(id)).updatedAt.toISOString());
      assert.equal(JSON.stringify(task.payload).includes((await read(id)).password),false);
      assert.equal(await db.radacct.count({where:{username:id,acctstoptime:null}}),2);
    });
    await t.test('more than two billing pages leave no duplicate or omitted subscriptions',async()=>{
      const prefix=base+'pages';
      const rows=Array.from({length:410},(_,i)=>account(prefix+i));
      await db.pppoeUser.createMany({data:rows});
      const first=await runInvoiceGenerate({manual:true});
      assert.deepEqual(first.errors,[]);
      await runInvoiceGenerate({manual:true});
      const counts=await db.invoice.groupBy({by:['userId'],where:{userId:{startsWith:prefix}},_count:true});
      assert.equal(counts.length,rows.length);
      assert.ok(counts.every(c=>c._count===1));
    });
  } finally {
    await db.paymentPromise.deleteMany({where:{pppoeUserId:ids}});
    await db.suspendRequest.deleteMany({where:{userId:ids}});
    await db.externalTask.deleteMany({where:{entityId:ids}});
    await db.transaction.deleteMany({where:{pppoeUserId:ids}});
    await db.payment.deleteMany({where:{invoiceId:ids}});
    await db.invoice.deleteMany({where:{userId:ids}});
    for(const table of [db.radcheck,db.radreply,db.radusergroup])await table.deleteMany({where:{username:ids}});
    await db.radacct.deleteMany({where:{username:ids}});
    await db.pppoeUser.deleteMany({where:{id:ids}});
    await db.pppoeProfile.delete({where:{id:base}});
    await db.router.delete({where:{id:nas}});
  }
});
