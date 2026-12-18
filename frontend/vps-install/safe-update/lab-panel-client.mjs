// Fixture client: real signed session and real HTTP API, no browser click simulation.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseEnv} from 'node:util';
import {createRequire} from 'node:module';
import {hostname} from 'node:os';
assert.equal(hostname(),'hadramout-reboot-lab');
assert.notEqual(process.getuid(),0);
const app='/var/www/salfanet-radius';
const env=parseEnv(readFileSync(app+'/.env','utf8'));
assert.equal(env.DATABASE_URL,'mysql://fixture:fixture@127.0.0.1:3306/hadramout_vm');
process.env.DATABASE_URL=env.DATABASE_URL;
const require=createRequire(app+'/backend/package.json');
const {PrismaClient}=require('@prisma/client');
const {encode}=require('next-auth/jwt');
const prisma=new PrismaClient();
const id='ci-panel-superadmin';
const [mode,target,digest]=process.argv.slice(2);
assert.match(target,/^[a-f0-9]{40}$/);
assert.match(digest,/^[a-f0-9]{64}$/);
const base=mode==='submit'?'http://127.0.0.1:18082':'http://127.0.0.1';
const endpoint=base+'/api/admin/system/changelog';
try{
 if(mode==='submit')await prisma.adminUser.create({data:{id,username:id,name:id,password:'fixture-no-login',role:'SUPER_ADMIN',isActive:true}});
 const jwt=await encode({secret:env.NEXTAUTH_SECRET,maxAge:300,token:{id,sub:id,username:id,name:id,role:'SUPER_ADMIN'}});
 async function call(method,query='',body,{authenticated=true,site='same-origin'}={}){
  const r=await fetch(endpoint+query,{method,redirect:'error',signal:AbortSignal.timeout(60000),headers:{...(authenticated?{cookie:'next-auth.session-token='+jwt}:{}),...(body?{'content-type':'application/json','sec-fetch-site':site}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const data=await r.json();return {code:r.status,data};
 }
 if(mode==='submit'){
  const offer=await call('GET');
  assert.equal(offer.code,200);
  assert.equal(offer.data.ready,true,'supervisor not ready');
  assert.equal(offer.data.hasUpdate,true,'approved fixture not available: '+offer.data.reason);
  assert.equal(offer.data.approval.commit,target);
  assert.equal(offer.data.approval.archiveSha256,digest);
  const request={action:'update',confirmed:true,operationId:crypto.randomUUID().replaceAll('-',''),targetCommit:target,archiveSha256:digest};
  const before=await call('GET','?action=status');
  assert.equal(before.code,200);
  assert.notEqual(before.data.status.phase,'running');
  // Use the same real signed session after modifying the fixture account.
  // Rejected requests must not start the actual worker, even with valid approval.
  async function expectDenied(reason,options={}){
   const get=await call('GET','',undefined,options);
   const post=await call('POST','',request,options);
   assert.ok([401,403].includes(get.code),reason+' GET unexpectedly accepted: '+get.code);
   assert.ok([401,403].includes(post.code),reason+' POST unexpectedly accepted: '+post.code);
  }
  await expectDenied('anonymous request',{authenticated:false});
  try{
   await prisma.adminUser.update({where:{id},data:{role:'VIEWER'}});
   await expectDenied('stale signed session after demotion');
   await prisma.adminUser.update({where:{id},data:{role:'SUPER_ADMIN',isActive:false}});
   await expectDenied('stale signed session after suspension');
  }finally{
   await prisma.adminUser.update({where:{id},data:{role:'SUPER_ADMIN',isActive:true}});
  }
  const crossSite=await call('POST','',request,{site:'cross-site'});
  assert.equal(crossSite.code,403,'cross-site update must be refused');
  const malformed=await call('POST','',{...request,targetCommit:target.slice(0,7)});
  assert.equal(malformed.code,400,'abbreviated commit must be refused');
  const after=await call('GET','?action=status');
  assert.equal(after.code,200);
  assert.deepEqual(after.data.status,before.data.status,'denied requests changed worker status');
  console.log('PASS: real admin API refused anonymous, demoted, suspended, cross-site and short-SHA requests; worker status unchanged.');
  const wrong=await call('POST','',{action:'update',targetCommit:target,archiveSha256:'0'.repeat(64)});
  assert.equal(wrong.code,409,'stale confirmation must be refused');
  const accepted=await call('POST','',{action:'update',targetCommit:target,archiveSha256:digest});
  assert.equal(accepted.code,202,'actual API did not accept: '+(accepted.data.error||''));
  assert.equal(accepted.data.success,true);
  assert.equal(accepted.data.status.targetCommit,target);
  // A browser/proxy may deliver the same POST again after a lost response.
  const duplicate=await call('POST','',{action:'update',targetCommit:target,archiveSha256:digest});
  assert.equal(duplicate.code,409,'duplicate running update must be rejected by the real API');
  const current=await call('GET','?action=status');
  assert.equal(current.data.status.phase,'running');
  assert.equal(current.data.status.targetCommit,target);
  console.log('PASS: real admin API rejects duplicate POST while original worker remains active.');
  console.log('PASS: real authenticated GET offer, wrong digest rejected and valid POST returned HTTP 202.');
 }else{
  assert.equal(mode,'verify');
  const status=await call('GET','?action=status');
  assert.equal(status.code,200);
  assert.equal(status.data.status.phase,'done');
  assert.equal(status.data.status.newCommit,target);
  await prisma.adminUser.delete({where:{id}});
  console.log('PASS: real normal backend reports completed subsequent update after restart.');
 }
}finally{await prisma.$disconnect();}
