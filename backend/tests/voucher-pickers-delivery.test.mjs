// Execute actual GET/POST handlers against a recording DB and an in-memory notification sink.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { intersectRouterScope } from '../src/server/auth/tenant-scope.ts';
import { parseVoucherWhatsAppInput } from '../src/lib/voucher-whatsapp-input.ts';
const ts = createRequire(import.meta.url)('typescript');

function handler(path, db, scope, allowed, send) {
  const access = async (_, key) => allowed.includes(key) ? { authorized:true, userId:'staff' }
    : { authorized:false, response:new Response(null,{status:403}) };
  const deps = {
    'next/server':{ NextResponse:Response },
    '@/server/db/client':{prisma:db},
    '@/server/auth/tenant-scope':{intersectRouterScope},
    '@/server/auth/resolve-operator-scope':{resolveSessionOperatorScope:async()=>scope},
    '@/server/middleware/api-auth':{
      requirePermission:key=>access(null,key),checkPermission:access,
      requireAnyPermission:keys=>access(null,keys.find(k=>allowed.includes(k))),
    },
    '@/server/auth/agent-distribution':{allowedProfiles:JSON.parse},
    '@/lib/voucher-whatsapp-input':{parseVoucherWhatsAppInput},
    '@/server/services/notifications/whatsapp.service':{WhatsAppService:{sendMessage:send}},
  };
  const source=readFileSync(new URL('../src/app/api/'+path+'/route.ts',import.meta.url),'utf8');
  const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}});
  const exports={};
  vm.runInNewContext(compiled.outputText,{exports,require:id=>deps[id]??{},URL,Response,console});
  return exports;
}
const assigned={isGlobal:false,isDenied:false,allowedRouterIds:['A']};
for(const [path,table,permission,fields] of [
  ['network/routers','router','vouchers.view',['id','name','isActive','authMode','shortname']],
  ['hotspot/agents','agent','hotspot.view',['id','name','phone','routerId','allowedProfileIds','router','isActive']],
  ['hotspot/profiles','hotspotProfile','hotspot.view',['id','name','sellingPrice','isActive','agentAccess','voucherTemplate']],
  ['voucher-templates','voucherTemplate','vouchers.view',['id','name','isActive','isDefault']],
]) {
  test(path+' picker loads only menu metadata after authorization',async()=>{
    const queries=[];
    const db={[table]:{findMany:async options=>{queries.push(JSON.parse(JSON.stringify(options)));return []}}};
    const get=(scope,perms,optional='')=>handler(path,db,scope,perms).GET(new Request('https://test.example/api/'+path+'?view=picker'+optional));
    assert.equal((await get(assigned,[])).status,403);
    assert.equal((await get({isDenied:true},[permission])).status,403);
    if(table==='agent')assert.equal((await get(assigned,[permission],'&routerId=B')).status,403);
    assert.equal(queries.length,0);
    const response=await get(assigned,[permission]);
    assert.equal(response.status,200);
    assert.equal(response.headers.get('cache-control'),'private, no-store');
    assert.equal(queries.length,1);
    const [{select,where}]=queries;
    assert.deepEqual(Object.keys(select).sort(),fields.sort());
    if(table==='router')assert.deepEqual(where,{id:{in:['A']}});
    if(table==='agent')assert.deepEqual(where,{routerId:{in:['A']}});
    if(table==='voucherTemplate')assert.deepEqual(where,{isActive:true});
  });
}

test('voucher delivery uses a complete, current selection, server prices and network scope',async()=>{
  const sent=[], reads=[];
  const scope={...assigned};
  const permissions=['vouchers.view','whatsapp.send'];
  const record={code:'card-1',profile:{name:'شبكة',validityValue:5,validityUnit:'HOURS'},snapshotSellingPrice:850};
  const db={hotspotVoucher:{findMany:async query=>{reads.push(query);return [record]}},company:{findFirst:async()=>({name:'مختبر'})}};
  const send=(codes,perms=permissions)=>handler('hotspot/voucher/send-whatsapp',db,scope,perms,msg=>sent.push(msg)).POST({
    json:async()=>({phone:'+9677'+'0'.repeat(8), vouchers:codes.map(code=>({code,price:11,profileName:'from-client',validity:'from-client'}))}),
  });
  assert.equal((await send(['card-1'],['whatsapp.send'])).status,403);
  assert.equal((await send(['card-1'],['vouchers.view'])).status,403);
  assert.equal((await send(['card-1','card-1'])).status,400);
  assert.equal(reads.length,0);
  assert.equal((await send(['card-1','unknown'])).status,403);
  record.expiresAt=new Date(0);
  assert.equal((await send(['card-1'])).status,403);
  assert.equal(sent.length,0);
  record.expiresAt=null;
  assert.equal((await send(['card-1'])).status,200);
  assert.deepEqual(JSON.parse(JSON.stringify(reads.at(-1).where)),{
    routerId:{in:['A']},code:{in:['card-1']},pausedAt:null,cancelledAt:null,status:{not:'EXPIRED'},
  });
  assert.equal(sent.length,1);
  assert.equal(sent[0].sensitive,true);
  assert.match(sent[0].message,/850/);
  assert.doesNotMatch(sent[0].message,/from-client/);
});
