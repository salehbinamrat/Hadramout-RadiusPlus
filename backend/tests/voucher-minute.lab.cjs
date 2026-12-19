// Run in a migrated, empty, disposable phase3_job MariaDB. No real RADIUS endpoint is contacted.
// From backend/: V24_DISPOSABLE_DB=yes node --conditions=react-server --import tsx tests/voucher-minute.lab.cjs
// To measure the old path, run this file from the old backend/ directory and append --before.
const assert = require('node:assert/strict');
const path = require('node:path');
const { createRequire } = require('node:module');
const { randomUUID } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const fromBackend = createRequire(path.resolve('package.json'));
const { PrismaClient } = fromBackend('@prisma/client');
const url = new URL(process.env.DATABASE_URL);
assert.strictEqual(process.env.V24_DISPOSABLE_DB, 'yes');
assert.strictEqual(process.env.TEST_DATABASE_URL, url.href);
assert.strictEqual(url.protocol, 'mysql:');
assert.strictEqual(url.host, '127.0.0.1:3306');
assert.strictEqual(url.pathname, '/phase3_job');
assert.ok(!url.search && !url.hash);
const before = process.argv.includes('--before');
const db = new PrismaClient({log:[{emit:'event',level:'query'}]});
let metrics;
db.$on('query', event => {
  if (!metrics) return;
  ++metrics.sql;
  if (/^UPDATE\s+(?:(?:`\w+`\.)?`?radgroupreply`?)\b/i.test(event.query.trimStart())) ++metrics.replyWrites;
});
// Avoid counting unrelated timezone cache probes in the measured SQL.
globalThis.__salfanetTimezoneAutoRefreshStarted=true;
globalThis.prisma = db;
const cron = fromBackend('./src/server/cron/additional-jobs.ts');
const prefix='m18'+randomUUID().slice(0,8);
const profile={id:prefix,name:'P3 Demo '+prefix,sellingPrice:200,costPrice:150,speed:'2M',validityUnit:'DAYS',validityValue:1};
const user=n=>prefix+String(n).padStart(5,'0');
const group=n=>'hotspot-p3demo'+prefix+'-'+user(n);
const groupWhere={groupname:{startsWith:'hotspot-p3demo'+prefix+'-'}};
const hour=3600000;

async function seed(n){
  // One absent Session-Timeout in both samples. Keep non-timeout attributes alongside it.
  const start=new Date(Date.now()-hour);
  for(let at=0;at<n;at+=500){
    const rows=Array.from({length:Math.min(500,n-at)},(_,j)=>at+j);
    await db.hotspotVoucher.createMany({data:rows.map(i=>({
      id:user(i),code:user(i),profileId:profile.id,status:'ACTIVE',
      firstLoginAt:start,createdAt:start,expiresAt:new Date(+start+3*hour+(i%100)*1000),
    }))});
    await db.radusergroup.createMany({data:rows.map(i=>({username:user(i),groupname:group(i)}))});
    await db.radgroupreply.createMany({data:rows.flatMap(i=>[
      {groupname:group(i),attribute:'Mikrotik-Group',value:'demo'},
      ...(i===n-1?[]:[{groupname:group(i),attribute:'Session-Timeout',value:'999999'}]),
    ])});
  }
}

async function clean(){
  await db.radgroupreply.deleteMany({where:groupWhere});
  await db.radusergroup.deleteMany({where:groupWhere});
  await db.hotspotVoucher.deleteMany({where:{profileId:profile.id}});
}

async function bench(n){
  await seed(n);
  const start=Date.now();
  const rss=process.memoryUsage().rss;
  metrics={sql:0,replyWrites:0};
  const mark=performance.now();
  const result=await cron.runHotspotSync();
  const elapsedMs=+(performance.now()-mark).toFixed(2);
  const stats=metrics;
  metrics=null;
  const end=Date.now();
  const read=await db.$queryRaw`
    SELECT COUNT(*) AS records,
      SUM(CASE WHEN r.value='999999' THEN 0 ELSE 1 END) AS changed,
      SUM(CASE WHEN CAST(r.value AS UNSIGNED) BETWEEN
        FLOOR(TIMESTAMPDIFF(MICROSECOND, ${new Date(end)}, v.expiresAt)/1000000)
        AND FLOOR(TIMESTAMPDIFF(MICROSECOND, ${new Date(start)}, v.expiresAt)/1000000)
        THEN 1 ELSE 0 END) AS correct
    FROM hotspot_vouchers v JOIN radusergroup g ON g.username=v.code
    JOIN radgroupreply r ON r.groupname=g.groupname AND r.attribute='Session-Timeout'
    WHERE v.profileId=${profile.id}`;
  const changed=Number(read[0].changed);
  const measured={phase:before?'before':'after',cards:n,elapsedMs,...stats,
    rssBeforeMiB:+(rss/1048576).toFixed(1),rssAfterMiB:+(process.memoryUsage().rss/1048576).toFixed(1),
    reported:result.timeoutUpdated,changed,validRemaining:Number(read[0].correct),missing:result.timeoutMissing,
    batches:result.timeoutChunks};
  console.log(JSON.stringify(measured));
  assert.deepEqual(result.errors,[]);
  assert.strictEqual(Number(read[0].records),n-1);
  assert.strictEqual(changed,n-1);
  assert.strictEqual(measured.validRemaining,n-1);
  assert.strictEqual(result.total,n);
  assert.strictEqual(await db.radgroupreply.count({where:{...groupWhere,attribute:'Mikrotik-Group',value:'demo'}}),n);
  if (before){
    assert.strictEqual(result.timeoutUpdated,n);
    assert.strictEqual(stats.replyWrites,n);
  } else {
    assert.strictEqual(result.timeoutUpdated,n-1);
    assert.strictEqual(result.timeoutMissing,1);
    assert.strictEqual(result.timeoutScanned,n);
    assert.strictEqual(result.timeoutUnchanged,0);
    assert.strictEqual(stats.replyWrites,n/500);
    assert.ok(stats.sql < n/3);
  }
  await clean();
}


async function edgeCases(){
  await seed(10);
  const clock=Date.now();
  const set=(i,data)=>db.hotspotVoucher.update({where:{id:user(i)},data});
  const get=async i=>(await db.radgroupreply.findFirstOrThrow({where:{groupname:group(i),attribute:'Session-Timeout'}})).value;
  await set(0,{expiresAt:new Date(clock+180000)});
  await set(1,{expiresAt:new Date(clock-1000)});
  await set(2,{status:'SOLD',expiresAt:new Date(clock-1000)});
  await set(3,{status:'WAITING'});
  await set(4,{expiresAt:null});
  await db.radusergroup.create({data:{username:'other',groupname:group(5)}});
  await db.radgroupreply.create({data:{groupname:group(6),attribute:'Session-Timeout',value:'999999'}});
  await db.radusergroup.deleteMany({where:{groupname:group(7)}});
  await set(8,{expiresAt:new Date(clock+30000)});
  // Renaming a plan leaves its already issued membership names unchanged.
  await db.hotspotProfile.update({where:{id:prefix},data:{name:profile.name+' renamed'}});
  const realNow=Date.now;
  try {
    // Move the mirror's sample time forward, between status refresh and write.
    Date.now=()=>clock+60000;
    const first=await cron.runHotspotSync();
    assert.deepEqual(first.errors,[]);
    assert.equal(first.expired,2);
    assert.equal(first.timeoutScanned,6);
    assert.equal(first.timeoutUpdated,1);
    assert.equal(first.timeoutMissing,2);
    assert.equal(first.timeoutAmbiguous,2);
    assert.equal(first.timeoutLate,1);
    assert.equal(await get(0),'120');
    for(let i=1;i<9;i++)assert.equal(await get(i),'999999');
    metrics={sql:0,replyWrites:0};
    const second=await cron.runHotspotSync();
    const writes=metrics.replyWrites;
    metrics=null;
    assert.equal(second.expired,0);
    assert.equal(second.timeoutUnchanged,1);
    assert.equal(second.timeoutUpdated,0);
    assert.equal(writes,0);
    const {evaluateVoucherAuthorization}=fromBackend('./src/lib/radius-quota.ts');
    const card=await db.hotspotVoucher.findUniqueOrThrow({where:{id:user(0)}});
    const auth={...card,now:new Date(clock+75000),sessions:[]};
    assert.equal(evaluateVoucherAuthorization(auth).effectiveSessionTimeoutSeconds,105);
    const duplicate={sessionKey:'one',sessionTimeSeconds:40};
    const quota=evaluateVoucherAuthorization({...auth,usageDurationSeconds:100,archivedDurationSeconds:20,sessions:[duplicate,duplicate]});
    assert.equal(quota.effectiveSessionTimeoutSeconds,40);
    assert.equal(evaluateVoucherAuthorization({...auth,now:card.expiresAt}).allowed,false);
    console.log(JSON.stringify({case:'ownership, expiry, same-value retry and reconnect',
      expired:first.expired,late:first.timeoutLate,ambiguous:first.timeoutAmbiguous,missing:first.timeoutMissing,
      unchanged:second.timeoutUnchanged,repeatWrites:writes,mirrorSeconds:120,loginSeconds:105,withDurationQuotaSeconds:40}));
  } finally {
    Date.now=realNow;
    await db.hotspotProfile.update({where:{id:prefix},data:{name:profile.name}});
    await clean();
  }
}

async function contender(){
  const result=await cron.runHotspotSync();
  assert.equal(result.skipped,true);
  assert.equal(result.timeoutUpdated,0);
  assert.equal(await cron.runVoucherStatusSync(),null);
  console.log('BOTH_BLOCKED');
}

async function concurrency(){
  await seed(2);
  // Pause the first worker on its initial accounting query, after its DB lock
  // has been committed, while an independent Node process tries both names.
  const {spawnSync}=require('node:child_process');
  let child;
  db.$on('query',event=>{
    if (child || !event.query.includes('FROM radacct a JOIN hotspot_vouchers')) return;
    child=spawnSync(process.execPath,[...process.execArgv,__filename,'--contender'],{encoding:'utf8',timeout:15000});
  });
  const winner=await cron.runHotspotSync();
  assert.equal(winner.skipped,false);
  assert.equal(winner.timeoutUpdated,1);
  assert.equal(child?.status,0,child?.stderr);
  assert.match(child.stdout,/BOTH_BLOCKED/);
  assert.equal(await db.cronLock.count(),0);
  const jobKey='hotspot_status_and_timeout';
  await db.cronLock.create({data:{jobKey,ownerToken:'abandoned',expiresAt:new Date(Date.now()-60000)}});
  assert.ok((await cron.runVoucherStatusSync()).radius);
  assert.equal(await db.cronLock.count(),0);
  console.log(JSON.stringify({case:'process contention',workers:2,minuteBlocked:true,aliasBlocked:true,staleReclaimed:true}));
  await clean();
}

async function partialFailure(){
  await seed(503);
  await db.radgroupreply.updateMany({where:{groupname:group(501),attribute:'Session-Timeout'},data:{value:'abort-second-batch'}});
  await db.$executeRaw`CREATE TRIGGER m18_abort BEFORE UPDATE ON radgroupreply FOR EACH ROW
    BEGIN IF OLD.value='abort-second-batch' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Fixture'; END IF; END`;
  try {
    const run=await cron.runHotspotSync();
    assert.equal(run.errors.length,1);
    assert.equal(run.timeoutUpdated,500);
    assert.equal(run.timeoutChunks,1);
    assert.equal(await db.cronLock.count(),0);
    assert.equal(await db.radgroupreply.count({where:{...groupWhere,value:'999999'}}),1);
    console.log(JSON.stringify({case:'second batch SQL error',committed:run.timeoutUpdated,errors:run.errors.length,lockReleased:true}));
  } finally {
    await db.$executeRaw`DROP TRIGGER m18_abort`;
    await clean();
  }
}

async function accountingReplay(){
  await seed(2);
  const ip='192.0.2.88';
  const category='cat-income-hotspot';
  const reference='VOUCHER-'+user(0);
  const opened=new Date(Math.floor((Date.now()-300000)/1000)*1000);
  const fixtureCategory=!(await db.transactionCategory.count({where:{id:category}}));
  try {
    if (fixtureCategory) await db.transactionCategory.create({data:{id:category,name:prefix,type:'INCOME'}});
    await db.router.create({data:{id:prefix,name:prefix,shortname:prefix,nasname:ip,ipAddress:ip,secret:'fixture'}});
    await db.hotspotVoucher.updateMany({where:{profileId:prefix},data:{
      status:'WAITING',routerId:prefix,firstLoginAt:null,expiresAt:null,snapshotSellingPrice:200,
    }});
    const base={nasipaddress:ip,acctstarttime:opened,acctupdatetime:opened,acctterminatecause:'',
      calledstationid:'',callingstationid:'',framedipaddress:'192.0.2.99',acctsessiontime:30};
    await db.radacct.createMany({data:[
      {...base,username:user(0),acctsessionid:user(0),acctuniqueid:user(0)},
      {...base,username:user(1),acctsessionid:'hs-sync-'+user(1),acctuniqueid:user(1)},
    ]});
    const first=await cron.runHotspotSync();
    assert.deepEqual(first.errors,[]);
    assert.equal(first.activated,1);
    assert.equal(first.timeoutUpdated,1);
    const second=await cron.runHotspotSync();
    assert.deepEqual(second.errors,[]);
    assert.equal(second.activated,0);
    const v=await db.hotspotVoucher.findUniqueOrThrow({where:{id:user(0)}});
    assert.equal(+v.firstLoginAt,+opened);
    assert.equal(+v.expiresAt,+opened+24*hour);
    assert.equal((await db.hotspotVoucher.findUniqueOrThrow({where:{id:user(1)}})).status,'WAITING');
    const sales=await db.transaction.findMany({where:{reference}});
    assert.equal(sales.length,1);
    assert.equal(sales[0].amount,200);
    assert.equal(await db.radacct.count({where:{nasipaddress:ip,acctstoptime:null}}),2);
    console.log(JSON.stringify({case:'repeated accounting',activated:first.activated,replayed:second.activated,
      sales:sales.length,firstLoginPreserved:true,syntheticIgnored:true,sessionStops:0}));
  } finally {
    await db.transaction.deleteMany({where:{reference}});
    await db.radacct.deleteMany({where:{acctuniqueid:{in:[user(0),user(1)]}}});
    await clean();
    await db.router.deleteMany({where:{id:prefix}});
    if(fixtureCategory)await db.transactionCategory.deleteMany({where:{id:category}});
  }
}

async function main(){
  if (process.argv.includes('--contender'))return contender();
  assert.equal(await db.hotspotVoucher.count(),0);
  assert.equal(await db.router.count(),0);
  assert.equal(await db.radacct.count(),0);
  assert.equal(await db.cronLock.count(),0);
  await db.hotspotProfile.create({data:profile});
  try{
    await bench(1000);
    await bench(10000);
    if(!before){
      await edgeCases();
      await accountingReplay();
      await concurrency();
      await partialFailure();
    }
  } finally {
    await clean();
    await db.hotspotProfile.delete({where:{id:prefix}});
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>db.$disconnect());
