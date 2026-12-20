// Run once per level on a separate, disposable and migrated local database.
// Poll the real subscriber list and display sampler in parallel. The router
// transport is synthetic. No router record is provisioned or contacted.
const assert = require('node:assert/strict');
const {performance} = require('node:perf_hooks');
const {setTimeout: delay} = require('node:timers/promises');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const level = Number(process.argv[2]), seconds = Number(process.argv[3] ?? 1800);
assert.ok([1,5,20].includes(level) && Number.isInteger(seconds) && seconds >= 10 && seconds <= 3600);
const url = new URL(process.env.DATABASE_URL);
assert.equal(process.env.V24_DISPOSABLE_DB, 'yes');
assert.equal(url.href, process.env.TEST_DATABASE_URL);
assert.equal(url.protocol,'mysql:'); assert.equal(url.host,'127.0.0.1:3306');
assert.equal(url.pathname,'/phase3_p'+level); assert.equal(url.search,'');
const {prisma: db} = require('../src/server/db/client.ts');
const {listPppoeUsers} = require('../src/server/services/pppoe.service.ts');
const file = '../src/server/services/mikrotik/display-sampler.ts';
const {createDisplaySampler} = require(file);
const digest = f=>createHash('sha256').update(fs.readFileSync(require.resolve(f))).digest('hex');
const pct=(a,p)=>a.slice().sort((x,y)=>x-y)[Math.max(0,Math.ceil(a.length*p)-1)] ?? null;
const stats=a=>({count:a.length,p50:pct(a,.5),p95:pct(a,.95),p99:pct(a,.99),max:pct(a,1)});
const fixed=n=>Math.round(n*100)/100;
const log=o=>console.log(JSON.stringify(o));
const ids=['demo-fast','demo-slow'];
let polls=0,overAge=0;
const sample=createDisplaySampler(async (routerId,type)=>{
  polls++;
  await delay(routerId===ids[0]?30:950);
  return Array.from({length:25},(_,n)=>({routerId,type,username:'demo-'+n}));
});
async function main(){
  assert.equal(await db.router.count(),0);
  assert.equal(await db.pppoeUser.count(),0);
  const startDate=Date.UTC(2026,11,1);
  for(let j=0;j<4;j++) await db.pppoeUser.createMany({data:Array.from({length:250},(_,k)=>{
    const n=j*250+k;const id='fixture-'+String(n).padStart(4,'0');
    return {id,name:id,username:id,password:'unused',phone:'',createdAt:new Date(startDate+n*1000)};
  })});
  try {
    const list=async i=>{
      const page=1+i%20;
      const rows=await listPppoeUsers({page,limit:50,scopeWhere:{},allowFleet:true});
      assert.equal(rows.count,50);assert.equal(rows.total,1000);
      assert.equal(rows.users[0].id,'fixture-'+String(999-(page-1)*50).padStart(4,'0'));
      assert.equal(rows.summary.active,1000);
    };
    await list(0);
    let listErrors=0,viewErrors=0,partial=0,staleIgnored=0,full=0;
    const latencies=[],times=[],ages=[],memory=[],cpu=process.cpuUsage();
    const waves=Math.floor(seconds/5);
    const start=performance.now();
    log({event:'start',start:new Date().toISOString(),level,seconds,waves,tickMs:5000,rows:1000,
      samplerHash:digest(file),listHash:digest('../src/server/services/pppoe.service.ts')});
    const pauseUntil=async ms=>{while(performance.now()<ms)await delay(Math.max(1,Math.ceil(ms-performance.now())))};
    for(let i=0;i<waves;i++){
      await pauseUntil(start+i*5000);
      const t=performance.now(),prev=polls;
      const listJobs=Array.from({length:level},async (_,k)=>{
        const before=performance.now();
        try{await list(i+k);} catch(e){if(!listErrors)log({event:'list-error',reason:e.name});listErrors++}
        return fixed(performance.now()-before);
      });
      const samples=Array.from({length:level},async ()=>{
        const before=performance.now();
        try{
          const {sessions,freshness:f}=await sample(ids);
          assert.equal(f.expected,4);
          assert.equal(f.failed,0);
          assert.equal(f.ready+f.pending,4);
          assert.equal(sessions.length,f.ready*25);
          if(f.oldestAgeMs!==null)ages.push(f.oldestAgeMs);
          for(const item of f.observations){
            const included=sessions.some(r=>r.routerId===item.routerId && r.type===item.type);
            if(included&&(item.status!=='ready'||item.ageMs>=f.ttlMs||item.ageMs<0))overAge++;
          }
          if(f.ready===4)full++;else partial++;
          staleIgnored+=f.stale;
        } catch(e){if(!viewErrors)log({event:'view-error',reason:e.name});viewErrors++}
        return fixed(performance.now()-before);
      });
      const [lat,view]=await Promise.all([Promise.all(listJobs),Promise.all(samples)]);
      latencies.push(...lat);times.push(...view);
      const rss=fixed(process.memoryUsage().rss/1048576);memory.push(rss);
      log({event:'wave',index:i+1,ms:fixed(t-start),reads:polls-prev,lat,view,rss,full,partial,staleIgnored,overAge,listErrors,viewErrors});
    }
    await pauseUntil(start+seconds*1000);
    const done=performance.now(),used=process.cpuUsage(cpu);
    log({event:'end',end:new Date().toISOString(),level,elapsedSeconds:fixed((done-start)/1000),
      list:stats(latencies),view:stats(times),age:stats(ages),rssMiB:stats(memory),peakMiB:fixed(process.resourceUsage().maxRSS/1024),
      cpuSeconds:fixed((used.user+used.system)/1e6),full,partial,staleIgnored,polls,
      overAge,listErrors,viewErrors,rate:fixed((listErrors+viewErrors)*100/(2*level*waves))});
    assert.equal(overAge+listErrors+viewErrors,0);
    assert.ok(full>0 && partial>0);
  }finally{
    await db.pppoeUser.deleteMany({where:{username:{startsWith:'fixture-'}}});
  }
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>db.$disconnect());
