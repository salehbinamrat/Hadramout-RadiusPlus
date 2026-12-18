// Disposable Debian CI database only. Exercise the real authenticated HTTP list.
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
const admin='ci-voucher-list-admin';
const profileIds=['ci-voucher-quota','ci-voucher-unlimited'];
const ids=Array.from({length:5},(_,i)=>'ci-voucher-list-'+i);
const batch='CI-VOUCHER-LIST';
try {
  await prisma.adminUser.create({data:{id:admin,username:admin,name:admin,password:'fixture-no-login',role:'SUPER_ADMIN',isActive:true}});
  for(const [i,id] of profileIds.entries()){
    await prisma.hotspotProfile.create({data:{id,name:id,costPrice:100,sellingPrice:200,speed:'',validityUnit:'DAYS',validityValue:3,usageQuota:i===0?209715200n:null}});
  }
  await prisma.hotspotVoucher.createMany({data:ids.map((id,i)=>({id,code:id,profileId:profileIds[i===4?1:0],batchCode:batch,status:'WAITING',voucherType:'same',codeType:'numeric'}))});
  const jwt=await encode({secret:process.env.NEXTAUTH_SECRET,maxAge:300,token:{id:admin,username:admin,name:admin,sub:admin,role:'SUPER_ADMIN'}});
  const headers={cookie:'next-auth.session-token='+jwt};
  async function get(path){
    const res=await fetch(origin+path,{headers,redirect:'error',signal:AbortSignal.timeout(30000)});
    assert.equal(res.status,200,'expected HTTP 200 at '+path);
    return res.json();
  }
  const design={version:1,name:'CI image design',size:{width:90,height:35},mode:'different',fit:'contain',items:[],background:null};
  const sharp=require('sharp');
  const png=await sharp({create:{width:180,height:70,channels:3,background:'#176e61'}}).png().toBuffer();
  const rasterDesign={...design,background:{type:'image/png',base64:png.toString('base64')}};
  const validate=async (body,authHeaders=headers)=>fetch(origin+'/api/voucher-designs/validate',{method:'POST',headers:{...authHeaders,'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(20000)});
  const before=await prisma.voucherTemplate.count();
  const noAuth=await validate(rasterDesign,{});assert.equal(noAuth.status,401);
  const checked=await validate(rasterDesign);assert.equal(checked.status,200);assert.deepEqual(await checked.json(),{success:true,version:1,elementCount:0,image:{width:180,height:70,type:'image/png'}});
  const bad=await validate({...rasterDesign,background:{type:'image/png',base64:png.subarray(0,8).toString('base64')}});assert.equal(bad.status,400);assert.equal((await bad.json()).success,false);
  assert.equal(await prisma.voucherTemplate.count(),before);
  console.log('PASS: authenticated server design validation, valid raster, damaged raster refusal and no template writes.');
  const all=await get('/api/hotspot/voucher?batchCode='+batch);
  assert.equal(all.total,5);
  assert.equal(all.stats.waiting,5);
  assert.equal(all.stats.total,5);
  assert.equal(all.vouchers.length,5);
  assert.deepEqual(all.vouchers.map(v=>v.id).sort(),ids);
  assert.equal(all.vouchers.filter(v=>v.profile.usageQuota===209715200).length,4);
  assert.equal(all.vouchers.filter(v=>v.profile.usageQuota===null).length,1);
  assert.ok(all.vouchers.every(v=>v.router===null&&v.agent===null&&!Object.hasOwn(v,'profile.usageQuota')));
  const first=await get('/api/hotspot/voucher?batchCode='+batch+'&page=1&limit=2');
  const second=await get('/api/hotspot/voucher?batchCode='+batch+'&page=2&limit=2');
  assert.equal(first.total,5);assert.equal(first.totalPages,3);assert.equal(first.vouchers.length,2);assert.equal(second.vouchers.length,2);
  assert.equal(new Set([...first.vouchers,...second.vouchers].map(v=>v.id)).size,4,'no duplicates between equal-timestamp pages');
  const filtered=await get('/api/hotspot/voucher?batchCode='+batch+'&profileId='+profileIds[0]+'&status=WAITING');
  assert.equal(filtered.total,4);assert.equal(filtered.vouchers.length,4);
  const noMatch=await get('/api/hotspot/voucher?batchCode='+batch+'&status=ACTIVE');
  assert.equal(noMatch.total,0);assert.equal(noMatch.stats.waiting,5);
  const unfiltered=await get('/api/hotspot/voucher?limit=100');
  const dashboard=await get('/api/dashboard/stats');
  const expected=await prisma.hotspotVoucher.count({where:{status:'WAITING',firstLoginAt:null}});
  assert.equal(dashboard.stats.unusedVouchers,expected);
  assert.ok(unfiltered.stats.waiting>=expected);
  // Test RadCheck with synthetic read-only fixture data, not subscriber records.
  const check=await prisma.radcheck.create({data:{username:'ci-radcheck-list-only',attribute:'Session-Timeout',op:':=',value:'60'}});
  try{
    const result=await get('/api/freeradius/radcheck?search=ci-radcheck-list-only&page=1&limit=10');
    assert.equal(result.success,true);assert.equal(result.total,1);assert.equal(result.data[0].id,check.id);
    assert.equal(result.data[0].attribute,'Session-Timeout');assert.equal(result.data[0].op,':=');
    const empty=await get('/api/freeradius/radcheck?search=ci-radcheck-no-match');
    assert.equal(empty.success,true);assert.equal(empty.total,0);assert.deepEqual(empty.data,[]);
    const invalid=await fetch(origin+'/api/freeradius/radcheck?page=-1',{headers,signal:AbortSignal.timeout(10000)});
    assert.equal(invalid.status,400);assert.equal((await invalid.json()).success,false);
    console.log('PASS: real RadCheck records, confirmed empty result, and invalid pagination refusal.');
  }finally{await prisma.radcheck.delete({where:{id:check.id}});}
  console.log('PASS: real authenticated voucher HTTP response contains five fixture cards, quota/null values, optional relations, pagination, filter states and dashboard count.');
}finally{
  await prisma.hotspotVoucher.deleteMany({where:{id:{in:ids}}});
  await prisma.hotspotProfile.deleteMany({where:{id:{in:profileIds}}});
  await prisma.adminUser.deleteMany({where:{id:admin}});
  await prisma.$disconnect();
}
