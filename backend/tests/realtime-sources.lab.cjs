// From backend/: node --import tsx --test tests/realtime-sources.lab.cjs
// Every RouterOS operation and database read is local and synthetic.
const assert = require('node:assert/strict');
const test = require('node:test');
const {NextRequest} = require('next/server');
const {buildOperatorScope} = require('@/server/auth/tenant-scope');
const routers = ['A','B'].map(id=>({id,name:'fixture '+id,username:'demo',password:'demo',ipAddress:id+'.invalid',port:8728}));
const globalScope = buildOperatorScope({id:'admin',role:'SUPER_ADMIN'});
let scope=globalScope, fixtures={}, opened=[], closed=0, lookups=[];
function stub(id, exports) {
  const filename = require.resolve(id);
  require.cache[filename] = {id:filename,filename,loaded:true,exports};
}
stub('server-only',{});
stub('@/server/middleware/api-auth',{requirePermission:async permission=>{
  assert.equal(permission,'sessions.view');
  return {authorized:true,session:{user:{id:scope.userId}}};
}});
stub('@/server/auth/resolve-operator-scope',{resolveSessionOperatorScope:async()=>scope});
stub('@/server/crypto/secret-vault',{decryptSecret:()=>''});
stub('@/server/db/client',{prisma:{
  router:{findMany:async({where})=>routers.filter(r=>!where.id||where.id===r.id||where.id.in?.includes(r.id))},
  pppoeUser:{findMany:async({where})=>{
    lookups.push(where);
    return where.username.in.filter(name=>!where.areaId||name==='foo').map(username=>({username,name:'customer '+where.routerId}));
  }},
  hotspotVoucher:{findMany:async({where})=>where.code.in.map(code=>({code,id:where.routerId+'-'+code}))},
}});
stub('node-routeros',{RouterOSAPI:class {
  constructor({host}){this.router=host[0];opened.push(host);}
  on(){}
  async connect(){}
  async close(){closed++;}
  async write(path){
    const source={'/ip/hotspot/active/print':'hotspot','/ppp/active/print':'pppoe','/interface/print':'counters'}[path];
    assert.ok(source);
    const value=fixtures[this.router]?.[source];
    if(value==='fail')throw Error('not-for-client');
    return value===undefined?[]:value;
  }
}});
const {GET}=require('@/app/api/sessions/realtime/route');
async function read(query='',status=200){
  const response=await GET(new NextRequest('http://localhost/api/sessions/realtime?'+query));
  assert.equal(response.status,status);
  const data=await response.json();
  assert.doesNotMatch(JSON.stringify(data),/not-for-client|password/);
  return data;
}
test.beforeEach(()=>{scope=globalScope;fixtures={};opened=[];closed=0;lookups=[];});
test.afterEach(()=>assert.equal(closed,opened.length));
test('measured zero, missing and unrequested protocols are distinct',async()=>{
  let data=await read('routerId=A');
  assert.deepEqual([data.status,data.stats.total,data.stats.hotspot,data.stats.pppoe,data.stats.totalBandwidth],['ready',0,0,0,0]);
  data=await read('routerId=A&type=hotspot');
  assert.deepEqual([data.stats.hotspot,data.stats.pppoe],[0,null]);
  data=await read('routerId=unconfigured');
  assert.deepEqual([data.status,data.stats.total],['no_routers',null]);
  await read('type=unknown',400);
});
test('both reads failed, including a malformed reply, never means zero online',async()=>{
  fixtures.A={hotspot:'fail',pppoe:'fail'};
  const data=await read('routerId=A',503);
  assert.deepEqual([data.status,data.stats.total,data.stats.totalBandwidth,data.coverage.failed],['unavailable',null,null,2]);
  assert.ok(data.coverage.observations.every(o=>o.reason&&o.count===null&&o.sampledAt===null));
  fixtures.A={hotspot:[{}],pppoe:null};
  assert.equal((await read('routerId=A',503)).coverage.failed,2);
});
test('two routers, partial coverage, missing counters and identity tied to the correct network',async()=>{
  fixtures.A={hotspot:'fail',pppoe:[{name:'foo'}],counters:'fail'};
  fixtures.B={hotspot:[{user:'bar','bytes-in':'0','bytes-out':'0'}],pppoe:[{name:'foo'}],
    counters:[{type:'pppoe-in',name:'pppoe-foo','rx-byte':'0','tx-byte':'80'}]};
  const data=await read();
  assert.deepEqual([data.status,data.coverage.ready,data.coverage.failed,data.stats.total,data.stats.pppoe,
    data.stats.hotspot,data.stats.totalBandwidth],['partial',3,1,null,2,null,null]);
  assert.deepEqual(data.sessions.map(row=>[row.router.id,row.user?.name,row.totalBytes]),
    [['A','customer A',null],['B',undefined,0],['B','customer B',80]]);
  const isolated=await read('routerId=B&search=customer');
  assert.deepEqual([isolated.stats.total,isolated.stats.totalBandwidth],[1,80]);
});
test('a restricted account cannot query another site or disclose other areas',async()=>{
  scope=buildOperatorScope({id:'viewer',role:'VIEWER',collectorRouterIds:['A'],areaId:'east'});
  await read('routerId=B',403);
  await read('routerId=A&type=hotspot',403);
  assert.equal(opened.length,0);
  fixtures.A={pppoe:[{name:'foo'},{name:'other'}]};
  const data=await read();
  assert.deepEqual(opened,['A.invalid']);
  assert.equal(lookups[0].areaId,'east');
  assert.deepEqual(data.sessions.map(row=>row.username),['foo']);
});
