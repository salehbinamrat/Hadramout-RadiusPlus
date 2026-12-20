// Run on the same isolated, migrated fixture as voucher-pdf.lab.cjs. All NAS calls are simulated.
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {PrismaClient} = require('@prisma/client');
const {randomUUID} = require('node:crypto');

test('Freeze, disconnect, retry and restore only the suspended balance', async () => {
  assert.equal(process.env.V24_DISPOSABLE_DB,'yes');
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(url.host,'127.0.0.1:3306');
  assert.equal(url.pathname,'/phase2_print');
  assert.equal(process.env.DATABASE_URL,process.env.TEST_DATABASE_URL);
  const db = globalThis.prisma = new PrismaClient();
  const {changeVoucherAccess} = require('../src/server/services/voucher-access.ts');
  const {activateVoucher} = require('../src/server/services/radius/voucher-activation.ts');
  const {deleteVoucherSelection} = require('../src/server/services/voucher-deletion.ts');
  const {preparePrintStock} = require('../src/server/services/voucher-print-stock.ts');
  const {listVouchers} = require('../src/server/services/hotspot.service.ts');
  const root='pa'+randomUUID().slice(0,8);
  const scope={userId:root,username:root,role:'ADMIN',isGlobal:true,isDenied:false,allowedRouterIds:null,allowedAreaId:null};
  const ip='192.0.2.37', user=root+'a', cold=root+'b', other=root+'c', foreign=root+'d';
  const names=[user,cold,other,foreign];
  const when = Date.now(), deadline=new Date(when+3600000), firstLoginAt=new Date(when-7200000);
  const card=id=>db.hotspotVoucher.findUniqueOrThrow({where:{id}});
  const live=username=>db.radacct.count({where:{username,acctstoptime:null}});
  const {POST:authorize} = require('../src/app/api/radius/authorize/route.ts');
  const access=async username=>(await authorize(new Request('http://localhost/api/radius/authorize',{
    method:'POST',body:JSON.stringify({username,nasIp:ip}),
  }))).json();
  const request=(action,revision,id=user)=>({id,revision,action,reason:'اختبار'});
  let sent=[];
  const send=async args=>{sent.push(args.acctSessionId);return {success:args.acctSessionId==='s1'}};
  const act=(action,revision,id=user,transport=send)=>changeVoucherAccess(scope,request(action,revision,id),transport);
  const session=(username,acctsessionid,nasipaddress=ip)=>db.radacct.create({data:{
    username,acctsessionid,acctuniqueid:root+acctsessionid,nasipaddress,acctstarttime:firstLoginAt,
    acctinputoctets:123n,acctoutputoctets:456n,acctsessiontime:300,calledstationid:'',callingstationid:'',
    acctterminatecause:'',framedipaddress:'192.0.2.2',
  }});
  try {
    await db.router.create({data:{id:root,name:root,shortname:root,nasname:ip,ipAddress:ip,secret:'test-only',authMode:'radius',isActive:true}});
    await db.hotspotProfile.create({data:{id:root,name:root,costPrice:150,sellingPrice:200,speed:'1M/2M',validityUnit:'DAYS',validityValue:1}});
    for(const code of names) {
      await db.hotspotVoucher.create({data:{id:code,code,profileId:root,routerId:root,batchCode:root,
        createdAt:new Date(when-9000000),status:code===cold?'WAITING':'ACTIVE',firstLoginAt:code===cold?null:firstLoginAt,
        expiresAt:code===cold?null:deadline,voucherType:code===cold?'username_only':'same'}});
      await db.radcheck.create({data:{username:code,attribute:code===cold?'Auth-Type':'Cleartext-Password',value:code===cold?'Accept':code}});
    }
    await session(user,'s1');await session(user,'s2');
    await assert.rejects(changeVoucherAccess({...scope,isGlobal:false,allowedRouterIds:['outside']},request('pause',0),send),{code:'FORBIDDEN'});
    await assert.rejects(changeVoucherAccess(scope,{...request('pause',0),reason:''},send),{code:'VALIDATION'});
    assert.equal(sent.length,0);
    const paused=await act('pause',0);
    assert.equal((await access(user))['control:Auth-Type'],'Reject');
    assert.equal(paused.disconnectState,'pending');
    assert.equal(paused.remaining,1);
    assert.equal(await live(user),1);
    const initial=await card(user);
    assert.equal(initial.expiresAt,null);
    assert.equal(+initial.pauseDeadline,+deadline);
    assert.equal(await activateVoucher(db,user,new Date()),'changed');
    assert.equal((await listVouchers({operatorScope:scope,status:'PAUSED',batchCode:root})).total,1);
    await assert.rejects(act('resume',1),{code:'CONFLICT'});
    await assert.rejects(act('pause',0),{code:'CONFLICT'});
    assert.deepEqual(sent,['s1','s2']);
    let release;
    const gate=new Promise(r=>{release=r});
    let started;
    const start=new Promise(r=>{started=r});
    const retry=act('retry',1,user,async s=>{sent.push(s.acctSessionId);started();await gate;return {success:true}});
    await start;
    await assert.rejects(act('resume',1),{code:'CONFLICT'});
    await assert.rejects(act('retry',1),{code:'CONFLICT'});
    release();
    assert.equal((await retry).disconnectState,'confirmed');
    assert.deepEqual(sent,['s1','s2','s2']);
    const recorded = await db.radacct.findMany({where:{username:user}});
    assert.ok(recorded.every(s=>s.acctstoptime && s.acctsessiontime===300 && s.acctinputoctets===123n && s.acctoutputoctets===456n));
    // Shift both pause timestamps by two days. A frozen deadline in the past remains recoverable.
    const frozen=+deadline-initial.pausedAt.getTime();
    await db.hotspotVoucher.update({where:{id:user},data:{pausedAt:new Date(+initial.pausedAt-172800000),pauseDeadline:new Date(+deadline-172800000)}});
    const before=Date.now();
    const resumed=await Promise.allSettled([act('resume',1),act('resume',1)]);
    assert.equal(resumed.filter(x=>x.status==='fulfilled').length,1);
    const restored=await card(user);
    assert.ok(+restored.expiresAt>=before+frozen && +restored.expiresAt<=Date.now()+frozen);
    assert.equal(restored.pauseRevision,2);
    assert.equal(+restored.firstLoginAt,+firstLoginAt);
    assert.equal(restored.status,'ACTIVE');
    const granted=await access(user);
    assert.equal(granted['control:Cleartext-Password'],user);
    const seconds=Number(granted['reply:Session-Timeout']);
    assert.ok(seconds>0 && seconds<=Math.ceil(frozen/1000) && seconds>=Math.floor((+restored.expiresAt-Date.now())/1000)-1);
    assert.equal(await live(user),0);
    await assert.rejects(act('resume',1),{code:'CONFLICT'});
    assert.equal(await db.radcheck.count({where:{username:user,attribute:'Auth-Type'}}),0);
    assert.equal(await db.radcheck.count({where:{username:user,attribute:'Cleartext-Password'}}),1);
    assert.equal((await act('pause',0,cold)).disconnectState,'idle');
    await assert.rejects(deleteVoucherSelection(db,{id:cold}),{code:'PROTECTED'});
    await assert.rejects(preparePrintStock({codes:[cold]},scope,null),{code:'CONFLICT'});
    assert.equal((await access(cold))['control:Auth-Type'],'Reject');
    await act('resume',1,cold);
    assert.equal((await access(cold))['control:Auth-Type'],'Accept');
    assert.equal((await card(cold)).expiresAt,null);
    assert.equal((await card(cold)).firstLoginAt,null);
    assert.equal(await db.radcheck.count({where:{username:cold,attribute:'Auth-Type',value:'Accept'}}),1);
    const {transferStock}=require('../src/server/services/voucher-transfer.ts');
    const move=(id,preview,snapshot)=>transferStock([id],{profileId:root+'new'}, {}, root,preview,snapshot);
    await db.hotspotProfile.create({data:{id:root+'new',name:root+'new',costPrice:200,sellingPrice:250,resellerFee:50,speed:'3M/4M',validityUnit:'DAYS',validityValue:2}});
    await assert.rejects(move(user,true),{code:'CONFLICT'});
    await db.radusergroup.create({data:{username:cold,groupname:'hotspot-'+root+'-'+cold}});
    const quote=await move(cold,true);
    await db.hotspotProfile.update({where:{id:root+'new'},data:{sellingPrice:300,resellerFee:100,updatedAt:new Date(Date.now()+1000)}});
    await assert.rejects(move(cold,false,quote.snapshot),{code:'CONFLICT'});
    assert.equal((await card(cold)).profileId,root);
    await move(cold,false,(await move(cold,true)).snapshot);
    assert.equal((await card(cold)).snapshotSellingPrice,300);
    assert.equal(await db.radgroupreply.count({where:{groupname:'hotspot-'+root+'new-'+cold,value:'3M/4M'}}),1);
    await db.agent.create({data:{id:root,name:root,phone:root,routerId:root}});
    const assign=(preview,snapshot)=>transferStock([cold],{agentId:root},{},root,preview,snapshot);
    await db.agent.update({where:{id:root},data:{accrualPoint:'ASSIGNMENT',balance:199}});
    await assert.rejects(assign(true),{code:'CONFLICT'});
    await db.agent.update({where:{id:root},data:{balance:250}});
    const offer=await assign(true);
    assert.equal(offer.charge,200);
    await db.hotspotProfile.update({where:{id:root+'new'},data:{agentAccess:false}});
    await assert.rejects(assign(false,offer.snapshot),{code:'CONFLICT'});
    await assert.rejects(assign(true),{code:'CONFLICT'});
    assert.equal((await card(cold)).agentId,null);
    await db.hotspotProfile.update({where:{id:root+'new'},data:{agentAccess:true}});
    await assign(false,(await assign(true)).snapshot);
    assert.equal((await db.agent.findUniqueOrThrow({where:{id:root}})).balance,50);
    assert.equal((await db.agentSale.findUniqueOrThrow({where:{id:'sale_'+cold}})).amount,100);
    await assert.rejects(assign(false,offer.snapshot),{code:'CONFLICT'});
    assert.equal((await db.agent.findUniqueOrThrow({where:{id:root}})).balance,50);
    const history=await db.activityLog.findMany({where:{userId:root,action:'VOUCHER_STOCK_TRANSFER'}});
    assert.equal(history.length,2);
    const change=history.map(row=>JSON.parse(row.metadata)).find(entry=>entry.to.agentId===root);
    assert.equal(change.from.agentId,null);
    assert.equal(change.voucherId,cold);
    assert.equal(change.to.routerId,root);
    const {requestVoucherAccess}=require('../src/server/services/agent-access-request.ts');
    const ask=(action,id=cold,revision=2)=>requestVoucherAccess(root,id,action,revision);
    await assert.rejects(ask('pause',other,0),{code:'CONFLICT'});
    const pending=await ask('pause');
    assert.deepEqual(await ask('pause'),pending);
    assert.equal(pending.status,'PENDING');
    assert.equal((await card(cold)).pausedAt,null);
    const decide=(action,revision,requestId,reject=false)=>changeVoucherAccess(scope,{
      ...request(action,revision,cold),requestId,reject,
    },send);
    await assert.rejects(decide('stop',2,pending.id),{code:'CONFLICT'});
    await db.agent.update({where:{id:root},data:{isActive:false}});
    await assert.rejects(decide('pause',2,pending.id),{code:'CONFLICT'});
    await db.agent.update({where:{id:root},data:{isActive:true}});
    await decide('pause',2,pending.id);
    assert.equal((await access(cold))['control:Auth-Type'],'Reject');
    await assert.rejects(decide('pause',2,pending.id),{code:'CONFLICT'});
    const priorResumes=await db.activityLog.count({where:{userId:root,action:'VOUCHER_RESUME'}});
    assert.equal(priorResumes,2);
    const resume=await ask('resume',cold,3);
    await decide('resume',3,resume.id);
    assert.equal((await access(cold))['control:Auth-Type'],'Accept');
    assert.equal(await db.activityLog.count({where:{userId:root,action:'VOUCHER_RESUME'}}),priorResumes+1);
    const hold=await ask('stop',cold,4);
    await decide('stop',4,hold.id,true);
    assert.equal((await ask('stop',cold,4)).status,'REJECTED');
    assert.equal((await card(cold)).pausedAt,null);
    await act('stop',0,other);
    assert.equal(+(await card(other)).expiresAt,+deadline);
    await act('resume',1,other);
    assert.equal(+(await card(other)).expiresAt,+deadline);
    await db.radcheck.create({data:{username:other,attribute:'Auth-Type',value:'Reject'}});
    await assert.rejects(act('pause',2,other),{code:'CONFLICT'});
    await session(foreign,'s3','192.0.2.99');
    assert.equal((await act('pause',0,foreign)).remaining,1);
    assert.deepEqual(sent,['s1','s2','s2']);
    const {disconnectExpiredVoucherSessions}=require('../src/server/services/voucher-access.ts');
    await db.hotspotVoucher.update({where:{id:user},data:{expiresAt:new Date(Date.now()-5000)}});
    await session(user,'s4');
    const attempts=[];
    const expired=ok=>disconnectExpiredVoucherSessions(async row=>{
      attempts.push(row.acctSessionId);
      return {success:ok};
    });
    assert.equal((await expired(false)).disconnected,0);
    assert.equal(await live(user),1);
    assert.equal((await card(user)).status,'EXPIRED');
    assert.equal((await expired(true)).disconnected,1);
    assert.equal(await live(user),0);
    assert.equal(await live(foreign),1);
    assert.deepEqual(attempts,['s4','s4']);
    assert.equal(await db.activityLog.count({where:{userId:root,action:'VOUCHER_RESUME'}}),4);
    assert.equal(await db.activityLog.count({where:{userId:root,action:'ACCESS_APPROVED'}}),2);
    assert.equal(await db.activityLog.count({where:{userId:root,action:'ACCESS_REJECTED'}}),1);
    console.log('PASS scoped reject, two sessions, partial ACK, pending retry, stale/concurrent resume, freeze, unused credential, independent ban, foreign NAS.');
  } finally {
    for(const model of ['radacct','radcheck']) await db[model].deleteMany({where:{username:{in:names}}});
    await db.radusergroup.deleteMany({where:{username:cold}});
    await db.radgroupreply.deleteMany({where:{groupname:'hotspot-'+root+'new-'+cold}});
    await db.hotspotVoucher.deleteMany({where:{id:{in:names}}});
    await db.hotspotProfile.deleteMany({where:{id:{in:[root,root+'new']}}});
    await db.agentSale.deleteMany({where:{agentId:root}});
    await db.agent.deleteMany({where:{id:root}});
    await db.router.deleteMany({where:{id:root}});
    await db.activityLog.deleteMany({where:{userId:root}});
    await db.$disconnect();
  }
});
