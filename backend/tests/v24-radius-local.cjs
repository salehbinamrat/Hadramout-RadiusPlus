// Integration fixture for the local standalone build, never a subscriber database.
// Start the backend on loopback with the same disposable DB as this process.
'use strict';
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {PrismaClient} = require('@prisma/client');

async function run() {
  const url = new URL(process.env.DATABASE_URL);
  assert.ok(process.env.V24_DISPOSABLE_DB === 'yes' && url.hostname === '127.0.0.1'
    && url.pathname === '/v24_test' && url.port === '3394' && !url.search);
  const db = new PrismaClient();
  const id = 'lab_' + randomUUID().slice(0,12);
  async function hook(name, username, extra={}) {
    return fetch('http://127.0.0.1:3001/api/radius/'+name, {
      method:'POST', redirect:'error', signal:AbortSignal.timeout(10000),
      headers:{'content-type':'application/json'},
      body:JSON.stringify({username,nasIp:'127.0.0.1',...extra})
    });
  }
  try {
    assert.ok(await db.transactionCategory.findUnique({where:{id:'cat-income-hotspot'}}),
      'Run the MariaDB integration fixture first');
    let nas=await db.router.findFirst({where:{nasname:'127.0.0.1'}});
    if(!nas)nas=await db.router.create({data:{id,name:id,shortname:id,nasname:'127.0.0.1',ipAddress:'127.0.0.1',secret:randomUUID()}});
    await db.hotspotProfile.create({data:{id,name:id,validityValue:1,validityUnit:'DAYS',
      speed:'2M/2M',costPrice:400,sellingPrice:500,resellerFee:100}});
    for (const mode of ['username_only','same','different']) {
      const code = id + '_' + mode;
      const password = mode === 'different' ? randomUUID() : null;
      await db.hotspotVoucher.create({data:{id:code,code,profileId:id,routerId:nas.id,voucherType:mode,password,
        snapshotSellingPrice:500,snapshotCostPrice:400,snapshotResellerFee:100}});
      const current = () => db.hotspotVoucher.findUniqueOrThrow({where:{code}});
      for(const op of ['authorize','post-auth']){
        const wrong=await hook(op,code,{nasIp:'192.0.2.254',reply:'Access-Accept'});
        assert.equal((await wrong.json())['control:Auth-Type'],'Reject');
        assert.equal((await current()).firstLoginAt,null);
      }
      const response = await hook('authorize', code);
      assert.equal(response.status,200);
      const data = await response.json();
      if (mode === 'username_only') {
        assert.ok(data['control:Auth-Type']==='Accept' && !('control:Cleartext-Password' in data));
      } else {
        assert.ok(data['control:Auth-Type'] !== 'Accept' && data['control:Cleartext-Password']===(password ?? code));
      }
      assert.equal(Number(data['reply:Session-Timeout']),86400);
      assert.equal(data['reply:Mikrotik-Rate-Limit'],'2M/2M');
      assert.equal((await hook('post-auth',code,{reply:'Access-Reject'})).status,204);
      assert.equal((await current()).firstLoginAt,null);
      const accept = () => hook('post-auth',code,{reply:'Access-Accept'});
      assert.equal((await accept()).status,204);
      const first = await current();
      assert.equal(first.status,'ACTIVE');
      assert.equal(first.expiresAt.getTime()-first.firstLoginAt.getTime(),86400000);
      assert.equal((await accept()).status,204);
      const second = await current();
      assert.deepEqual([second.firstLoginAt,second.expiresAt],[first.firstLoginAt,first.expiresAt]);
      const receipts = await db.transaction.findMany({where:{reference:'VOUCHER-'+code},select:{amount:true}});
      assert.deepEqual(receipts,[{amount:500}]);
      for (const statusType of ['Start','Interim-Update','Stop','Stop']) {
        assert.equal((await hook('accounting',code,{statusType})).status,204);
      }
      // Move only this test row past its calendar deadline.
      await db.hotspotVoucher.update({where:{code},data:{expiresAt:new Date(Date.now()-10000)}});
      const after = await hook('authorize',code);
      assert.equal(after.status,200);
      assert.ok((await after.json())['control:Auth-Type']==='Reject');
      assert.equal((await current()).status,'EXPIRED');
      console.log(mode,'REST policy, rejection before use, immutability, 1 sale, accounting responses and expiry OK');
    }
  } finally {
    await db.$disconnect();
  }
}
run().catch(error=>{console.error('Local RADIUS hook fixture failed',error.name,
  error.stack?.split('\n').find(l=>l.includes('v24-radius-local.cjs:'))?.split('v24-radius-local.cjs:').pop());
  process.exitCode=1;});
