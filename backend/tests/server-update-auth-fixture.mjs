// CI-only synthetic accounts; never run against an installed database.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url);
const {PrismaClient}=require('@prisma/client');
const {encode}=require('next-auth/jwt');
const origin=process.argv[2];
assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.equal(origin,'http://127.0.0.1:18080');
assert.equal(process.env.DATABASE_URL,'mysql://fixture:fixture@127.0.0.1:3306/hadramout_runtime');
assert.ok(process.env.NEXTAUTH_SECRET);
const prisma=new PrismaClient();
const ids=['ci-update-admin','ci-update-viewer','ci-update-inactive'];
const endpoint=origin+'/api/admin/system/changelog';
const token=async(id,role)=>encode({secret:process.env.NEXTAUTH_SECRET,maxAge:300,token:{id,username:id,name:id,sub:id,role}});
async function call(jwt,method='GET',body,headers={},action='status'){
 const result=await fetch(endpoint+(method==='GET'?'?action='+action:''),{method,redirect:'error',signal:AbortSignal.timeout(20000),headers:{'sec-fetch-site':'same-origin',cookie:'next-auth.session-token='+jwt,...(body===undefined?{}:{'content-type':'application/json'}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});
 return {status:result.status,body:await result.text()};
}
const expect=async(jwt,status,method,body,headers)=>{
 const response=await call(jwt,method,body,headers);
 assert.equal(response.status,status,'unexpected update API response status');
 return response;
};
try{
 for(const [i,role,isActive] of [[0,'SUPER_ADMIN',true],[1,'VIEWER',true],[2,'SUPER_ADMIN',false]]){
  await prisma.adminUser.create({data:{id:ids[i],username:ids[i],name:ids[i],password:'fixture-no-login',role,isActive}});
 }
 const active=await token(ids[0],'SUPER_ADMIN');
 const viewer=await token(ids[1],'VIEWER');
 const stalePrivileged=await token(ids[1],'SUPER_ADMIN');
 const inactive=await token(ids[2],'SUPER_ADMIN');
 const missing=await token('ci-missing-user','SUPER_ADMIN');
 const request={action:'update',confirmed:true,operationId:'1'.repeat(32),targetCommit:'a'.repeat(40),archiveSha256:'b'.repeat(64)};
 const ok=await expect(active,200);
 assert.equal(JSON.parse(ok.body).success,true);
 for(const jwt of [viewer,stalePrivileged,inactive,missing]){
  await expect(jwt,403);
  await expect(jwt,403,'POST',request);
 }
 await expect(active,403,'POST',request,{'sec-fetch-site':'cross-site'});
 await expect(active,415,'POST',request,{'content-type':'text/plain'});
 await expect(active,400,'POST',{action:'update'});
 const repair={action:'repair-voucher-categories',ids:['cat-income-hotspot','cat-expense-komisi'],confirmed:true};
 for(const jwt of [viewer,stalePrivileged,inactive,missing]){
  assert.equal((await call(jwt,'GET',undefined,{},'diagnostics')).status,403);
  await expect(jwt,403,'POST',repair);
 }
 await expect(active,403,'POST',repair,{'sec-fetch-site':'cross-site'});
 await expect(active,400,'POST',{...repair,confirmed:false});
 const probe=await call(active,'GET',undefined,{},'diagnostics');
 assert.equal(probe.status,200);
 assert.equal(JSON.parse(probe.body).diagnostics.categories.length,2);
 assert.equal(JSON.parse(probe.body).diagnostics.sameOrigin,true);
 const external=await call(active,'GET',undefined,{'sec-fetch-site':'cross-site'},'diagnostics');
 assert.equal(JSON.parse(external.body).diagnostics.sameOrigin,false);
 const offer=JSON.parse((await call(active,'GET',undefined,{},'')).body);
 assert.equal(offer.ready,false);
 assert.equal(offer.checks.measurement,false);
 assert.equal(offer.checks.request,false);
 assert.equal(offer.checks.sameOrigin,true);
 // No supervisor or approved release is installed in this disposable runtime.
 await expect(active,503,'POST',request);
 await prisma.adminUser.update({where:{id:ids[0]},data:{isActive:false}});
 await expect(active,403);
 await expect(active,403,'POST',request);
 await prisma.adminUser.update({where:{id:ids[0]},data:{isActive:true,role:'VIEWER'}});
 await expect(active,403);
 await expect(active,403,'POST',request);
 console.log('PASS: real signed sessions, current active SUPER_ADMIN, stale/deleted/demoted/disabled denial, cross-site/invalid/unapproved request refusal.');
}finally{
 await prisma.adminUser.deleteMany({where:{id:{in:ids}}});
 await prisma.$disconnect();
}
