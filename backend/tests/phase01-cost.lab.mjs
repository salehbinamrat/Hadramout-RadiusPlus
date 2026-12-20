// From repository root, run node backend/tests/phase01-cost.lab.mjs [image|voucher|all]
// All requests are local objects only. No database, files of evidence, or devices.
import assert from 'node:assert/strict';
import {createRequire, registerHooks} from 'node:module';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {performance} from 'node:perf_hooks';
import {createHash} from 'node:crypto';
const backend = fileURLToPath(new URL("..", import.meta.url));
const [mode='all', details] = process.argv.slice(2);
const src=pathname=>pathToFileURL(path.resolve(backend,'src',pathname)).href;
const req = createRequire(path.resolve(backend,'package.json'));
const sharp = (await import(pathToFileURL(req.resolve('sharp').replace(/\.cjs$/, '.mjs')).href)).default;
const rows=20;
const MiB=x=>+(x/1048576).toFixed(2);
const round=x=>+x.toFixed(2);
const p95=arr=>round([...arr].sort((x,y)=>x-y)[Math.ceil(arr.length*.95)-1]);
const adapters=new Set([
  '@/server/db/client','@/server/auth/tenant-scope','@/server/crypto/secret-vault',
  '@/lib/voucher-calendar-validity','@/lib/voucher-creation-mode','./radius/coa.service','./voucher-deletion',
  'next/server','node:fs/promises','@/server/services/notifications/event-notices.service',
  '@/server/middleware/rate-limit','@/lib/upload-dir'
]);
const hooks=()=>registerHooks({
  resolve(name,context,next){
    if(context.parentURL?.startsWith(src(''))) {
      if(adapters.has(name)) return {shortCircuit:true,url:import.meta.url};
      if(name==='@/server/finance/topup-request')return {shortCircuit:true,url:src('server/finance/topup-request.ts')};
      if(!['sharp','node:path','node:crypto'].includes(name)) throw Error('non-isolated dependency: '+name);
    }
    return next(name,context)
  }
});
const unsupported=()=>{throw Error('unsupported in fixture')};
export const intersectRouterScope=unsupported, decryptSecret=v=>v,
  voucherCalendarDeadlineMs=unsupported,normalizeVoucherCreationMode=unsupported,
  sendDisconnectRequest=unsupported,voucherInputError=unsupported;
export const NextRequest=Request, NextResponse=Response,
  rateLimit=async()=>null, getUploadDir=()=>'/not-an-actual-path', unlink=unsupported;
let prismaState;
export {prismaState as prisma};
let opens=0, closes=0, notices=0, creates=0, jpegBytes=0;
export const notifyAdmins=async()=>{notices++};
export const open=async(_name,mode)=>{
  assert.equal(mode,'wx');
  opens++;
  return {writeFile:async bytes=>{jpegBytes=bytes.byteLength},close:async()=>{closes++}};
};
async function measureProof() {
  const {width,height,format,concurrent,expected}=JSON.parse(details);
  const chunks=[];
  for await (const c of process.stdin)chunks.push(c);
  const proof=Buffer.concat(chunks);
  assert.ok(proof.length<=5*1024*1024);
  const proofHash=createHash('sha256').update(proof).digest('hex').slice(0,8);
  const h=hooks();
  const {POST}=await import(src('app/api/customer/topup-request/route.ts'));
  h.deregister();
  const orig=sharp.prototype.toBuffer;
  let transforms=0, starts=0;
  const times=[];
  sharp.prototype.toBuffer=function(...args){
    const t0=performance.now();
    return orig.apply(this,args).then(value=>{times.push(performance.now()-t0);transforms++;return value});
  };
  let stored;
  const tx={
    $queryRaw:async()=>[{id:'dummy',username:'dummy',name:'lab',balance:0}],
    topupRequest:{
      findUnique:async()=>stored,
      create:async({data})=>{assert.equal(creates++,0);return stored={...data,status:'PENDING'}}
    }
  };
  prismaState={
    customerSession:{findFirst:async()=>({token:'mock',userId:'dummy'})},
    $transaction:async fn=>{starts++;return fn(tx)}
  };
  async function invoke(replayed) {
    const form=new FormData();
    form.set('amount','10000');
    form.set('paymentMethod','BANK');
    form.set('requestId','synthetic-key-001');
    form.set('proof',new File([proof],'generated.'+format,{type:'image/'+format}));
    const req=new Request('http://localhost/',{method:'POST',headers:{Authorization:'Bearer mock'},body:form});
    const t=performance.now();
    const res=await POST(req);
    const json=await res.json();
    assert.equal(res.status,expected);
    if(expected===200) assert.equal(json.replayed,replayed);
    return performance.now()-t;
  }
  const before=process.memoryUsage().rss;
  let peak=before;
  const tick=setInterval(()=>{peak=Math.max(peak,process.memoryUsage.rss())},2);
  try{
    await invoke(false);await invoke(true);
    times.length=0;
    const latency=[];
    for(let i=0;i<rows;i+=concurrent)latency.push(...await Promise.all(Array.from({length:concurrent},()=>invoke(true))));
    const writes=expected===200?1:0;
    assert.deepEqual([opens,closes,creates,notices],[writes,writes,writes,writes]);
    assert.ok(starts<=writes*(rows+2));
    assert.ok(transforms<=writes*(rows+2));
    assert.equal(latency.length,rows);
    console.log(JSON.stringify({width,height,format,concurrent,expected,proofHash,proofBytes:proof.length,jpegBytes,
      passes:rows,transforms,writes,starts,p95ms:p95(latency),p95TransformMs:times.length?p95(times):null,
      beforeMiB:MiB(before),sampledPeakMiB:MiB(peak),processPeakMiB:MiB(process.resourceUsage().maxRSS*1024)}));
  }finally{clearInterval(tick);sharp.prototype.toBuffer=orig}
}
async function measureVoucher() {
  const h=hooks();
  const {disconnectExpiredVoucherSessions:scan}=await import(src('server/services/voucher-access.ts'));
  h.deregister();
  for(const expired of [false,true])for(const n of [100,1000,25000]){
    const keys=Array.from({length:n},(_,i)=>'name'+(i+1));
    const m=expired?n/10:0;
    const calls={};
    let outstanding=0,maxConcurrent=0,attempts=0;
    const probe=(name,fn)=>async(arg)=>{
      calls[name]=(calls[name]||0)+1;
      maxConcurrent=Math.max(maxConcurrent,++outstanding);
      await Promise.resolve();
      outstanding--;
      return fn(arg)
    };
    prismaState={
      radacct:{
        groupBy:probe('group',()=>keys.map(username=>({username}))),
        findMany:probe('sessions',({where:{username}})=>[{username,acctsessionid:username,nasipaddress:'192.0.2.1',radacctid:1n,acctuniqueid:'x'}]),
        count:probe('identityCount',()=>1),findFirst:probe('identityRead',()=>({})),updateMany:probe('stop',()=>({count:1})),
      },
      hotspotVoucher:{
        findUnique:probe('voucher',({where:{code}})=>expired&&code.endsWith('0')?{id:code,code,routerId:'R',status:'EXPIRED'}:null),
        findFirst:probe('check',()=>({})),
      },
      router:{findMany:probe('router',()=>[{id:'R',isActive:true,authMode:'radius',secret:'dummy'}])},
      pppoeUser:{findUnique:probe('conflict',()=>null)},
    };
    const result=await scan(async()=>{attempts++;return {success:true}});
    const callsTotal=Object.values(calls).reduce((a,b)=>a+b,0);
    assert.equal(result.disconnected,m);assert.equal(attempts,m);
    assert.ok(callsTotal<=1+n+7*m);

    console.log(JSON.stringify({n,m,calls,callsTotal,maxConcurrent,attempts}))
  }
}
async function main(){
 if(mode==='worker')return measureProof();
 const v=sharp.versions;
 console.log({node:process.version,sharp:v.sharp,vips:v.vips,sharpThreads:sharp.concurrency(),rows});
 if(['all','voucher'].includes(mode))await measureVoucher();
 if(!['all','image'].includes(mode))return;
 for(const [width,height,format,concurrent,expected=200] of [
   [1000,1000,'jpeg',1],[1000,1000,'png',1],[1000,1000,'webp',1],
   [4000,2000,'jpeg',1],[4000,2000,'jpeg',4],
   [8000,4000,'jpeg',1],[8001,4000,'jpeg',1,400]
 ]){
   const pixels=Buffer.alloc(width*height*3);
   // Smooth deterministic RGB gradients with bands, synthetic, not photographic.
   for(let y=0,i=0;y<height;y++)for(let x=0;x<width;x++){
     pixels[i++]=x>>2; pixels[i++]=y>>2; pixels[i++]=(x+y)>>3;
   }
   const input=await sharp(pixels,{raw:{width,height,channels:3}})[format]({quality:85}).toBuffer();
   const p=spawnSync(process.execPath,[fileURLToPath(import.meta.url),'worker',JSON.stringify({width,height,format,concurrent,expected})],{input,encoding:'utf8'});
   if(p.status!==0)throw Error(p.stderr||p.error||p.signal);
   process.stdout.write(p.stdout);
 }
}
setImmediate(()=>main().catch(e=>{ console.error(e); process.exitCode=1 }));
