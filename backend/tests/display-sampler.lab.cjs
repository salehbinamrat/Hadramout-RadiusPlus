// From backend/: V24_DISPOSABLE_DB=yes node --conditions=react-server --import tsx --test tests/display-sampler.lab.cjs
// DISPLAY_BASELINE_BACKEND may point to phase 2 backend/ for the same mocked transport.
// No HTTP server or live equipment. Actual dashboard and list handlers, Prisma, MariaDB.
const assert=require('node:assert/strict');
const {test}=require('node:test');
const fs=require('node:fs');
const path=require('node:path');
const {createRequire}=require('node:module');
const {setTimeout:delay}=require('node:timers/promises');
const ts=require('typescript');

const url=new URL(process.env.DATABASE_URL);
assert.equal(process.env.V24_DISPOSABLE_DB,'yes');
assert.equal(url.href,process.env.TEST_DATABASE_URL);
assert.equal(url.protocol,'mysql:');
assert.equal(url.host,'127.0.0.1:3306');
assert.equal(url.pathname,'/phase3_monitor');
assert.equal(url.search,'');
const backend=createRequire(path.resolve('package.json'));
const {prisma:db}=backend('./src/server/db/client.ts');
const {buildOperatorScope}=backend('./src/server/auth/tenant-scope.ts');
const {parseUptime}=backend('./src/server/services/mikrotik/active-sessions.service.ts');
const base='m19'+crypto.randomUUID().slice(0,8);
const [radius,local,blocked]=['r','l','b'].map(s=>base+s);
const area=base+'area';
const nas='192.0.2.81';
const scopeFor=(ids,areaId)=>buildOperatorScope({id:base,collectorRouterIds:ids,areaId});
let scope=scopeFor([radius,local]);
let probes=0, failHotspot=false;
const slowMs=950;
const reader=async (routerId,type)=>{
  probes++;
  assert.ok([radius,local].includes(routerId));
  await delay(routerId===local?slowMs:15);
  if (routerId===radius) return [];
  if (type==='hotspot' && failHotspot) throw Error('synthetic');
  return (type==='pppoe'?['x','x','y']:['x']).map((n,i)=>({
    username:base+n,type,routerId,routerName:routerId,sessionId:'*'+(i+1),ipAddress:'192.0.2.117',macAddress:null,
    uptime:'1m',sessionTimeLeft:null,rxBytes:30,txBytes:20,
  }));
};
const transport={
  listPppActiveStrict:id=>reader(id,'pppoe'),
  listHotspotActiveStrict:id=>reader(id,'hotspot'),
  // Phase 2 batch schedules both protocol reads per router, without sharing.
  batchFetchMikrotikActiveSessions:async(routers,kind)=>
    (await Promise.all(routers.flatMap(r=>(kind?[kind]:['pppoe','hotspot']).map(type=>reader(r.id,type))))).flat(),
  parseUptime,
};
const mocks={
  '@/server/middleware/api-auth':{requirePermission:async()=>({authorized:true,session:{}})},
  '@/server/auth/resolve-operator-scope':{resolveSessionOperatorScope:async()=>scope},
  '@/server/services/mikrotik/active-sessions.service':transport,
  './active-sessions.service':transport,
  '../session-sync-report':backend('./src/server/services/session-sync-report.ts'),
  child_process:{exec:(_cmd,_opts,done)=>done(null,{stdout:'active'})},
};
function compile(file){
  const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{
    compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS},
  }).outputText;
  const exports={};
  new Function('exports','require',code)(exports,key=>mocks[key]??backend(key));
  return exports;
}
const sampler=compile('src/server/services/mikrotik/display-sampler.ts');
mocks['@/server/services/mikrotik/display-sampler']=sampler;
function handlers(root){
  return ['dashboard/stats','sessions'].map(name=>{
    const {GET}=compile(path.resolve(root,'src/app/api',name,'route.ts'));
    return async (query='',status=200)=>{
      const u=new URL('http://localhost/api/'+name+'?'+query);
      const res=await GET({url:u.href,nextUrl:u});
      assert.equal(res.status,status);
      return res.json();
    };
  });
}
const [dashboard,list]=handlers('.');
const pct=rows=>Math.round(rows.slice().sort((a,b)=>a-b)[Math.ceil(.95*rows.length)-1]);
const mib=n=>Math.round(n/1048576*10)/10;

async function seed(){
  await db.router.createMany({data:[radius,local,blocked].map((id,i)=>({
    id,name:id,shortname:id,nasname:'192.0.2.'+(81+i),ipAddress:'192.0.2.'+(81+i),authMode:i?'local':'radius',secret:'lab',
  }))});
  await db.pppoeArea.create({data:{id:area,name:area}});
  await db.pppoeUser.createMany({data:['a','x','y'].map(n=>({
    id:base+n,username:base+n,name:base+n,phone:'',password:'unused',routerId:n==='a'?radius:local,areaId:n==='y'?null:area,
  }))});
  await db.radacct.createMany({data:['one','two','closed','mt-sync-ignore','hs-sync-ignore','foreign'].map(n=>({
    acctuniqueid:base+n,acctsessionid:n,username:base+'a',nasipaddress:n==='foreign'?'192.0.2.83':nas,
    acctstarttime:new Date(),acctstoptime:n==='closed'?new Date():null,acctsessiontime:10,
    calledstationid:'',callingstationid:'',acctterminatecause:'',framedipaddress:'192.0.2.119',
    acctinputoctets:200n,acctoutputoctets:400n,
  }))});
}
async function measure(phase,[stats,sessions],tabs) {
  sampler.invalidateDisplaySessions([local]);
  probes=0;
  const rss=process.memoryUsage().rss;
  let peak=rss;
  const timer=setInterval(()=>{peak=Math.max(peak,process.memoryUsage().rss)},10);
  const times=[];
  async function pair(){
    await Promise.all([stats,sessions].map(async call=>{
      const started=performance.now();
      const data=await call();
      times.push(performance.now()-started);
      if (phase==='after') {
        const sample=data.sessionFreshness??data.freshness;
        assert.equal(sample.expected,2);
        assert.equal(sample.ready+sample.pending,2);
        assert.equal(sample.failed,0);
      }
    }));
  }
  try {
    await Promise.all(Array.from({length:tabs},pair));
    const expected=phase==='after'?2:tabs*6;
    assert.equal(probes,expected);
    const retry=[];
    if (phase==='after') {
      await delay(500);
      await Promise.all(Array.from({length:tabs},async()=>{
        const start=performance.now();
        const [d,l]=await Promise.all([stats(),sessions()]);
        retry.push(performance.now()-start);
        assert.equal(d.sessionFreshness.ready,2);
        assert.equal(l.freshness.ready,2);
        assert.equal(d.stats.activeSessionsPPPoE,5);
        assert.equal(d.stats.activeSessionsHotspot,1);
        assert.equal(d.stats.onlinePppoeUsers,3);
        assert.equal(d.stats.onlineHotspotUsers,1);
        assert.equal(l.stats.pppoe,5);
        assert.equal(l.stats.hotspot,1);
        assert.equal(l.allTimeStats,null);
        assert.equal(l.sessions.find(s=>s.dataSource==='mikrotik').lastUpdate,l.freshness.oldestSampleAt);
      }));
      assert.equal(probes,expected);
    }
    console.log(JSON.stringify({phase,tabs,slowMs,requests:times.length,probes,
      responseP95Ms:pct(times),followUpPairP95Ms:retry.length?pct(retry):null,
      rssStartMiB:mib(rss),rssPeakMiB:mib(Math.max(peak,process.memoryUsage().rss))}));
  } finally {clearInterval(timer)}
}
test('dashboard + sessions with MariaDB, real shared sampler and synthetic slow router',async()=>{
  try {
    await seed();
    await list('routerId='+blocked,403);
    await dashboard('routerId='+blocked,403);
    assert.equal(probes,0);
    const history=await list('historyOnly=1');
    assert.equal(history.allTimeStats.totalSessions,3);
    assert.equal(history.allTimeStats.totalBandwidth,1800);
    assert.equal(history.allTimeStats.totalDuration,30);
    assert.equal(history.sessions,undefined);
    assert.equal(probes,0);
    if (process.env.DISPLAY_BASELINE_BACKEND) {
      const before=handlers(process.env.DISPLAY_BASELINE_BACKEND);
      for (const tabs of [1,5,20]) await measure('before',before,tabs);
    }
    for (const tabs of [1,5,20]) await measure('after',[dashboard,list],tabs);
    scope=scopeFor([radius,local],area);
    const branch=await list();
    assert.equal(branch.stats.pppoe,4);
    assert.equal(branch.stats.hotspot,0);
    assert.ok(!branch.sessions.some(s=>s.username===base+'y'));
    assert.equal((await dashboard()).stats.activeSessionsPPPoE,4);
    const restricted=await list('historyOnly=1&routerId='+local);
    assert.equal(restricted.allTimeStats.totalSessions,0);
    assert.equal((await list('historyOnly=1')).allTimeStats.totalSessions,3);
    const selected=await dashboard('routerId='+radius);
    assert.equal(selected.sessionFreshness.expected,0);
    assert.equal(selected.stats.activeSessionsPPPoE,2);
    assert.deepEqual(selected.routers.map(r=>r.id).sort(),[local,radius].sort());
    assert.equal(probes,2);
    scope=scopeFor([local]);
    failHotspot=true;
    sampler.invalidateDisplaySessions([local],'hotspot');
    const pending=await list('type=hotspot');
    assert.equal(pending.freshness.pending,1);
    assert.ok(pending.freshness.observations[0].lastReadAt);
    await delay(500);
    const failed=await list('type=hotspot');
    assert.equal(failed.freshness.failed,1);
    assert.equal(failed.freshness.observations[0].lastReadAt,pending.freshness.observations[0].lastReadAt);
    assert.deepEqual(failed.sessions,[]);
    assert.ok((await dashboard()).unavailable.includes('mikrotik'));
    assert.equal(probes,3);
  } finally {
    await db.$executeRaw`DELETE FROM session_observations WHERE router_id=${local}`;
    await db.radacct.deleteMany({where:{acctuniqueid:{startsWith:base}}});
    await db.pppoeUser.deleteMany({where:{id:{startsWith:base}}});
    await db.pppoeArea.deleteMany({where:{id:area}});
    await db.router.deleteMany({where:{id:{in:[radius,local,blocked]}}});
    await db.$disconnect();
  }
});
