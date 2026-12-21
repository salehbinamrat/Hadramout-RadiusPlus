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
      assert.equal(res.headers.get('set-cookie'),null);
      assert.ok((await res.clone().json()).token);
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
  const dashboard = load('app/api/agent/dashboard/route').GET;
  const logout = load('app/api/agent/logout/route').POST;
  const push = load('app/api/agent/push-token/route');
  const subscribe = load('app/api/push/agent-subscribe/route').POST;
  const unsubscribe = load('app/api/push/agent-unsubscribe/route').POST;
  const portal = { 'sec-fetch-site':'same-origin', 'x-hadramout-agent':'portal', origin:'https://example.test' };
  const req = (path,headers,body,method='POST') => new Request('https://example.test/api/'+path,{
    method,headers,body:JSON.stringify(body),
  });
  const asWeb = async (fn,body) => {
    const res = await fn(req(fn===login?'agent/login':'agent/verify-otp',portal,body));
    assert.equal(res.status,200);
    const info = await res.json();
    assert.equal('token' in info,false);
    const header = res.headers.get('set-cookie');
    if (info.requireOTP) {
      assert.equal(header,null);
      return info;
    }
    assert.ok(info.success && info.agent.id);
    for(const flag of ['HttpOnly','Secure','SameSite=Lax']) assert.ok(header.includes(flag));
    return {...portal,cookie:header.split(';')[0]};
  };
  const identity = headers => dashboard(req('agent/dashboard?view=identity',headers,undefined,'GET'));
  const logoutWeb = headers => logout(req('agent/logout',headers));
  assert.equal((await login(req('agent/login',{...portal,'sec-fetch-site':'same-site'},{phone,password}))).status,403);
  const browser = await asWeb(login,{phone,password});
  const me = await identity(browser);
  assert.equal(me.status,200);
  assert.match(me.headers.get('cache-control'),/no-store/);
  const {agent,binding} = await me.json();
  assert.equal(agent.id,id);
  assert.match(binding,/^[a-f0-9-]{36}$/);
  const bound = {...browser,'x-hadramout-agent':binding};
  const bearer = {authorization:'Bearer '+direct.token};
  assert.equal(await verifyAgentToken(browser.cookie.split('=')[1]),null);
  assert.equal(await verifyAgentToken(direct.token,true),null);
  assert.equal((await identity({cookie:browser.cookie})).status,401);
  assert.equal((await identity({...browser,...bearer})).status,401);
  assert.equal((await logoutWeb(browser)).status,401);
  assert.equal((await logoutWeb({...bound,'sec-fetch-site':'cross-site'})).status,401);
  const otherTab = await asWeb(login,{phone,password});
  assert.equal((await logoutWeb({...bound,cookie:otherTab.cookie})).status,401);
  const device = { token:'local-fixture', platform:'android' };
  const endpoint = 'https://fcm.googleapis.com/fcm/send/fixture';
  const subscription = {endpoint,keys:{auth:'a'.repeat(22),p256dh:'b'.repeat(87)}};
  const register = headers => push.POST(req('agent/push-token',headers,device));
  const addWeb = headers => subscribe(req('push/agent-subscribe',headers,{subscription}));
  assert.equal((await register(bearer)).status,200);
  for (const invalid of ['http://fcm.googleapis.com/demo', 'https://example.invalid/fixture',
    'https://fcm.googleapis.com.example.invalid/fixture', 'https://web.push.apple.com:8443/test']) {
    assert.equal((await subscribe(req('push/agent-subscribe',bound,{subscription:{...subscription,endpoint:invalid}}))).status,400);
  }
  assert.equal((await addWeb(bound)).status,200);
  assert.equal((await push.DELETE(req('agent/push-token',bearer,{},'DELETE'))).status,400);
  assert.equal((await unsubscribe(req('push/agent-unsubscribe',bound,{}))).status,400);
  const counts = agentId => Promise.all([db.agentPushToken.count({where:{agentId}}),db.agentPushSubscription.count({where:{agentId}})]);
  assert.deepEqual(await counts(id),[1,1]);
  const result = await logoutWeb(bound);
  assert.equal(result.status,200);
  assert.ok(result.headers.get('set-cookie').includes('Max-Age=0'));
  assert.deepEqual(await counts(id),[0,0]);
  assert.equal((await logoutWeb(bound)).status,401);
  assert.equal((await register(bearer)).status,401);
  assert.equal((await identity(otherTab)).status,401);
  assert.equal(await verifyAgentToken(direct.token),null);
  const fresh=await call(login,{phone,password},200);
  const native={authorization:'Bearer '+fresh.token};
  assert.equal((await register(native)).status,200);
  const {AgentSessionChanged,withAgentDevice} = require('@/server/auth/agent-devices');
  await assert.rejects(withAgentDevice(id,0,()=>assert.fail('stale write')),AgentSessionChanged);
  assert.equal(await mocks['./agent-jwt'].revokeAgentSession(id,0),false);
  assert.deepEqual(await counts(id),[1,0]);
  assert.equal((await push.DELETE(req('agent/push-token',native,device,'DELETE'))).status,200);
  assert.deepEqual(await counts(id),[0,0]);
  assert.equal((await register(native)).status,200);
  canManage=false;
  assert.equal((await admin.PUT({json:async()=>({id,password:replacement})})).status,403);
  canManage=true;
  await call(admin.PUT,{id,requireOtp:true},200);
  assert.equal(await verifyAgentToken(direct.token),null);
  assert.equal(await verifyAgentToken(fresh.token),null);
  assert.deepEqual(await counts(id),[0,0]);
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
  const second='722222222';
  const root=(await call(admin.POST,{...account,phone:second,password,requireOtp:true},201)).agent.id;
  const challenge=await asWeb(login,{phone:'+967'+second,password});
  assert.ok(challenge.requireOTP);
  const webOtp=await asWeb(verify,{phone:challenge.phone,challengeId:challenge.challengeId,otpCode:sent});
  assert.equal((await (await identity(webOtp)).json()).agent.id,root);
  const routerId='lab-router';
  await db.router.create({data:{id:routerId,name:routerId,shortname:routerId,nasname:routerId,ipAddress:routerId,secret:randomBytes(16).toString('hex')}});
  await db.agent.update({where:{id:root},data:{routerId}});
  const child = async (name,parentAgentId) => (await db.agent.create({data:{id:name,name,phone:name,parentAgentId,routerId}})).id;
  const sub = await child('distributor',root);
  const pos = await child('pos',sub);
  const separate = await child('independent',null);
  for(const agentId of [root,sub,pos,separate]) {
    await db.agentPushToken.create({data:{agentId,token:'fixture-'+agentId}});
    await db.agentPushSubscription.create({data:{agentId,endpoint:endpoint+agentId,...subscription.keys}});
  }
  await call(admin.PUT,{id:root,isActive:false},200);
  for(const agentId of [root,sub,pos]) assert.deepEqual(await counts(agentId),[0,0]);
  assert.deepEqual(await counts(separate),[1,1]);
  await call(admin.PUT,{id:root,isActive:true},200);
  assert.equal((await identity(webOtp)).status,401);
  for(const agentId of [sub,pos]) await assert.rejects(withAgentDevice(agentId,0,()=>assert.fail('inactive branch')),AgentSessionChanged);
  const audit=JSON.stringify(await db.activityLog.findMany());
  for (const secret of [saved.passwordHash,password,replacement]) assert.equal(audit.includes(secret),false);
});
