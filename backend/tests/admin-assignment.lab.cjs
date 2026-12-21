// Disposable, migrated MariaDB only. Run from backend with --conditions=react-server --import tsx --test.
const {test} = require('node:test');
const assert = require('node:assert/strict');

test('administrator issues and allocates stock atomically with a reviewed quote', async () => {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(process.env.V24_DISPOSABLE_DB, 'yes');
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.pathname, '/phase_radsql');
  const {prisma:db} = require('@/server/db/client');
  const {quoteAssignment} = require('@/server/services/voucher-transfer');
  const {issueVoucherRequest} = require('@/server/services/voucher-issue-request');
  const {generateVouchers} = require('@/server/services/hotspot.service');
  const key = 'test'+crypto.randomUUID().slice(0,8);
  const actor = {user:{id:key,username:'lab'}};
  const routerId=key, profileId=key, agentId=key;
  const input = {batchCode:'BATCH-'+crypto.randomUUID().replaceAll('-','').slice(0,24), agentId,routerId,
    quantity:2, totalQuantity:2, part:1, profileId,codeLength:9,codeType:'numeric',voucherType:'same'};
  try {
    await db.router.create({data:{id:key,name:key,shortname:key,nasname:'192.0.2.12',ipAddress:'192.0.2.12',secret:crypto.randomUUID()}});
    await db.hotspotProfile.create({data:{id:key,name:key,speed:'2M/1M',validityUnit:'DAYS',validityValue:2,
      costPrice:90,sellingPrice:100,resellerFee:10,agentAccess:true}});
    await db.agent.create({data:{id:key+'p',name:'parent',phone:key+'p',routerId}});
    await db.agent.create({data:{id:agentId,name:'distributor',phone:key,routerId,accrualPoint:'ASSIGNMENT',
      balance:200, parentAgentId:key+'p',parentShareBps:2000}});
    const submit = body => issueVoucherRequest(new Request('http://localhost/api/hotspot/voucher/issue/part',
      {method:'POST',body:JSON.stringify(body)}), actor, true);
    await db.adminUser.create({data:{id:key,username:key,name:key,role:'SUPER_ADMIN',password:'lab-invalid',isActive:false}});
    assert.equal((await submit({...input,previewAssignment:true})).status,403);
    await db.adminUser.update({where:{id:key},data:{isActive:true}});
    assert.equal((await submit(input)).status,400);
    const preview = await submit({...input,previewAssignment:true});
    assert.equal(preview.status,200);
    const quote = await preview.json();
    assert.equal(quote.charge,180);
    assert.equal(quote.commission,20);
    await assert.rejects(quoteAssignment(db,{...input,routerId:key+'wrong'},key));
    await assert.rejects(quoteAssignment(db,{...input,quantity:501},key));
    await assert.rejects(generateVouchers({...input,assignmentSnapshot:'invalid'}, actor));
    assert.equal(await db.hotspotVoucher.count({where:{profileId}}),0);
    assert.equal(await db.voucherIssueBatch.count({where:{batchCode:input.batchCode}}),0);
    const issue = () => generateVouchers({...input,assignmentSnapshot:quote.snapshot},actor);
    const attempts = await Promise.all([issue(),issue()]);
    assert.equal(attempts.filter(a=>a.replayed).length,1);
    assert.equal((await db.agent.findUniqueOrThrow({where:{id:key}})).balance,20);
    assert.equal(await db.hotspotVoucher.count({where:{profileId,routerId,agentId,settlementPoint:'ASSIGNMENT'}}),2);
    const fees = await db.agentSale.findMany({where:{agentId:{in:[key,key+'p']}}});
    assert.equal(fees.reduce((n,a)=>n+a.amount,0),20);
    assert.equal(fees.filter(a=>a.agentId===key+'p').reduce((n,a)=>n+a.amount,0),4);
    await assert.rejects(quoteAssignment(db,input,key));
    assert.equal(await db.activityLog.count({where:{userId:key,action:'VOUCHER_STOCK_TRANSFER'}}),2);
    await db.agent.update({where:{id:key},data:{accrualPoint:'ACTIVATION'}});
    const single={...input,batchCode:'BATCH-'+crypto.randomUUID().replaceAll('-','').slice(0,24),totalQuantity:1,quantity:1};
    const next=await quoteAssignment(db,single,key);
    assert.equal(next.charge,null);
    const confirmed = {...single,assignmentSnapshot:next.snapshot};
    assert.equal((await submit(confirmed)).status,201);
    assert.equal((await submit(confirmed)).status,200);
    assert.equal(await db.hotspotVoucher.count({where:{agentId,batchCode:single.batchCode}}),1);
    assert.equal((await db.agent.findUniqueOrThrow({where:{id:key}})).balance,20);
  } finally { await db.$disconnect(); }
});
