// End-to-end lab bridge, launched from backend with --conditions=react-server --import tsx.
// Real route handlers, Prisma and rendered components. Replace the surrounding Next app,
// login shell, OS status and router transport. Serve only on an ephemeral loopback port.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const {once} = require('node:events');
const {spawn} = require('node:child_process');
const {setTimeout:delay} = require('node:timers/promises');
const ts = require('typescript');
const job = process.argv[2];
assert.ok(['dashboard','report'].includes(job));
const url = new URL(process.env.DATABASE_URL);
assert.equal(process.env.V24_DISPOSABLE_DB,'yes');
assert.equal(url.href,process.env.TEST_DATABASE_URL);
assert.equal(url.protocol,'mysql:');
assert.equal(url.host,'127.0.0.1:3306');
assert.equal(url.pathname,job==='report'?'/phase3_checks':'/phase3_perf');
assert.equal(url.search,'');
const {prisma:db} = require('../src/server/db/client.ts');
const mod = require('../src/server/services/mikrotik/display-sampler.ts');
const {storeSessionObservations} = require('../src/server/services/session-sync-report.ts');
const root = path.resolve('..');
const labId = 'p3-ui-';
const ids = ['p3-ui-fast','p3-ui-slow'];
let polls = 0;
const sample = mod.createDisplaySampler(async(routerId,type)=>{
  assert.ok(ids.includes(routerId));
  polls++;
  const readAt = new Date().toISOString();
  await delay(routerId===ids[0]?30:950);
  await storeSessionObservations(type,[{id:routerId,ok:true,readAt}]);
  return Array.from({length:25},(_,i)=>({routerId,type,username:routerId+'-'+type+'-'+i}));
});
const scope = {userId:'lab',username:'lab',role:'SUPER_ADMIN',isGlobal:true,isDenied:false,allowedRouterIds:null,allowedAreaId:null};
function loadGet(name){
  const code = ts.transpileModule(fs.readFileSync(path.resolve('src/app/api',name,'route.ts'),'utf8'),{
    compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS},
  }).outputText;
  const adapters = {
    'next/server': {NextResponse: Response},
    '@/server/middleware/api-auth': {requirePermission:async()=>({authorized:true,userId:'lab',session:{user:scope}})},
    '@/server/auth/resolve-operator-scope': {resolveSessionOperatorScope:async()=>scope},
    '@/server/services/mikrotik/display-sampler': {...mod,displaySessions:sample},
    'child_process': {exec:(_cmd,...args)=>args.at(-1)(null,{stdout:'active\n',stderr:''})},
  };
  const moduleExports = {};
  new Function('exports','require',code)(moduleExports,key=>adapters[key]??require(key));
  return moduleExports.GET;
}
const endpoints = job==='report'?['admin/laporan']:['dashboard/stats','dashboard/analytics','dashboard/new-customers','dashboard/payment-activity','dashboard/revenue-trend'];
const routes = new Map(endpoints.map(key=>['/api/'+key,loadGet(key)]));
let durations = [], failures = [], seen = new Set(), reads = 0, ready = 0, pending = 0;
let origin = '';
let distributions = {};
const log = value=>console.log(JSON.stringify(value));
const server = http.createServer(async(req,res)=>{
  try{
    if(req.method!=='GET'||req.headers.host!==new URL(origin).host) return res.writeHead(400).end();
    const {pathname} = new URL(req.url,origin);
    if(job==='dashboard' && pathname==='/reset'){
      sample.invalidate(ids);
      polls=0; durations=[]; distributions={}; ready=pending=reads=0; seen.clear();
      return res.end('ok');
    }
    if(job==='dashboard' && pathname==='/measure'){
      durations.sort((a,b)=>a-b);
      return res.end(JSON.stringify({polls,reads,ready,pending,distributions,failures,routes:[...seen].sort(),
        p95ApiMs:durations[Math.ceil(.95*durations.length)-1],serverRssMiB:Math.round(process.memoryUsage().rss/1048576)}));
    }
    const handler = routes.get(pathname);
    if(!handler) return res.writeHead(404).end();
    const t = performance.now();
    const request = new Request(new URL(req.url,origin));
    request.nextUrl = new URL(request.url);
    const result = await handler(request);
    const body = await result.text();
    const data = JSON.parse(body);
    assert.equal(result.status,200,pathname+' '+body.slice(0,200));
    if(pathname.endsWith('/stats')){
      reads++;
      const selected=request.nextUrl.searchParams.get('routerId');
      if(selected) assert.ok(ids.includes(selected));
      assert.equal(data.stats.totalPppoeUsers,selected?500:1000);
      assert.equal(data.sessionFreshness.expected,selected?2:4);
      const count = data.sessionFreshness.ready;
      // The independent transports can finish on opposite sides of the
      // deadline. Verify the actual rows for each protocol, even at 3/4.
      const f = data.sessionFreshness;
      const sources = selected ? [selected] : ids;
      const expected = sources.flatMap(id=>['pppoe','hotspot'].map(k=>id+'/'+k));
      assert.deepEqual(f.observations.map(x=>x.routerId+'/'+x.type).sort(),expected.sort());
      assert.equal(f.failed,0);
      assert.equal(f.pending+count,f.expected);
      const good=f.observations.filter(x=>x.status==='ready');
      assert.equal(good.length,count);
      assert.ok(good.every(x=>x.ageMs!==null&&x.ageMs>=0&&x.ageMs<f.ttlMs));
      const totals=k=>25*good.filter(x=>x.type===k).length;
      assert.equal(data.stats.activeSessionsPPPoE,totals('pppoe'));
      assert.equal(data.stats.activeSessionsHotspot,totals('hotspot'));
      distributions[count]=(distributions[count]||0)+1;
      if(count===data.sessionFreshness.expected) ready++; else pending++;
      assert.equal(f.oldestAgeMs,count?Math.max(...good.map(x=>x.ageMs)):null);
    }
    if(pathname.endsWith('/analytics')){
      const count=data.data.users.byStatus.reduce((n,row)=>n+row.value,0);
      assert.equal(count,request.nextUrl.searchParams.has('routerId')?500:1000);
    }
    seen.add(pathname);
    durations.push(Math.round(performance.now()-t));
    res.writeHead(200,{'content-type':'application/json','cache-control':'no-store'}).end(body);
  }catch(e){
    if(!failures.length) console.error(e);
    failures.push(String(e).slice(0,180));
    res.writeHead(500).end('{}');
  }
});
async function runBrowser(script,env){
  const child = spawn(process.execPath,[path.join(root,'frontend/scripts',script),root],{
    stdio:'inherit',env:{...process.env,DATABASE_URL:'',TEST_DATABASE_URL:'',MYSQL_PWD:'',...env},
  });
  const [exit] = await once(child,'exit');
  assert.equal(exit,0);
  assert.deepEqual(failures,[]);
}
async function dashboard(){
  assert.equal(await db.router.count(),0);
  assert.equal(await db.pppoeUser.count(),0);
  try{
    await db.router.createMany({data:ids.map((id,i)=>({id,name:id,nasname:'192.0.2.'+(i+1),shortname:id,
      ipAddress:'192.0.2.'+(i+1),authMode:'local',secret:'unused'}))});
    for(let j=0;j<4;j++) await db.pppoeUser.createMany({data:Array.from({length:250},(_,k)=>{
      const n=j*250+k, id=labId+'user-'+n;
      return {id,name:id,username:id,routerId:ids[n%2],password:'unused',phone:'',createdAt:new Date(Date.UTC(2025,1,1)+n*1000)};
    })});
    const now=new Date();
    await db.invoice.create({data:{id:labId,invoiceNumber:labId,userId:labId+'user-0',amount:250,status:'PAID',dueDate:now,paidAt:now}});
    await runBrowser('phase3-dashboard-load.mjs',{DASHBOARD_ORIGIN:origin});
  }finally{
    await db.invoice.deleteMany({where:{id:labId}});
    await db.pppoeUser.deleteMany({where:{id:{startsWith:labId}}});
    await db.router.deleteMany({where:{id:{in:ids}}});
    await db.$executeRaw`DELETE FROM session_observations WHERE router_id IN (${ids[0]},${ids[1]})`;
  }
}
async function report(){
  assert.equal(await db.invoice.count(),0);
  assert.equal(await db.pppoeUser.count(),0);
  try{
    await db.pppoeUser.create({data:{id:labId,name:'مشترك تجريبي',username:labId,password:'unused',phone:''}});
    const levels = [4999,5000,5001,10001,15001];
    for(const [idx,count] of levels.entries()){
      const month = '2026-0'+(idx+3), start = new Date(month+'-10T00:00:00Z');
      for(let i=0;i<count;i+=500) await db.invoice.createMany({data:Array.from({length:Math.min(500,count-i)},(_,k)=>{
        const number=i+k+1,id=labId+idx+'-'+number;
        return {id,userId:labId,invoiceNumber:id,amount:100+(number%37),status:['PAID','PENDING','OVERDUE'][number%3],
          createdAt:new Date(+start+number*1000),dueDate:start,customerName:'مشترك تجريبي',issuedProfileName:'تجريبية',issuedProfilePrice:100};
      })});
      const [sql] = await db.$queryRaw`SELECT COUNT(*) AS n, SUM(amount) AS s FROM invoices WHERE DATE_FORMAT(createdAt,'%Y-%m')=${month}`;
      assert.equal(Number(sql.n),count);
      log({event:'sql',month,n:count,amount:Number(sql.s)});
      const begin=performance.now();
      await runBrowser('report-exports-browser.mjs',{REPORT_ORIGIN:origin,REPORT_N:String(count),REPORT_MONTH:month,REPORT_AMOUNT:String(sql.s)});
      log({event:'export',month,n:count,elapsedMs:Math.round(performance.now()-begin),httpRequests:durations.length});
      durations=[];
    }
  }finally{
    await db.invoice.deleteMany({where:{userId:labId}});
    await db.pppoeUser.deleteMany({where:{id:labId}});
  }
}
async function main(){
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  origin='http://127.0.0.1:'+server.address().port;
  if(job==='report') await report(); else await dashboard();
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{server.close();await db.$disconnect()});
