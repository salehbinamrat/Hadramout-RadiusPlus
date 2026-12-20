// Use a disposable phase2_print database. Router calls are simulated.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const {test} = require('node:test');
const {randomUUID} = require('node:crypto');

test('Preview profile edits, reject stale counts and retain records on incomplete local cleanup', async () => {
  assert.equal(process.env.V24_DISPOSABLE_DB, 'yes');
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(url.host, '127.0.0.1:3306');
  assert.equal(url.pathname, '/phase2_print');
  assert.equal(process.env.DATABASE_URL, process.env.TEST_DATABASE_URL);
  const {prisma:db} = require('@/server/db/client');
  const id = 'pre' + randomUUID().slice(0,10);
  const data = {id,name:id,costPrice:100,sellingPrice:100,speed:'1M/2M',validityValue:2,validityUnit:'DAYS'};
  let allowed = false, cleanup = 0, fail = true, race = false;
  const mocks = {
    '@/server/middleware/api-auth': {requirePermission: async p=>{assert.equal(p,'hotspot.manage');return {authorized:true}}},
    '@/server/auth/resolve-operator-scope': {resolveSessionOperatorScope:async()=>({isGlobal:allowed})},
    '@/server/services/radius/hotspot-sync.service': {
      syncProfileToRadius:async()=>({}), syncExistingHotspotVoucherRates:async()=>1,
    },
    '@/server/services/mikrotik/hotspot-profile.service': {
      syncHotspotProfileToAllLocalRouters:async()=>({failed:0}),
      deleteHotspotProfileFromAllLocalRouters:async (p,stamp)=>{
        assert.equal(p,id);
        assert.ok(stamp instanceof Date);
        cleanup++;
        const total=await db.router.count({where:{isActive:true,authMode:'local'}});
        if(race) await db.hotspotVoucher.create({data:{id,code:id,profileId:id}});
        return {total,success:total-Number(fail),failed:Number(fail)};
      },
    },
  };
  function route(file){
    const handler={};
    const code=ts.transpileModule(fs.readFileSync('src/app/api/hotspot/profiles/'+file+'route.ts','utf8'),{
      compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS},
    }).outputText;
    new Function('exports','require',code)(handler,k=>mocks[k]??require(k));
    return handler;
  }
  const {GET}=route('impact/'), {PUT,DELETE}=route('');
  const path='http://localhost/?id='+id;
  const read=()=>GET(new Request(path));
  const inspect=async()=>{const res=await read();assert.equal(res.status,200);return res.json()};
  const update=expectedImpact=>PUT(new Request(path,{method:'PUT',body:JSON.stringify({...data,speed:'3M/4M',expectedImpact})}));
  const remove=token=>DELETE(new Request(path+'&expectedImpact='+token,{method:'DELETE'}));
  try {
    await db.hotspotProfile.create({data});
    await db.router.create({data:{id,name:id,nasname:id,shortname:id,ipAddress:'192.0.2.78',secret:'fixture',isActive:true,authMode:'local'}});
    assert.equal((await read()).status,403);
    allowed=true;
    const before=await inspect();
    assert.ok(before.local>0);
    await db.hotspotVoucher.create({data:{id,profileId:id,code:id,pausedAt:new Date(),pauseFreeze:true}});
    const current=await inspect();
    assert.deepEqual([current.total,current.waiting,current.paused],[1,1,1]);
    assert.equal((await update(before.snapshot)).status,409);
    assert.equal((await remove(before.snapshot)).status,409);
    assert.equal((await remove(current.snapshot)).status,400);
    assert.equal((await update(current.snapshot)).status,200);
    assert.equal((await inspect()).speed,'3M/4M');
    assert.equal((await update(current.snapshot)).status,409);
    const reprice=commissionPercent=>PUT(new Request(path,{method:'PUT',body:JSON.stringify({
      ...data,sellingPrice:1000,commissionPercent,resellerFee:999,costPrice:1,
    })}));
    assert.equal((await reprice('10.001')).status,422);
    assert.equal((await reprice('10')).status,200);
    const priced=await db.hotspotProfile.findUniqueOrThrow({where:{id}});
    assert.deepEqual([priced.sellingPrice,priced.commissionBps,priced.resellerFee,priced.costPrice],[1000,1000,100,900]);
    assert.equal((await update((await inspect()).snapshot)).status,409);
    await db.hotspotVoucher.delete({where:{id}});
    await db.voucherOrder.create({data:{id,orderNumber:id,profileId:id,customerName:id,customerPhone:'0',totalAmount:100}});
    assert.equal((await remove((await inspect()).snapshot)).status,409);
    assert.equal(cleanup,0);
    await db.voucherOrder.delete({where:{id}});
    assert.equal((await remove((await inspect()).snapshot)).status,409);
    assert.equal(cleanup,1);
    fail=false; race=true;
    assert.equal((await remove((await inspect()).snapshot)).status,409);
    race=false;
    await db.hotspotVoucher.delete({where:{id}});
    assert.equal((await remove((await inspect()).snapshot)).status,200);
    assert.equal((await read()).status,404);
  } finally {
    await db.hotspotVoucher.deleteMany({where:{id}});
    await db.voucherOrder.deleteMany({where:{id}});
    await db.hotspotProfile.deleteMany({where:{id}});
    await db.router.deleteMany({where:{id}});
    await db.$disconnect();
  }
});
