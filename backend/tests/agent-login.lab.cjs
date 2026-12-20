// Isolated MariaDB, real credentials, session revocation and OTP persistence.
// Only admin identity, rate limiter and outgoing notifications are fixtures.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {randomBytes} = require('node:crypto');
const ts = require('typescript');
const {PrismaClient} = require('@prisma/client');

test('Distributor password policy and OTP on MariaDB', async t => {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(process.env.V24_DISPOSABLE_DB, 'yes');
  assert.equal(url.host, '127.0.0.1:3306');
  assert.equal(url.pathname, '/phase2_login');
  assert.equal(url.search, '');
  process.env.NEXTAUTH_SECRET = randomBytes(48).toString('hex');
  const db = globalThis.prisma = new PrismaClient();
  t.after(() => db.$disconnect());
  let sent, canManage = true, failDelivery = false;
  const mocks = {
    'next/server':{NextResponse: Response},
    '@/server/db/client':{prisma:db},
    '@/server/middleware/api-auth':{requirePermission:async()=>canManage ? {authorized:true} : {authorized:false,response:new Response(null,{status:403})}},
    '@/server/auth/resolve-operator-scope':{resolveSessionOperatorScope:async()=>({isGlobal:true,userId:'lab',username:'lab'})},
    '@/server/auth/tenant-scope':{canAccessRouter:()=>true},
    '@/server/middleware/rate-limit':{rateLimit:async()=>false,RateLimitPresets:{}},
    '@/server/services/notifications/whatsapp.service':{WhatsAppService:{sendMessage:async()=>{}}},
    '@/server/services/notifications/whatsapp-templates.service':{sendOtpMessage:async({otpCode})=>{
      if(failDelivery) throw Error('delivery failure');
      sent = otpCode;
    }},
  };
  function load(path) {
    const output = {};
    const js = ts.transpileModule(readFileSync('src/'+path+'.ts','utf8'),{
      compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true},
    }).outputText;
    new Function('exports','require',js)(output,k=>mocks[k] ?? require(k));
    return output;
  }
  mocks['@/server/auth/mobile-otp'] = mocks['./mobile-otp'] = load('server/auth/mobile-otp');
  for (const name of ['agent-distribution','agent-jwt','portal-cookie']) {
    mocks['./'+name] = require('@/server/auth/'+name);
  }
  mocks['@/server/auth/agent-login'] = load('server/auth/agent-login');
  const {verifyAgentToken} = mocks['./agent-jwt'];
  const admin = load('app/api/hotspot/agents/route');
  const login = load('app/api/agent/login/route').POST;
  const verify = load('app/api/agent/verify-otp/route').POST;
  const call = async (fn,body,expected) => {
    const res = await fn(new Request('https://example.test/',{method:'POST',body:JSON.stringify(body)}));
    assert.equal(res.status,expected);
    if (expected===200 && (fn===verify || fn===login) && !(await res.clone().json()).requireOTP) {
      assert.match(res.headers.get('set-cookie'),/HttpOnly/);
    }
    return res.json();
  };
  const local='7'+'1'.repeat(8), phone='+967'+local;
  const password=randomBytes(18).toString('hex'), replacement=randomBytes(16).toString('hex');
  const account = {name:'lab',phone:local};
  await call(admin.POST,account,422);
  await call(admin.POST,{...account,password:'ع'.repeat(37)},422);
  const created=await call(admin.POST,{...account,password,requireOtp:false},201);
  const {id}=created.agent;
  assert.equal(created.agent.phone,phone.slice(1));
  assert.equal(created.agent.credential,undefined);
  const saved=await db.agentLoginCredential.findUniqueOrThrow({where:{agentId:id}});
  assert.notEqual(saved.passwordHash,password);
  assert.equal(saved.requireOtp,false);
  await call(admin.POST,{...account,phone,password},409);
  await call(login,{phone},422);
  await call(login,{phone,password:replacement},401);
  const direct=await call(login,{phone,password},200);
  assert.equal(direct.requireOTP,false);
  assert.equal(direct.agent.id,id);
  assert.equal((await verifyAgentToken(direct.token)).agentId,id);
  assert.equal(sent,undefined);
  canManage=false;
  assert.equal((await admin.PUT({json:async()=>({id,password:replacement})})).status,403);
  canManage=true;
  await call(admin.PUT,{id,requireOtp:true},200);
  assert.equal(await verifyAgentToken(direct.token),null);
  await db.whatsapp_reminder_settings.create({data:{id:'lab',reminderDays:'[]',otpEnabled:false}});
  await call(login,{phone,password,requireOtp:false},403);
  await db.whatsapp_reminder_settings.update({where:{id:'lab'},data:{otpEnabled:true}});
  await call(login,{phone,password:replacement},401);
  assert.equal(sent,undefined);
  failDelivery=true;
  await call(login,{phone,password},503);
  failDelivery=false;
  const attempt=await call(login,{phone,password,requireOtp:false},200);
  assert.ok(attempt.requireOTP && !attempt.token && sent);
  const proof={phone,otpCode:sent,challengeId:attempt.challengeId};
  await call(verify,{phone,otpCode:sent},422);
  await call(verify,{...proof,challengeId:'a'.repeat(64)},401);
  const session=await call(verify,proof,200);
  await call(verify,proof,401);
  const next=await call(login,{phone,password},200);
  await call(admin.PUT,{id,password:replacement},200);
  await call(verify,{phone,otpCode:sent,challengeId:next.challengeId},401);
  assert.equal(await verifyAgentToken(session.token),null);
  await call(login,{phone,password},401);
  await call(admin.PUT,{id,requireOtp:false},200);
  const updated=await call(login,{phone,password:replacement},200);
  await call(admin.PUT,{id,isActive:false},200);
  assert.equal(await verifyAgentToken(updated.token),null);
  await call(login,{phone,password:replacement},401);
  const audit=JSON.stringify(await db.activityLog.findMany());
  for (const secret of [saved.passwordHash,password,replacement]) assert.equal(audit.includes(secret),false);
});
