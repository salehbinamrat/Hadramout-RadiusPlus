// Exercise the three real routes, live-session resolution and NAS matching with in-memory adapters only.
import {after, before, test} from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';

const src = new URL('../src/', import.meta.url);
const mocks = new Set(['next/server','@/server/middleware/api-auth','@/server/db/client',
  '@/server/services/billing/postpaid-isolir.service','@/server/services/mikrotik/ppp-secret.service',
  './radius/coa.service','@/server/services/radius/coa.service','@/server/crypto/secret-vault',
  '@/server/services/activity-log.service','@/server/services/notifications/dispatcher.service']);
const hooks = registerHooks({resolve(spec,context,next) {
  if (context.parentURL?.startsWith(src.href) && spec!=='node:net') {
    if (mocks.has(spec)) return {shortCircuit:true,url:import.meta.url};
    if (!['@/server/auth/resolve-operator-scope','@/server/auth/tenant-scope','./tenant-scope',
      '@/server/services/pppoe-bulk-scope','./radius/access-policy','./radius/verified-disconnect',
      '@/server/services/radius/access-policy','@/server/services/radius/verified-disconnect'].includes(spec))
      throw Error('Unexpected bulk dependency ' + spec);
    const url = spec.startsWith('@/') ? new URL(spec.slice(2)+'.ts',src) : new URL(spec+'.ts',context.parentURL);
    return {shortCircuit:true,url:url.href};
  }
  return next(spec,context);
}});

let status, update, single, state;
export let prisma;
export const NextResponse = Response;
export const logActivity = async entry=>state.audit.push(entry.metadata);
export const NotificationService = {notifyUserStatusChange:async ()=>{}};
export const requirePermission = async key=>{
  assert.equal(key,'customers.edit');
  return {authorized:true,session:{user:{id:'a',role:'SUPER_ADMIN'}}};
};
export const isIsolirMode = value=>value==='DUE_DATE';
export const applyPostpaidIsolirMode = async (_,where)=>state.billing.push(where);
export const syncDueDateIsolir = async where=>state.billing.push(where);
export const shouldManagePppSecretForSuspend = mode=>mode==='local';
export const managePppSecret = async id=>{state.devices.push(id);throw Error('device-private-detail');};
export const kickPppoeSession = async id=>state.devices.push(id);
export const sendDisconnectRequest = async args=>{state.sent.push(args);return {success:state.ack};};
export const decryptSecret = value=>value;
after(()=>hooks.deregister());
before(async ()=>{
  ({PUT:single} = await import(new URL('app/api/pppoe/users/status/route.ts',src)));
  ({PUT:status} = await import(new URL('app/api/pppoe/users/bulk-status/route.ts',src)));
  ({PUT:update} = await import(new URL('app/api/pppoe/users/bulk-update/route.ts',src)));
});

const source = {id:'r1',nasname:'192.0.2.1',ipAddress:'192.0.2.1',authMode:'radius',isActive:true,secret:'private-secret'};
const dest = {...source,id:'r2',ipAddress:'192.0.2.2',nasname:'192.0.2.2'};
const actor = {id:'a',role:'ADMIN',isActive:true,areaId:'north',collectorRouterIds:['r1','r2']};
const subscriber = {id:'u',approvalStatus:null,areaId:'north',username:'subscriber-private',password:'password-private',routerId:'r1',
  createdAt:new Date(1000),updatedAt:new Date(2000),router:source,status:'active',connectionType:'PPPOE'};
function setup({operator=actor,users=[subscriber],routers=[source,dest],count=users.length,ack=true}={}) {
  state = {writes:[],sql:[],sent:[],audit:[],deletes:[],devices:[],stops:[],billing:[],ack,lookups:0};
  const session = {username:subscriber.username,acctsessionid:'s',acctuniqueid:'key',radacctid:1n,
    acctstarttime:new Date(3000),nasipaddress:source.nasname};
  prisma = {
    adminUser:{findUnique:async ()=>operator},
    pppoeUser:{
      findMany:async ({where})=>{state.read=where;return users;},
      findFirst:async ({where,select})=>{
        if (select.id) {state.read=where;return users[0];}
        state.recheck=where;return {username:subscriber.username};
      },
      update:async ({where,data,select})=>{
        state.writes.push({where,data,select});
        if (!count) throw Object.assign(Error('write conflict'),{code:'P2025'});
        return {id:where.id,status:data.status,username:users[0].username,updatedAt:new Date(4000)};
      },
      updateMany:async args=>{state.writes.push(args);return {count};},
    },
    router:{
      findUnique:async ({where})=>{state.lookups++;return routers.find(r=>r.id===where.id);},
      findMany:async ({where})=>typeof where.OR[0].nasname==='string' ?
        routers.filter(r=>r.nasname===where.OR[0].nasname) : routers,
    },
    radcheck:{deleteMany:async ({where})=>state.deletes.push(where)},
    radreply:{deleteMany:async ({where})=>state.deletes.push(where)},
    radacct:{findMany:async ()=>[session],updateMany:async args=>state.stops.push(args)},
    $transaction:async callback=>callback(prisma),
    $executeRaw:async (strings,...args)=>state.sql.push([strings.join('?'),...args]),
  };
  return state;
}
const call = (fn,body)=>fn(
  new Request('http://fixture/',{method:'PUT',body:JSON.stringify({userIds:['u'],...body})}));
const approved = [{approvalStatus:null},{approvalStatus:'approved'}];
const blocked = {status:'blocked'};
const move = {routerId:'r2'};
const untouched = s=>assert.deepEqual([s.writes,s.sql,s.sent,s.devices,s.billing],[[],[],[],[],[]]);

test('stale session role never bypasses current disabled, missing or unassigned admin', async ()=>{
  for (const operator of [null,{...actor,role:'SUPER_ADMIN',isActive:false},{id:'a',role:'ADMIN',isActive:true}]) {
    for (const [fn,body] of [[status,blocked],[update,move]]) {
      const s=setup({operator});
      assert.equal((await call(fn,body)).status,403);
      assert.equal(s.read,undefined);
      untouched(s);
    }
  }
});

test('mixed selection, collation aliases, moved area, unassigned and foreign source fail as a unit', async ()=>{
  for (const [fn,body] of [[status,blocked],[update,move]]) {
    for (const changes of [{id:'U'},{areaId:'south'},{routerId:null,router:null},{routerId:'foreign'}, {router:dest}]) {
      const s=setup({users:[{...subscriber,...changes}]});
      assert.equal((await call(fn,body)).status,403);
      untouched(s);
    }
    const s=setup();
    assert.equal((await call(fn,{...body,userIds:['u','missing']})).status,403);
    untouched(s);
  }
});

test('destination requires explicit assignment and unambiguous active NAS even with a valid source',async ()=>{
  for (const routerId of [null,'foreign','all','global',' r2','']) {
    const s=setup();
    assert.ok([400,403].includes((await call(update,{routerId})).status));
    assert.equal(s.lookups,0);
    untouched(s);
  }
  for (const routers of [[source],[source,{...dest,isActive:false}],[source,dest,{...dest,id:'shadow'}]]) {
    const s=setup({routers});
    assert.equal((await call(update,move)).status,403);
    untouched(s);
  }
});

test('writes enforce assignment and revision before RADIUS and device work', async ()=>{
  for (const [fn,body] of [[status,blocked],[update,move]]) {
    const s=setup({count:0});
    assert.equal((await call(fn,body)).status,409);
    assert.deepEqual(s.read,{areaId:'north',routerId:{in:['r1','r2']},id:{in:['u']},OR:approved});
    assert.deepEqual(s.writes[0].where,{...s.read,OR:[{id:'u',areaId:'north',routerId:'r1',updatedAt:subscriber.updatedAt,approvalStatus:null}]});
    assert.deepEqual([s.sql,s.sent,s.devices],[[],[],[]]);
  }
});

test('area-only billing retains its filter and cannot perform device changes',async ()=>{
  const s=setup({operator:{...actor,collectorRouterIds:[]}});
  assert.equal((await call(update,{billingDay:10,postpaidIsolirMode:'DUE_DATE'})).status,200);
  assert.deepEqual(s.billing,[s.read,s.read]);
  assert.deepEqual(s.read,{id:{in:['u']},areaId:'north',OR:approved});
  assert.equal((await call(status,blocked)).status,403);
  assert.equal((await call(update,move)).status,403);
});

test('successful move targets only the previous NAS, and failed ACK never stops accounting',async ()=>{
  for (const [fn,body,ack] of [[update,move,true],[status,blocked,false]]) {
    const s=setup({ack});
    const result=await call(fn,body);
    assert.equal(result.status,200);
    assert.equal(s.sent.length,1);
    assert.equal(s.sent[0].nasIpAddress,source.nasname);
    assert.equal(s.recheck.routerId,fn===update?'r2':'r1');
    assert.equal(s.stops.length,ack?1:0);
    const details=await result.json();
    assert.doesNotMatch(JSON.stringify(details),/private/);
    if (fn===status) assert.deepEqual(details.coa,{total:1,disconnected:0,failed:1});
  }
});

test('local device failure emits no private details and never attempts RADIUS fallback',async t=>{
  const local={...source,authMode:'local'};
  const s=setup({routers:[local],users:[{...subscriber,router:local}]});
  const logs=[];
  t.mock.method(console,'error',(...args)=>logs.push(args.map(String)));
  const result=await call(status,blocked);
  assert.equal(result.status,200);
  assert.deepEqual(s.devices,['r1','r1']);
  assert.equal(s.sent.length,0);
  assert.doesNotMatch(JSON.stringify(logs)+await result.text(),/private/);
});

test('single and bulk changes cannot bypass pending or rejected registration',async ()=>{
  for (const approvalStatus of ['pending','rejected']) {
    for (const [fn,body] of [[single,{userId:'u',status:'active'}],[status,{status:'active'}],
      [update,move],[update,{postpaidIsolirMode:'DUE_DATE'}]]) {
      const s=setup({users:[{...subscriber,approvalStatus}]});
      assert.ok([403,409].includes((await call(fn,body)).status));
      untouched(s);
    }
  }
});

test('single status checks the assignment and current revision before verified disconnect',async ()=>{
  for (const ack of [true,false]) {
    const s=setup({users:[{...subscriber,approvalStatus:'approved'}],ack});
    const result=await call(single,{userId:'u',...blocked});
    assert.equal(result.status,200);
    const body=await result.json();
    assert.deepEqual(body.coa,{success:ack});
    assert.deepEqual(s.writes[0].select,{id:true,username:true,status:true,updatedAt:true});
    assert.equal(s.writes[0].where.approvalStatus,'approved');
    assert.equal(s.recheck.approvalStatus,'approved');
    assert.equal(s.recheck.routerId,'r1');
    assert.equal(s.recheck.status,'blocked');
    assert.equal(+s.recheck.updatedAt,4000);
    assert.equal(s.sent.length,1);
    assert.equal(s.stops.length,ack?1:0);
    assert.doesNotMatch(JSON.stringify(s.audit),/private/);
  }
  for (const options of [{count:0},{routers:[source,{...source,id:'alias'}]},
      {users:[{...subscriber,routerId:'foreign'}]},{operator:{...actor,isActive:false}}]) {
    const s=setup(options);
    assert.ok([403,404,409].includes((await call(single,{userId:'u',...blocked})).status));
    assert.deepEqual([s.sql,s.devices,s.sent,s.stops],[[],[],[],[]]);
  }
});

test('unassigned single status limits cleanup to null NAS and cannot fall back to another router',async ()=>{
  const s=setup({operator:{...actor,collectorRouterIds:[]},users:[{...subscriber,routerId:null,router:null}]});
  const result=await call(single,{userId:'u',status:'active'});
  assert.equal(result.status,200);
  assert.equal((await result.json()).coa.success,false);
  assert.deepEqual(s.deletes.map(w=>w.nas_identifier),[null,null,null]);
  const group=s.sql.find(([query])=>query.includes('DELETE FROM radusergroup'));
  assert.match(group[0],/nas_identifier <=>/);
  assert.equal(group.at(-1),null);
  assert.deepEqual([s.devices,s.sent,s.stops],[[],[],[]]);
});
