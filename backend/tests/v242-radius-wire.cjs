// Run only against the two isolated local containers in VERIFICATION-REPORT.md.
// Synthetic accounts, test-only client secret inside hrfr, no external destination.
const {PrismaClient}=require('@prisma/client');
const {randomUUID}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const assert=require('node:assert/strict');
const db=new PrismaClient();
const router='127.0.0.1';
function packet(type,attrs,expected){
 const input=Object.entries(attrs).map(([k,v])=>k+' = '+((k==='Message-Authenticator')?v:JSON.stringify(v))).join('\n')+'\n';
 const r=execFileSync('docker',['--host=unix:///var/run/docker.sock','exec','-i','hrfr','radclient','-r','1','-t','7','-S','/lab/client.key','-x','127.0.0.1:'+(type==='auth'?1812:1813),type],{input,encoding:'utf8',timeout:12000,stdio:'pipe'});
 assert.ok(r.includes('Received '+expected),'unexpected '+type+' result');
 return r;
}
async function run(){
 const url=new URL(process.env.DATABASE_URL);
 assert.ok(process.env.V24_DISPOSABLE_DB==='yes' && url.hostname===router && url.port==='3394' && url.pathname==='/v24_test');
 const id='wire'+randomUUID().slice(0,8);
 const nas=await db.router.findFirstOrThrow({where:{nasname:router,isActive:true,authMode:'radius'}});
 await db.hotspotProfile.create({data:{id,name:id,validityValue:1,validityUnit:'DAYS',speed:'2M/2M',costPrice:400,sellingPrice:500,resellerFee:100}});
 for(const mode of ['same','different','username_only','pppoe']){
  const code=id+mode, password=mode==='same'?code:randomUUID();
  if(mode==='pppoe'){
    await db.pppoeUser.create({data:{id:code,name:code,username:code,password,phone:id,routerId:nas.id,syncedToRadius:true}});
    await db.radcheck.create({data:{username:code,attribute:'Cleartext-Password',op:':=',value:password,nas_identifier:nas.id}});
  } else {
    await db.hotspotVoucher.create({data:{id:code,code,profileId:id,routerId:nas.id,voucherType:mode,password:mode==='different'?password:null,
     snapshotSellingPrice:500,snapshotCostPrice:400,snapshotResellerFee:100}});
  }
  const basic={'User-Name':code,'NAS-IP-Address':router,'NAS-Port':7,'Message-Authenticator':'0x00'};
  // radclient expands the zero placeholder before signing.
  const reply=packet('auth',{...basic,...(mode==='username_only'?{}:{'User-Password':password})},'Access-Accept');
  if(mode!=='pppoe'){
    assert.ok(reply.includes('Mikrotik-Rate-Limit')&&reply.includes('Session-Timeout'));
    const v=await db.hotspotVoucher.findUniqueOrThrow({where:{code}});
    assert.ok(v.firstLoginAt);
    assert.equal(await db.transaction.count({where:{reference:'VOUCHER-'+code}}),1);
  }
  const acct=(status,t,bytes)=>packet('acct',{...basic,'Acct-Session-Id':code,'Acct-Status-Type':status,
   'Acct-Session-Time':t,'Acct-Input-Octets':bytes,'Acct-Output-Octets':bytes*2,'Acct-Input-Gigawords':t===0?0:1},'Accounting-Response');
  acct('Start',0,0);acct('Interim-Update',30,150);acct('Stop',60,250);acct('Stop',60,250);acct('Interim-Update',30,150);
  const rows=await db.radacct.findMany({where:{username:code}});
  assert.equal(rows.length,1);const row=rows[0];
  assert.ok(row.acctstoptime);assert.equal(row.acctsessiontime,60);
  assert.equal(row.acctinputoctets,4294967546n);assert.equal(row.acctoutputoctets,500n);
  console.log(mode,'UDP PAP/Access-Accept; SQL Start, Interim, Stop, duplicate Stop, late Interim, 64-bit OK');
 }
}
run().catch(e=>{console.error('fixture failure',e.name,e.status||'',e.stack?.split('\n').filter(l=>l.includes('v242-radius-wire.cjs:')).slice(0,2),e.stdout?.match(/Received [\w-]+/)?.[0]);process.exitCode=1;}).finally(()=>db.$disconnect());
