// Isolated, migrated, empty MariaDB only. Run after subscriber-holds.lab.cjs, never concurrently.
// One percent eligible. The concurrent calls exercise the local HTTP handler, not a real RADIUS server.
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {randomUUID} = require('node:crypto');
const r = require;
test('small and large billing workloads on an isolated MariaDB', async t => {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(process.env.V24_DISPOSABLE_DB,'yes');
  assert.equal(url.hostname,'127.0.0.1');
  assert.equal(url.pathname,'/phase4_radius');
  assert.equal(process.env.DATABASE_URL,process.env.TEST_DATABASE_URL);
  const db=globalThis.prisma=new (require('@prisma/client').PrismaClient)();
  t.after(()=>db.$disconnect());
  assert.equal(await db.pppoeUser.count(),0);
  const noop = async()=>{};
  for(const [key,exports] of Object.entries({
    '@/server/services/notifications/push-templates.service': {pushInvoiceCreated:noop},
    '@/server/services/notifications/dispatcher.service': {NotificationService:{notifyInvoicesGenerated:noop}},
  })){
    const path=r.resolve(key);
    require.cache[path]={id:path,filename:path,loaded:true,exports};
  }
  const {runInvoiceGenerate}=r('@/server/cron/invoice-jobs');
  const {POST:authorize}=r('@/app/api/radius/authorize/route');
  const nas=randomUUID().slice(0,8),ip='192.0.2.25';
  await db.router.create({data:{id:nas,name:nas,nasname:ip,ipAddress:ip,shortname:nas,authMode:'radius',secret:randomUUID(),isActive:true}});
  await db.pppoeProfile.create({data:{id:nas,name:nas,price:3000,downloadSpeed:10,uploadSpeed:2,groupName:nas,validityUnit:'DAYS',validityValue:7,ppnActive:false}});
  const now=Date.now(), future=new Date(now+60*86400000), due=new Date(now-60*86400000);
  for(const n of [1000,10000]){
    const prefix=nas+'b'+n+'-',ids={startsWith:prefix};
    const login=prefix+'1';
    try {
      for(let i=0;i<n;i+=200){
        const rows=Array.from({length:200},(_,j)=>{const id=prefix+(i+j);return {id,username:id,name:'Lab',password:randomUUID(),phone:'',
          profileId:nas,status:'active',expiredAt:(i+j)%100===0?due:future,subscriptionType:'PREPAID',autoIsolationEnabled:true,
          routerId:nas,snapshotMonthlyPrice:3000}});
        await db.pppoeUser.createMany({data:rows});
      }
      const times=[];
      const sample=async()=>{
        const start=performance.now();
        const result=await authorize(new Request('http://localhost/api/radius/authorize',{method:'POST',body:JSON.stringify({username:login,nasIp:ip})}));
        assert.equal(result.status,204);
        times.push(performance.now()-start);
      };
      await sample();times.length=0;
      global.gc?.();
      const initial=process.memoryUsage().rss, start=performance.now();
      let peak=initial,active=true;
      const run=(async()=>{while(active){await sample();peak=Math.max(peak,process.memoryUsage().rss);await new Promise(resolve=>setTimeout(resolve,15));}})();
      const result=await runInvoiceGenerate().finally(()=>active=false);
      const duration=performance.now()-start;
      await run;
      assert.deepEqual(result,{generated:n/100,skipped:n-n/100,total:n,errors:[]});
      assert.equal(await db.invoice.count({where:{userId:ids}}),n/100);
      const replay=await runInvoiceGenerate();
      assert.deepEqual(replay,{generated:0,skipped:n,total:n,errors:[]});
      times.sort((a,b)=>a-b);
      console.log(JSON.stringify({users:n,generated:result.generated,ms:Math.round(duration),initialRssMiB:Math.round(initial/1048576),peakSampledRssMiB:Math.round(peak/1048576),authSamples:times.length,p95AuthMs:+times[Math.ceil(times.length*.95)-1].toFixed(2)}));
    } finally {
      await db.invoice.deleteMany({where:{userId:ids}});
      await db.pppoeUser.deleteMany({where:{id:ids}});
    }
  }
  await db.pppoeProfile.delete({where:{id:nas}});
  await db.router.delete({where:{id:nas}});
});
