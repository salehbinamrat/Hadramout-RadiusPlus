// Isolated load fixture. The four routers use different prices including a genuine zero.
// Each size runs in a new Node process so peak RSS is independent of previous sizes.
import {PrismaClient} from '@prisma/client';
import {aggregateVoucherRevenueFromDb} from '../src/server/finance/historical-pricing';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
async function run(){
 const url=new URL(process.env.DATABASE_URL!);
 assert.ok(process.env.V24_DISPOSABLE_DB==='yes'&&url.hostname==='127.0.0.1'&&url.port==='3394'&&url.pathname==='/v24_test');
 const [, ,id,limit,mode]=process.argv;
 const db=new PrismaClient();
 try {
  if(!id){
   const prefix='multi_'+crypto.randomUUID().slice(0,8);
   await db.hotspotProfile.create({data:{id:prefix,name:prefix,validityValue:1,validityUnit:'DAYS',costPrice:300,sellingPrice:750,speed:'2M/2M'}});
   for(let i=0;i<4;i++){
    const key=prefix+i,ip='198.51.100.'+(i+1);
    await db.router.create({data:{id:key,name:key,shortname:key,nasname:ip,ipAddress:ip,secret:crypto.randomUUID()}});
   }
   await db.$executeRaw`INSERT INTO hotspot_vouchers(id,code,profileId,routerId,updatedAt,firstLoginAt,status,snapshot_selling_price,snapshot_cost_price,snapshot_reseller_fee)
    SELECT CONCAT(${prefix},'-',seq),CONCAT(${prefix},'-',seq),${prefix},CONCAT(${prefix},seq%4),NOW(),DATE_ADD('2025-01-01',INTERVAL seq MINUTE),'EXPIRED',(seq%4)*250,0,0 FROM seq_1_to_100000`;
   await db.$queryRaw`ANALYZE TABLE hotspot_vouchers`;
   for(const n of [1000,10000,50000,100000])for(const variant of ['rows','aggregate']){
    const stdout=execFileSync(process.execPath,['--import','tsx',fileURLToPath(import.meta.url),prefix,String(n),variant],{encoding:'utf8',timeout:150000});
    const out=JSON.parse(stdout);assert.equal(out.total,n*375);console.log(JSON.stringify(out));
   }
   return;
  }
  const count=Number(limit);
  assert.match(id,/^multi_[0-9a-f]{8}$/);assert.ok([1000,10000,50000,100000].includes(count));
  const start=new Date('2025-01-01T00:00:00Z'),end=new Date(+start+60000*(count+1));
  const times=[];
  const target=id+'1';
  const plan=await db.$queryRaw`EXPLAIN SELECT SUM(snapshot_selling_price),COUNT(*) FROM hotspot_vouchers WHERE routerId=${target} AND firstLoginAt>=${start} AND firstLoginAt<${end}`;
  let total=0;
  for(let round=0;round<3;round++){
   const t=performance.now();
   const values=await Promise.all([0,1,2,3].map(async i=>{
    const where={routerId:id+i,firstLoginAt:{gte:start,lt:end}};
    if(mode==='rows'){
     const rows=await db.hotspotVoucher.findMany({where,select:{snapshotSellingPrice:true,snapshotResellerFee:true,snapshotCostPrice:true}});
     assert.equal(rows.length,count/4);return rows.reduce((a,b)=>a+b.snapshotSellingPrice!,0);
    }
    const v=await aggregateVoucherRevenueFromDb(db,where);
    assert.equal(v.count,count/4);assert.equal(v.unestablishedCount,0);return v.totalSellingPrice;
   }));
   times.push(Number((performance.now()-t).toFixed(2)));
   assert.deepEqual(values,[0,1,2,3].map(i=>i*250*count/4));total=values.reduce((a,b)=>a+b,0);
  }
  console.log(JSON.stringify({count,mode,total,times,peakKiB:process.resourceUsage().maxRSS,plan},(_,v)=>typeof v==='bigint'?String(v):v));
 } finally {await db.$disconnect();}
}
run().catch(e=>{console.error(e);process.exitCode=1});
