// Run only on disposable migrated phase3_sync. No physical devices, deliveries or live accounts.
// V24_DISPOSABLE_DB=yes node --conditions=react-server --import tsx --test tests/session-sync.lab.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { randomUUID } = require('node:crypto');

const url = new URL(process.env.DATABASE_URL);
assert.equal(process.env.V24_DISPOSABLE_DB, 'yes');
assert.equal(url.href, process.env.TEST_DATABASE_URL);
assert.equal(url.host, '127.0.0.1:3306');
assert.equal(url.pathname, '/phase3_sync');
assert.equal(url.protocol, 'mysql:');
assert.equal(url.search, '');

const { prisma: db } = require('../src/server/db/client.ts');
function load(file, deps = {}) {
  const source = fs.readFileSync(file, 'utf8');
  const code = ts.transpileModule(source, {
    compilerOptions: {target:ts.ScriptTarget.ES2022, module:ts.ModuleKind.CommonJS},
  }).outputText;
  const exports = {};
  new Function('exports', 'require', code)(exports, name => deps[name] ?? require(name));
  return exports;
}

test('M11: independent reads, failures, last good timestamp, retry, scope and strict response checks', async t => {
  const prefix = 'm11-' + randomUUID().slice(0, 8);
  const ids = ['a', 'b', 'inactive', 'elsewhere', 'radius'].map(s => prefix+'-'+s);
  const [a,b,inactive,elsewhere,radius] = ids;
  const devices = ids.map((id,i) => ({
    id, name:id, shortname:id, username:'fixture', password:'fixture', secret:id,
    authMode:id===radius?'radius':'local', isActive:id!==inactive,
    ipAddress:'192.0.2.'+(i+1), nasname:'192.0.2.'+(i+1),
  }));
  const reads = new Map([['192.0.2.1', [{user:'sample'}]], ['192.0.2.2', []]]);
  const scope = { isGlobal:false, isDenied:false, allowedRouterIds:[a,b,inactive] };
  const calls = [], invalidated = [], reconciled = [];
  class Fixture {
    constructor({host}) { this.host = host; }
    on(event,callback) { if (event==='error') this.onError = callback; }
    async connect() {}
    async close() {}
    async write(command) {
      calls.push([this.host,command]);
      const reply = reads.get(this.host);
      if (reply==='interrupted') { this.onError(); return []; }
      if (reply instanceof Error) throw reply;
      return reply;
    }
  }
  const dependencies = {
    '@/server/middleware/api-auth': {requireAnyPermission:async()=>({authorized:true,session:{}})},
    '@/server/auth/resolve-operator-scope': {resolveSessionOperatorScope:async()=>scope},
    '@/server/services/mikrotik/display-sampler': {invalidateDisplaySessions:(ids,type)=>invalidated.push({ids,type})},
    '@/server/services/mikrotik/active-sessions.service': load('src/server/services/mikrotik/active-sessions.service.ts',{
      'node-routeros': { RouterOSAPI:Fixture },
      '@/server/crypto/secret-vault': { decryptSecretSafe:v=>v },
    }),
    '@/server/cron/additional-jobs': {
      runPppoeSessionSync: async ({routerIds})=>{
        reconciled.push(routerIds);
        return { routers:routerIds.map(id=>({id,active:1,readAt:new Date().toISOString(),ok:true,issue:'ambiguous'})), closed:0,errors:['fixture'] };
      },
    },
  };
  const route = 'src/app/api/sessions/sync/route.ts';
  const {POST} = load(route,dependencies);
  async function call(query,status,handler=POST) {
    const response = await handler({nextUrl:new URL('https://fixture.invalid/?'+query)});
    assert.equal(response.status,status);
    const json = await response.json();
    assert.doesNotMatch(JSON.stringify(json), /secret error|fixture password/);
    return json;
  }
  if (process.env.PHASE2_ROOT) {
    const old = load(path.join(process.env.PHASE2_ROOT,route),{...dependencies,
      '@/server/cron/additional-jobs':{runPppoeSessionSync: async()=>({errors:['a','b']})},
    });
    assert.equal((await call('type=pppoe',200,old.POST)).success,true);
    t.diagnostic('Before: two reported errors still returned HTTP 200 success=true.');
  }
  t.after(async()=>{
    await db.sessionObservation.deleteMany({where:{routerId:{in:ids}}});
    await db.router.deleteMany({where:{id:{in:ids}}});
    await db.$disconnect();
  });
  await db.router.createMany({data:devices});
  let reply = await call('type=hotspot',200);
  assert.equal(reply.success,true);
  const ok = reply.summary.observations;
  assert.deepEqual(ok.map(r=>[r.routerId,r.active]),[[a,1],[b,0]]);
  assert.deepEqual(invalidated[0],{ids:[a,b],type:'hotspot'});
  assert.ok(ok.every(r=>r.lastReadAt===r.readAt && r.readAt));
  reads.set('192.0.2.2',new Error('secret error'));
  reply = await call('type=hotspot',207);
  assert.equal(reply.success,false);
  const partial = reply.summary.observations;
  assert.equal(reply.summary.state,'partial');
  assert.equal(reply.summary.ready,1);
  assert.equal(reply.summary.failed,1);
  assert.equal(partial[1].active,null);
  assert.equal(partial[1].lastReadAt,ok[1].readAt);
  reads.set('192.0.2.1',[{user:'sample'},{}]);
  reply = await call('type=hotspot',503);
  assert.equal(reply.success,false);
  assert.equal(reply.summary.state,'failed');
  assert.equal(reply.summary.failed,2);
  assert.deepEqual(reply.summary.observations.map(r=>r.lastReadAt),partial.map(r=>r.lastReadAt));
  assert.ok(reply.summary.observations.every(r=>r.active===null && r.readAt===null));
  t.diagnostic('Now: 2/2 HTTP 200 including true zero, 1/2 HTTP 207, 0/2 HTTP 503 and both trusted times preserved.');
  const history = require('../src/server/services/session-sync-report.ts');
  await history.storeSessionObservations('hotspot',[{id:a,ok:true,readAt:'2000-01-01T00:00:00Z'}]);
  assert.equal((await history.lastSessionObservations('hotspot',[a])).get(a),partial[0].readAt);
  calls.length=0;
  reads.set('192.0.2.2',[]);
  assert.equal((await call('type=hotspot&routerId='+b,200)).summary.ready,1);
  assert.deepEqual(calls,[['192.0.2.2','/ip/hotspot/active/print']]);
  reads.set('192.0.2.2','interrupted');
  await call('type=hotspot&routerId='+b,503);
  await call('type=pppoe&routerId='+b,503);
  reads.set('192.0.2.2',Object.assign(new Error('!empty'),{errno:'UNKNOWNREPLY'}));
  reply = await call('type=pppoe&routerId='+b,503);
  assert.equal(reply.summary.observations[0].lastReadAt,null);
  reads.set('192.0.2.2',[]);
  assert.equal((await call('type=pppoe&routerId='+b,200)).summary.observations[0].active,0);
  calls.length=0;
  await call('type=pppoe&routerId='+elsewhere,403);
  await call('type=pppoe&routerId='+inactive,404);
  await call('type=other',400);
  await call('type=hotspot&routerId=',400);
  await call('type=hotspot&routerId='+a+'&routerId='+b,400);
  assert.equal(calls.length,0);
  assert.equal(reconciled.length,0);
  scope.allowedRouterIds.push(radius);
  reply = await call('type=pppoe&routerId='+radius,207);
  assert.equal(reply.summary.observations[0].needsReview,true);
  assert.equal(reply.summary.warning,true);
  assert.deepEqual(reconciled,[[radius]]);
  scope.allowedAreaId='sample';
  reads.set('192.0.2.5',[{name:'sample'}]);
  reply = await call('type=pppoe&routerId='+radius,200);
  assert.equal(reply.summary.observations[0].active,null);
  assert.equal(reconciled.length,1);
  t.diagnostic('Scoped retry only, malformed reply rejected, isolated protocols, monotonic history, scoped RADIUS warning, area-limited read only.');
  scope.allowedAreaId=null;
  const degraded = load(route,{...dependencies,
    '@/server/services/session-sync-report':{
      ...history,storeSessionObservations:async()=>{throw new Error('secret error');},
    },
  });
  reads.set('192.0.2.2',[]);
  reply = await call('type=hotspot&routerId='+b,207,degraded.POST);
  assert.equal(reply.success,false);
  assert.equal(reply.summary.historyUnavailable,true);
  assert.equal(reply.summary.observations[0].active,0);
  assert.ok(reply.summary.observations[0].lastReadAt);
  reads.set('192.0.2.2',null);
  reply = await call('type=hotspot&routerId='+b,503,degraded.POST);
  assert.equal(reply.summary.observations[0].active,null);
  assert.ok(reply.summary.observations[0].lastReadAt);
  t.diagnostic('Unavailable persistence surfaces partial status without discarding older reliable timestamps.');
});
