// From backend/: V24_DISPOSABLE_DB=yes node --conditions=react-server --import tsx --test tests/pppoe-session-sync.lab.cjs
// Give --before as a script argument against a pristine phase-02 backend to reproduce the defect.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { createRequire } = require('node:module');
const { PrismaClient } = require('@prisma/client');

const baseline = process.argv.includes('--before');
const url = new URL(process.env.DATABASE_URL);
assert.equal(process.env.V24_DISPOSABLE_DB, 'yes');
assert.equal(url.href, process.env.TEST_DATABASE_URL);
assert.equal(url.host,'127.0.0.1:3306');
assert.equal(url.protocol,'mysql:');
assert.equal(url.pathname,'/phase3_sessions');
assert.equal(url.search,'');
const db = new PrismaClient();
globalThis.prisma = db;
const root = 's3'+crypto.randomUUID().slice(0,8);
const ids = Array.from('ABCDEFGHI').map(n=>root+n);
const ips = ids.map((_,i)=>'192.0.2.'+(31+i));
const [a,b,c,d]=ids;
const original = new Date(Date.now()-3600000);
const unique = n => root+'-'+n;
const row = (key,username,ip=ips[0],extra={})=>({
  acctuniqueid:unique(key), acctsessionid:'PPP-'+key, username, nasipaddress:ip,
  acctstarttime:original, acctupdatetime:original, framedprotocol:'PPP', acctterminatecause:'',
  calledstationid:'', callingstationid:'', framedipaddress:'192.0.2.50',
  acctinputoctets:7200n, acctoutputoctets:2500n, acctsessiontime:170, ...extra,
});
const by = n=>({acctuniqueid:unique(n)});
const get = key=>db.radacct.findUniqueOrThrow({where:by(key)});
const user = (key,routerId=a,connectionType='PPPOE')=>({
  id:unique(key),username:unique(key),name:'Fixture',password:'offline',phone:'',routerId,connectionType,
});
const delay = ms => new Promise(r=>setTimeout(r,ms));

// Keep the real cron function, service, SQL trigger and MariaDB. Only the router
// transport is replaced. Unrelated cron entry points are not invoked.
const req = createRequire(path.resolve('package.json'));
function cron(reader,client=db) {
  const file = path.resolve('src/server/cron/additional-jobs.ts');
  const compiled = ts.transpileModule(fs.readFileSync(file,'utf8'), {
    compilerOptions: {target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS},
  }).outputText;
  const mocks = {
    '@/server/db/client': {prisma:client},
    '@/lib/timezone': {nowWIB:()=>new Date()},
    '@/server/services/mikrotik/ppp-secret.service': {listPppActive: async id=>new Set((await reader(id)).map(r=>r.username))},
    '@/server/services/mikrotik/active-sessions.service': {listPppActiveStrict: reader},
  };
  const result={};
  new Function('exports','require',compiled)(result,key=>mocks[key] ??
    (['@/server/services/radius/pppoe-session-sync','@/server/services/session-sync-report'].includes(key)?req(key):{}));
  return result.runPppoeSessionSync;
}

test('M10 | PPPoE observation boundaries and accounting identity', async t=>{
  t.after(async()=>{
    await db.radacct.deleteMany({where:{acctuniqueid:{startsWith:root}}});
    await db.pppoeUser.deleteMany({where:{id:{startsWith:root}}});
    await db.hotspotVoucher.deleteMany({where:{profileId:root}});
    await db.hotspotProfile.deleteMany({where:{id:root}});
    if(!baseline) await db.$executeRaw`DELETE FROM session_observations WHERE router_id IN (${a},${b},${c},${d})`;
    await db.router.deleteMany({where:{id:{in:ids}}});
    await db.$disconnect();
  });
  assert.equal(await db.router.count(),0);
  assert.equal(await db.radacct.count(),0);
  const router = i=>({id:ids[i],name:ids[i],shortname:ids[i],nasname:ips[i],ipAddress:ips[i],authMode:'radius',secret:'fixture'});
  await db.router.create({data:router(0)});
  const users=Array.from({length:501},(_,i)=>user(i+1));
  await db.pppoeUser.createMany({data:[...users,user('new'),user('newBackdated'),user('other',null),user('hot',a,'HOTSPOT')]});

  await t.test('a new session starts after the observation begins',async()=>{
    const response=await cron(async()=>{
      await delay(8);
      const start = new Date();
      await db.radacct.create({data:row('new',unique('new'),ips[0],{acctstarttime:start,acctupdatetime:start})});
      return [];
    })();
    const inserted=await get('new');
    if(baseline) {
      assert.ok(inserted.acctstoptime && inserted.acctstoptime<inserted.acctstarttime);
      console.log('BEFORE: inserted mid-poll, recorded stop earlier than start.');
    } else {
      assert.deepEqual(response.errors,[]);
      assert.equal(inserted.acctstoptime,null);
      assert.equal(response.closed,0);
      assert.ok(+new Date(response.routers[0].readAt)<+inserted.acctstarttime);
      console.log('AFTER: session inserted during poll remains open.');
    }
    await db.radacct.delete({where:by('new')});
  });

  await t.test('501 original sessions and a delayed insert with an old start time',async()=>{
    await db.radacct.createMany({data:users.map((u,i)=>row(i+1,u.username))});
    const names=users.slice(0,500).map(u=>({username:u.username}));
    let polls=0;
    const response=await cron(async()=>{
      if (++polls===1) await db.radacct.create({data:row('newBackdated',unique('newBackdated'))});
      return names;
    })();
    if(baseline) {
      assert.equal(response.total,500);
      console.log('BEFORE: inspected',response.total,'rows, 501st closed:',!!(await get(501)).acctstoptime);
      return;
    }
    assert.deepEqual(response.errors,[]);
    assert.equal(polls,2);
    assert.equal(response.total,501);
    assert.equal(response.closed,1);
    assert.equal(response.synced,500);
    assert.equal(response.routers[0].active,500);
    assert.equal((await get('newBackdated')).acctstoptime,null);
    const last=await get(501);
    assert.ok(last.acctstoptime>=last.acctstarttime);
    assert.equal(last.acctstoptime.toISOString(),response.routers[0].readAt);
    const saved=await db.$queryRaw`SELECT read_at AS observed FROM session_observations WHERE router_id=${a} AND kind='pppoe'`;
    assert.equal(saved[0].observed.toISOString(),response.routers[0].readAt);
    console.log('AFTER: 501 checked, 500 active, last absent row closed. New ID with backdated start excluded.');
  });
  if(baseline) return;

  await t.test('late SQL interim neither reopens the ended identity nor changes another session',async()=>{
    const ended=await get(501);
    await db.radacct.create({data:row('sameName',users[500].username)});
    await db.$executeRaw`UPDATE radacct SET acctstoptime=NULL, acctupdatetime=${original},
       acctinputoctets=1, acctoutputoctets=2, acctsessiontime=1 WHERE acctuniqueid=${ended.acctuniqueid}`;
    assert.deepEqual(await get(501),ended);
    assert.equal((await get('sameName')).acctstoptime,null);
    await db.radacct.update({where:by(501),data:{acctinputoctets:9000n,acctstoptime:null}});
    const corrected=await get(501);
    assert.equal(corrected.acctinputoctets,9000n);
    assert.deepEqual(corrected.acctstoptime,ended.acctstoptime);
    console.log('Late update: 7200/2500 octets and 170s retained. Higher 9000 accepted, original stop unchanged.');
  });

  await t.test('late Start upsert cannot place Start after Stop. A different open identity remains editable',async()=>{
    const ended=await get(501);
    const late=new Date(+ended.acctstoptime+60_000);
    await db.$executeRaw`INSERT INTO radacct
       (acctsessionid,acctuniqueid,username,nasipaddress,acctstarttime,acctstoptime,
        acctinputoctets,acctoutputoctets,calledstationid,callingstationid,acctterminatecause,framedipaddress)
       VALUES (${ended.acctsessionid},${ended.acctuniqueid},${ended.username},${ended.nasipaddress},
         ${late},NULL,0,0,'','','','')
       ON DUPLICATE KEY UPDATE acctstarttime=VALUES(acctstarttime),acctstoptime=NULL`;
    assert.deepEqual(await get(501),ended);
    const changed=new Date(+original+60_000);
    await db.radacct.update({where:by('sameName'),data:{acctstarttime:changed}});
    const open=await get('sameName');
    assert.equal(open.username,ended.username);
    assert.notEqual(open.acctuniqueid,ended.acctuniqueid);
    assert.deepEqual(open.acctstarttime,changed);
    assert.equal(open.acctstoptime,null);
  });

  await t.test('keyset pages do not skip rows while the first 500 disappear from the open set',async()=>{
    const result=await cron(async()=>[])({routerIds:[a]});
    assert.deepEqual(result.errors,[]);
    assert.equal(result.total,502);
    assert.equal(result.closed,502);
    assert.equal(await db.radacct.count({where:{acctstoptime:null}}),0);
    assert.equal((await cron(async()=>[])({routerIds:[a]})).closed,0);
  });

  await t.test('five-minute grace, returning names and failed confirmation protect open accounting',async()=>{
    const recent = new Date(Date.now()-120_000);
    const cases = [
      row('graceStart',unique(1),ips[0],{acctstarttime:recent,acctupdatetime:null}),
      row('graceInterim',unique(2),ips[0],{acctupdatetime:recent}),
      row('returning',unique(3)),
    ];
    await db.radacct.createMany({data:cases});
    try {
      let attempts=0;
      const failed = await cron(async()=>{
        if (++attempts===2) throw Error('unavailable');
        return [];
      })({routerIds:[a]});
      assert.equal(attempts,2);
      assert.equal(failed.failed,1);
      assert.equal(failed.closed,0);
      assert.equal(failed.routers[0].readAt,null);
      attempts=0;
      const retry = await cron(async()=>++attempts===1 ? [] : [{username:unique(3)}])({routerIds:[a]});
      assert.equal(attempts,2);
      assert.equal(retry.synced,1);
      assert.equal(retry.skipped,2);
      assert.equal(retry.closed,0);
      assert.equal(await db.radacct.count({where:{acctstoptime:null}}),3);
      await db.radacct.delete({where:by('returning')});
      attempts=0;
      const grace = await cron(async()=>{ attempts++; return []; })({routerIds:[a]});
      assert.equal(attempts,1);
      assert.equal(grace.skipped,2);
      assert.equal(grace.closed,0);
      assert.equal(await db.radacct.count({where:{acctstoptime:null}}),2);
    } finally {
      await db.radacct.deleteMany({where:{acctuniqueid:{in:cases.map(r=>r.acctuniqueid)}}});
    }
  });

  await t.test('independent observations, scoped reads, failed devices, unknown accounts and hotspots',async()=>{
    await db.router.createMany({data:[router(1),{...router(2),authMode:'local'}]});
    await db.pppoeUser.create({data:user('second',b)});
    await db.hotspotProfile.create({data:{id:root,name:root,sellingPrice:20,costPrice:10,speed:'1M',validityUnit:'DAYS',validityValue:1}});
    await db.hotspotVoucher.create({data:{id:root,code:unique('card'),profileId:root}});
    await db.radacct.createMany({data:[
      row('failed',unique('second'),ips[1],{acctsessionid:'shared'}),
      row('seen',unique(1),ips[0],{acctsessionid:'shared'}),
      row('foreign',unique(1),ips[1]),row('unassigned',unique('other')),
      row('synthetic',unique(1),ips[0],{acctsessionid:'hs-sync-1'}),
      row('hot',unique('hot')),row('card',unique('card')),row('unknown',unique('unknown')),
      row('null',unique(1),ips[0],{acctstarttime:null}),
      row('local',unique('other'),ips[2]),
      row('future',unique(1),ips[0],{acctstarttime:new Date('2099-01-01T00:00:00Z')}),
    ]});
    const calls=[];
    const result=await cron(async id=>{
      calls.push(id);
      if(id===b) throw Error('unavailable');
      return [{username:unique(1)},{username:unique(1)}];
    })();
    assert.deepEqual(calls.sort(),[a,b]);
    assert.equal(result.succeeded,1);
    assert.equal(result.failed,1);
    assert.equal(result.closed,0);
    assert.equal(result.orphaned,1);
    assert.equal(result.synced,1);
    assert.equal(result.skipped,7);
    assert.equal(result.routers[0].active,2);
    assert.equal(result.routers[1].active,null);
    const scoped = await cron(async id=>{assert.equal(id,b); return [];})({routerIds:[b]});
    assert.equal(scoped.closed,1);
    assert.equal(scoped.routers.length,1);
    assert.equal((await get('seen')).acctstoptime,null);
    assert.equal((await get('local')).acctstoptime,null);
    const times = await cron(async()=>{await delay(7);return [];})();
    assert.equal(times.closed,1);
    assert.equal(times.routers[0].readAt,(await get('seen')).acctstoptime.toISOString());
    assert.equal((await get('foreign')).acctstoptime,null);
    assert.equal((await get('unassigned')).acctstoptime,null);
    assert.equal((await get('synthetic')).acctstoptime,null);
    assert.equal(times.routers[0].active,0);
    assert.equal((await cron(async()=>[{username:''}])()).failed,2);
    assert.equal((await cron(async()=>[])({routerIds:[]})).routers.length,0);
    assert.equal(await db.radacct.count({where:{acctstoptime:null}}),9);
  });

  await t.test('concurrent Stop and Interim win after page read. Count only one actual write',async()=>{
    const names=['raceStop','raceInterim','raceCounters','raceClose'];
    await db.radacct.createMany({data:names.map(x=>row(x,unique(1)))});
    let race=true;
    const client = db.$extends({query:{radacct:{async findMany({args,query}){
      const page=await query(args);
      if(race) {
        race=false;
        await db.radacct.update({where:by('raceStop'),data:{acctstoptime:new Date(),acctterminatecause:'User-Request'}});
        await db.radacct.update({where:by('raceInterim'),data:{acctupdatetime:new Date()}});
        await db.radacct.update({where:by('raceCounters'),data:{acctinputoctets:9999n}});
      }
      return page;
    }}}});
    const result=await cron(async()=>[],client)({routerIds:[a]});
    assert.deepEqual(result.errors,[]);
    assert.equal(result.closed,1);
    assert.equal((await get('raceStop')).acctterminatecause,'User-Request');
    assert.equal((await get('raceInterim')).acctstoptime,null);
    assert.equal((await get('raceCounters')).acctstoptime,null);
    assert.equal((await get('raceClose')).acctterminatecause,'Session-Timeout-Cron');
    console.log('Stop, Interim and counter-only update preserved; 1 actual write for 4 absent candidate rows.');
  });

  await t.test('expired request budget skips device polling and cannot close accounting',async()=>{
    let calls=0;
    const result=await cron(async()=>{ calls++; return []; })({routerIds:[a],deadlineMs:Date.now()});
    assert.equal(calls,0);
    assert.equal(result.failed,1);
    assert.equal(result.routers[0].active,null);
    assert.equal(result.routers[0].readAt,null);
    assert.equal(result.closed,0);
    assert.equal((await get('raceCounters')).acctstoptime,null);
  });

  await t.test('a new NAS assignment while the reader is in flight rejects the page',async()=>{
    const result = await cron(async()=>{
      await db.router.update({where:{id:a},data:{ipAddress:'192.0.2.120'}});
      return [];
    })({routerIds:[a]});
    assert.ok(result.errors.length);
    assert.equal(result.closed,0);
    assert.equal((await get('raceCounters')).acctstoptime,null);
    await db.router.update({where:{id:a},data:{ipAddress:ips[0]}});
  });

  await t.test('five NAS, four workers, one per-device clock and ordered results',async()=>{
    const picked = ids.slice(4);
    await db.router.createMany({data:picked.map((_,i)=>router(4+i))});
    let running=0, peak=0, release;
    const started=new Promise(resolve=>{release=resolve});
    const timer=setTimeout(release,2000);
    const result=await cron(async id=>{
      peak=Math.max(peak,++running);
      if(running===4) release();
      await started;
      await delay(id===picked[0]?18:10);
      --running;
      return [];
    })({routerIds:picked});
    clearTimeout(timer);
    assert.deepEqual(result.errors,[]);
    assert.equal(peak,4);
    assert.deepEqual(result.routers.map(r=>r.id),picked);
    const clocks=result.routers.map(r=>Date.parse(r.readAt));
    assert.ok(clocks[4]>Math.max(...clocks.slice(0,4)));
    console.log('Five devices observed independently. Peak concurrent reads:',peak);
  });

  await t.test('shared NAS addresses are never attributed by a restricted operator list',async()=>{
    await db.router.create({data:{...router(3),nasname:ips[0],secret:'alternate-fixture'}});
    const result=await cron(async()=>[])({routerIds:[a]});
    assert.equal(result.closed,0);
    assert.ok(result.errors.length);
    assert.equal((await get('raceCounters')).acctstoptime,null);
    assert.equal(await db.radacct.count({where:{acctstoptime:{not:null},acctstarttime:null}}),0);
    const [bad] = await db.$queryRaw`SELECT COUNT(*) AS n FROM radacct WHERE acctstoptime < acctstarttime`;
    assert.equal(bad.n,0n);
  });
});
