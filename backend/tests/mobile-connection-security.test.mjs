import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url), ts=require('typescript');
function load(file,deps={}) {
 const module={exports:{}};
 const source=fs.readFileSync(new URL('../src/'+file,import.meta.url),'utf8');
 const out=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true},reportDiagnostics:true});
 assert.equal(out.diagnostics.filter(x=>x.category===ts.DiagnosticCategory.Error).length,0);
 vm.runInNewContext(out.outputText,{module,exports:module.exports,require:id=>{if(id in deps)return deps[id];throw Error('Unexpected dependency '+id)},URL,Headers,Date,process:{env:{NEXTAUTH_SECRET:'fixture-secret-not-production'}},console});
 return module.exports;
}
const protocol=load('lib/mobile-connection.ts');
const auth=load('lib/mobile-auth.ts',{'node:crypto':crypto,'./yemen-phone.ts':load('lib/yemen-phone.ts',{})});
const reply={json:(body,opts={})=>({body,status:opts.status??200,headers:new Headers(opts.headers)})};
const common={'next/server':{NextResponse:reply},'@/server/middleware/rate-limit':{rateLimit:async()=>false,RateLimitPresets:{auth:{},strict:{}}}};
test('pairing accepts only origin, trusted transport policy and no credentials in QR payload',()=>{
 assert.equal(protocol.normalizeMobileOrigin(' radius.example.org:8443 '),'https://radius.example.org:8443');
 for(const v of ['http://example.org','https://user:pw@example.org','https://example.org/api','https://example.org?','https://example.org#','https://example.org\\abc','https://host.invalid','https://salfa.my.id'])assert.equal(protocol.mobilePairingPayload(v),null,v);
 assert.deepEqual(JSON.parse(protocol.mobilePairingPayload('https://radius.example.org')),{product:'hadramout-radius',apiVersion:1,origin:'https://radius.example.org'});
});
test('probe rejects unknown role, DB failure and rate limit, distinguishes login configuration',async()=>{
 let queried=0,providers=0,otpEnabled=false,fail=false,limited=false;
 const db={company:{findFirst:async()=>{queried++;if(fail)throw Error('offline');return {name:'fixture'}}},agentLoginCredential:{findFirst:async()=>null},pppoeUser:{findFirst:async()=>null},whatsapp_reminder_settings:{findFirst:async()=>({otpEnabled})},whatsapp_providers:{findFirst:async()=>{providers++;return null}}};
 const route=load('app/api/public/mobile-connection/route.ts',{...common,'@/server/db/client':{prisma:db},'@/server/app-version':{getAppVersion:()=> '1.1.0'},'@/lib/mobile-connection':protocol,'@/server/middleware/rate-limit':{rateLimit:async()=>limited,RateLimitPresets:{auth:{}}}});
 const req=role=>({nextUrl:new URL('https://example.org/?role='+role)});
 assert.equal((await route.GET(req('other'))).status,400);assert.equal(queried,0);
 // Agent login service is available without WhatsApp. Account policy is private until password verification.
 let r=await route.GET(req('agent'));assert.equal(r.body.loginConfigured,true);assert.equal(r.body.loginVerified,false);
 r=await route.GET(req('customer'));assert.equal(r.body.loginConfigured,true);assert.equal(r.body.databaseReady,true);
 assert.equal(providers,0);
 otpEnabled=true;
 assert.equal((await route.GET(req('customer'))).body.loginConfigured,false);
 assert.equal((await route.GET(req('agent'))).body.loginConfigured,true);
 assert.equal(providers,1);
 fail=true;assert.equal((await route.GET(req('customer'))).status,503);
 limited=true;assert.equal((await route.GET(req('customer'))).status,429);
});
test('admin QR is permission checked and generated using local payload only',async()=>{
 let allowed=false,generated=0;
 const route=load('app/api/admin/mobile-connection/route.ts',{'next/server':{NextResponse:reply},'qrcode':{toDataURL:async text=>{generated++;assert.equal(JSON.parse(text).origin,'https://radius.example.org');return 'data:image/png;base64,fixture'}},'@/server/middleware/api-auth':{requirePermission:async p=>{assert.equal(p,'settings.view');return allowed?{authorized:true}:{authorized:false,response:{status:403}}}},'@/lib/mobile-connection':protocol});
 const req=(origin,local=false)=>({json:async()=>({origin,local,password:'must-not-be-in-qr'})});
 assert.equal((await route.POST(req('https://radius.example.org'))).status,403);assert.equal(generated,0);allowed=true;
 assert.equal((await route.POST(req('http://radius.example.org'))).status,400);assert.equal(generated,0);
 assert.equal((await route.POST(req('https://10.0.3.39',true))).status,409);assert.equal(generated,0);
 const r=await route.POST(req('https://radius.example.org'));assert.equal(r.status,200);assert.equal(generated,1);assert.ok(!r.body.payload.includes('password'));
});
const schema={max(){return this},min(){return this},optional(){return this},refine(){return this}};
const parse={'z':{string:()=>schema,object:()=>schema},parseBody:async req=>({data:req.body})};
test('customer password flow never grants session for identifier alone or wrong password',async()=>{
 let enabled=false,sessions=0;
 const db={whatsapp_reminder_settings:{findFirst:async()=>({otpEnabled:enabled})},pppoeUser:{findUnique:async()=>({id:'cust',phone:'9677' + '0'.repeat(8),status:'active',password:'fixture-pass'}),findMany:async()=>[]},customerSession:{create:async()=>{sessions++}}};
 const route=load('app/api/customer/auth/login/route.ts',{...common,'@/server/db/client':{prisma:db},'nanoid':{nanoid:()=> 'fixture-token'},'@/lib/parse-body':parse,'@/server/auth/portal-cookie':{buildPortalSetCookieHeader:()=> 'fixture=token; HttpOnly'},'@/lib/mobile-auth':auth});
 const req=password=>({body:{identifier:'customer',password}});
 assert.equal((await route.POST(req(undefined))).status,403);assert.equal((await route.POST(req('wrong'))).status,401);assert.equal(sessions,0);
 const r=await route.POST(req('fixture-pass'));assert.equal(r.status,200);assert.equal(sessions,1);assert.equal(r.body.user.password,undefined);assert.match(r.headers.get('set-cookie'),/HttpOnly/);
 enabled=true;assert.equal((await route.POST(req('fixture-pass'))).status,403);assert.equal(sessions,1);
});
test('legacy bypass endpoint cannot grant a session',async()=>{
 const route=load('app/api/customer/auth/bypass-login/route.ts',common);assert.equal((await route.POST({})).status,403);
});
test('OTP role namespaces, HMAC and phone validation do not permit cross-role reuse',()=>{
 assert.notEqual(auth.otpOwner('agent','same'),auth.otpOwner('customer','same'));
 assert.notEqual(auth.otpDigest('otp:agent:same','9677' + '0'.repeat(8),'123456'),auth.otpDigest('otp:customer:same','9677' + '0'.repeat(8),'123456'));
 assert.equal(auth.registeredInternationalPhone('7' + '0'.repeat(8)),null);assert.equal(auth.registeredInternationalPhone('+967 7' + '0'.repeat(8)),'9677' + '0'.repeat(8));
 for(let i=0;i<20;i++)assert.match(auth.createMobileOtp(),/^\d{6}$/);
});
test('OTP disabled cannot issue an agent session; five failed attempts exhaust challenge',async()=>{
 let enabled=false,updates=0;const phone='9677' + '0'.repeat(8),owner=auth.otpOwner('agent','a'),challenge='a'.repeat(64),digest=auth.otpDigest(owner+':3:'+challenge,phone,'123456');let row={id:'row',otpCode:digest+':5',verified:false};
 const db={whatsapp_reminder_settings:{findFirst:async()=>({otpEnabled:enabled})},agent:{findMany:async()=>[{id:'a',isActive:true,phone,sessionVersion:3}]},customerSession:{findFirst:async({where})=>where.userId===owner&&!row.verified?{...row}:null,updateMany:async({where,data})=>{if(row.verified||where.userId!==owner|| (typeof where.otpCode==='string'&&where.otpCode!==row.otpCode))return {count:0};updates++;row={...row,...data};return {count:1}}}};
 const svc=load('server/auth/mobile-otp.ts',{'@/server/db/client':{prisma:db},'@/lib/timezone':{nowWIB:()=>new Date()},'@/lib/mobile-auth':auth,'@/server/services/notifications/whatsapp-templates.service':{sendOtpMessage:()=>{throw Error('no provider')}},nanoid:{nanoid:()=> 'fixture'}});
 assert.equal((await svc.beginMobileOtp('agent',phone)).status,403);assert.equal(await svc.consumeMobileOtp('agent',phone,'123456',challenge),null);enabled=true;
 assert.equal((await svc.beginMobileOtp('agent',phone)).status,401);
 assert.equal(await svc.consumeMobileOtp('agent',phone,'123456'),null);
 assert.equal(await svc.consumeMobileOtp('agent',phone,'123456','b'.repeat(64)),null);
 assert.equal(updates,1);
 for(let i=0;i<4;i++)assert.equal(await svc.consumeMobileOtp('agent',phone,'000000',challenge),null);assert.equal(updates,5);assert.equal(await svc.consumeMobileOtp('agent',phone,'123456',challenge),null);
 row={id:'row',otpCode:digest+':5',verified:false};const granted=await svc.consumeMobileOtp('agent',phone,'123456',challenge);assert.ok(granted);assert.equal(granted.token,null);assert.equal(await svc.consumeMobileOtp('agent',phone,'123456',challenge),null);
});

test('portal paths match all five roles without carrying credentials, HTTP, or the UI path into API calls',()=>{
 const paths={admin:'/admin/login',agent:'/agent',collector:'/collector/login',technician:'/technician/login',customer:'/customer/login'};
 for(const [role,path] of Object.entries(paths)){
   for(const [base,expected] of [['http://10.0.3.39','https://10.0.3.39'],['http://172.31.0.1:80','https://172.31.0.1'],['https://isp.example.org:8443','https://isp.example.org:8443']]){
     const payload=protocol.mobilePairingPayload(base+path,role);
     assert.deepEqual(JSON.parse(payload),{product:'hadramout-radius',apiVersion:1,origin:expected,role});
     assert.equal(protocol.mobilePairingPayload(base+path+'/'),payload);
   }
   for(const other of Object.keys(paths).filter(key=>key!==role)){
     assert.equal(protocol.mobilePairingPayload('https://example.org'+path,other),null);
   }
 }
 for(const url of ['http://10.0.3.39','http://172.32.0.1/agent','http://10.0.3.39:8000/agent','https://@host/agent',
   'http://isp.org/agent','https://host/../agent','https://host/%2e/agent','https://host/agent?key','https://host/agent#',
   'https://host/agent//','https://host:0/agent','https://host:/agent']){
   assert.equal(protocol.mobilePairingPayload(url,'agent'),null,url);
 }
 for(const role of ['other','constructor',null,42])assert.equal(protocol.mobilePairingPayload('https://example.org',role),null);
});
