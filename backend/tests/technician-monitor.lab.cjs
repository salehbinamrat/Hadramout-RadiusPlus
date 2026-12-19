// V24_DISPOSABLE_DB=yes node --conditions=react-server --import tsx --test tests/technician-monitor.lab.cjs
// Only the identity provider and router transport are synthetic. No device I/O.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const ts = require('typescript');
const { PrismaClient } = require('@prisma/client');
const url = new URL(process.env.DATABASE_URL);
assert.equal(process.env.V24_DISPOSABLE_DB, 'yes');
assert.equal(url.href, process.env.TEST_DATABASE_URL);
assert.equal(url.protocol, 'mysql:');
assert.equal(url.host, '127.0.0.1:3306');
assert.equal(url.pathname, '/phase3_monitor');
assert.equal(url.search, '');
const db = new PrismaClient();
const prefix = 'm22'+crypto.randomUUID().slice(0,6);
const [a,b,c] = ['a','b','c'].map(x => prefix+x);
const seed = n => prefix+'-'+String(n).padStart(4,'0');
const ips = ['192.0.2.21','192.0.2.22','192.0.2.23'];
let claims = {role:'technician', id:a};
let failed = true;
const probes = [];
const deps = {
  '@/server/db/client': { prisma:db },
  '@/server/auth/technician-secret': {},
  jose: {jwtVerify:async()=>({payload:claims})},
  '@/server/services/mikrotik/display-sampler': {displaySessions:async ids=>{
    probes.push(...ids);
    return {
      sessions: ids.includes(a) ? [{routerId:a, routerName:a, username:seed(1),ipAddress:'192.0.2.60',uptime:'1m'}] : [],
      freshness: { observations: ids.map(routerId => ({routerId, status:routerId===c && failed ? 'failed' : 'ready'})) },
    };
  }},
};
function load(path) {
  const source = readFileSync('src/'+path+'.ts','utf8');
  const js = ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  const target = {};
  new Function('exports','require',js)(target, name=>deps[name]??require(name));
  return target;
}
deps['@/server/auth/technician-auth'] = load('server/auth/technician-auth');
deps['./connectivity.service'] = deps['@/server/services/technician/connectivity.service'] = load('server/services/technician/connectivity.service');
deps['@/server/services/technician/monitor-access'] = load('server/services/technician/monitor-access');
const routes = Object.fromEntries(['monitor','sessions','offline','isolated'].map(p=>[p,load('app/api/technician/'+p+'/route').GET]));
async function call(path,query='',status=200) {
  const r = await routes[path]({url:'https://fixture.invalid/?'+query,cookies:{get:()=>({value:'fixture'})}});
  assert.equal(r.status,status,path+'?'+query);
  assert.match(r.headers.get('Cache-Control'),/private, no-store/);
  const data = await r.json();
  if (status===200) assert.doesNotMatch(JSON.stringify(data), /other-site/);
  return data;
}

test('M22 | technician search, scoped summaries and stable paging with actual MariaDB',async t=>{
  t.after(async()=>{
    await db.radacct.deleteMany({where:{acctuniqueid:{startsWith:prefix}}});
    await db.pppoeUser.deleteMany({where:{id:{startsWith:prefix}}});
    await db.technicianArea.deleteMany({where:{technicianId:a}});
    await db.technician.deleteMany({where:{id:a}});
    await db.adminUser.deleteMany({where:{id:a}});
    await db.pppoeArea.deleteMany({where:{id:{in:[a,b]}}});
    await db.router.deleteMany({where:{id:{in:[a,b,c]}}});
    await db.$disconnect();
  });
  assert.equal(await db.router.count(),0);
  await db.router.createMany({data:[a,b,c].map((id,i)=>({
    id, name:id===b?'other-site':id, shortname:id, nasname:ips[i], ipAddress:ips[i], secret:'fixture',
  }))});
  await db.pppoeArea.createMany({data:[{id:a,name:a},{id:b,name:b}]});
  await db.technician.create({data:{id:a,name:a,phoneNumber:a}});
  await db.adminUser.create({data:{id:a,username:a,name:a,password:'fixture',role:'TECHNICIAN',areaId:a,collectorRouterIds:[a]}});
  await call('monitor','',403);
  await db.technicianArea.create({data:{technicianId:a,areaId:a}});
  const user = (n, extra={}) => ({
    id:seed(n), username:seed(n),name:'مشترك '+String(n).padStart(4,'0'),password:'fixture',phone:'',areaId:a,routerId:a,...extra,
  });
  await db.pppoeUser.createMany({data:[
    ...Array.from({length:402},(_,i)=>user(i+1)),
    user(403,{routerId:c}),user(404,{status:'isolated'}),user(405,{status:'suspended'}),
    user(406,{name:'other-site',areaId:b,routerId:b}),user(407,{name:'other-site',areaId:b}),
    user(408,{name:'other-site',areaId:b,status:'isolated'}),
  ]});
  const row = (n,extra={})=>({
    acctuniqueid:seed(n),acctsessionid:seed(n),nasipaddress:ips[0],username:seed(n),acctstarttime:new Date(),
    callingstationid:'',calledstationid:'',acctterminatecause:'',framedipaddress:'192.0.2.8',...extra,
  });
  await db.radacct.createMany({data:[
    ...Array.from({length:299},(_,i)=>row(i+2)),row(406,{nasipaddress:ips[1]}),row(407),
    row(402,{nasipaddress:ips[1]}),row(403,{nasipaddress:ips[1],acctstoptime:new Date()}),
  ]});
  for(let n=0;n<5;n++) await db.radacct.createMany({data:Array.from({length:1000},(_,i)=>row(1000+n*1000+i,{username:'unregistered'}))});
  await db.radacct.create({data:row(301,{framedipaddress:'192.0.2.77'})});

  const summary=await call('monitor','view=summary');
  assert.deepEqual(summary.stats,{total:405,online:301,offline:101,unknown:1,isolated:2,active:403,stopped:0});
  assert.equal(summary.sessions.length,0);
  assert.deepEqual(summary.routers.map(r=>r.id),[a,c]);
  for(const endpoint of ['monitor','sessions']){
    const first=await call(endpoint,'limit=100&search='+seed(301));
    assert.deepEqual(first.sessions.map(r=>r.username),[seed(301)]);
    assert.deepEqual(first.pagination,{page:1,totalPages:1,limit:100,total:1});
    const last=await call(endpoint,'limit=100&page=4');
    assert.equal(last.sessions[0].username,seed(301));
    assert.equal(last.pagination.total,301);
    assert.equal((await call(endpoint,'source=radius&search=192.0.2.77')).pagination.total,1);
    assert.equal((await call(endpoint,'source=mikrotik')).pagination.total,1);
  }
  const offline=await call('offline','limit=100&state=offline&search='+seed(402));
  assert.deepEqual(offline.users.map(r=>r.username),[seed(402)]);
  assert.equal(offline.pagination.page,1);
  assert.equal(offline.summary.offline,1);
  assert.equal((await call('offline','limit=100&page=2&state=offline')).users[0].username,seed(402));
  assert.equal((await call('offline','state=unknown')).users[0].lastOnlineAt,null);
  assert.equal((await call('monitor','view=isolated&limit=1&page=2')).isolatedPagination.total,2);
  assert.equal((await call('isolated')).stats.totalIsolated,2);
  assert.equal((await call('monitor','search=%25_')).pagination.total,0);
  for(const p of ['page=0','page=2&page=3','page=1.5','limit=-1','state=x','source=x']) await call('monitor',p,400);
  await call('offline','routerId='+b,403);
  assert.equal((await call('monitor','areaId='+b)).stats.total,0);
  assert.ok(!probes.includes(b));

  failed=false;
  const retry=await call('offline','routerId='+c+'&state=offline');
  assert.equal(retry.summary.unknown,0);
  assert.equal(retry.users[0].username,seed(403));
  claims={id:a,role:'technician',type:'admin_user'};
  assert.equal((await call('monitor','view=summary')).stats.total,404);
  await call('monitor','routerId='+c,403);
  await db.adminUser.update({where:{id:a},data:{role:'COLLECTOR'}});
  await call('monitor','',401);
  claims={id:a,role:'technician'};
  await db.technicianArea.deleteMany({where:{technicianId:a}});
  await call('sessions','',403);
  await db.technician.update({where:{id:a},data:{isActive:false}});
  await call('offline','',401);
  t.diagnostic('301 online and 101 offline reached by first-page search and last-page navigation. Failed NAS recovered. Foreign area, NAS and inactive identities excluded.');
});
