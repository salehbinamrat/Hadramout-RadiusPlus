// Child of v24-mariadb-live.ts. No application writes. Run each workload in a new process.
import assert from 'node:assert/strict';
import {PrismaClient} from '@prisma/client';
import {aggregateVoucherRevenueFromDb} from '../src/server/finance/historical-pricing';

async function measure() {
  const url=new URL(process.env.DATABASE_URL!);
  assert.equal(process.env.V24_DISPOSABLE_DB, 'yes');
  assert.equal(process.env.V24_BENCHMARK,'yes');
  assert.ok(url.hostname==='127.0.0.1' && /^\/(hadratest|v24_test|fresh24)$/.test(url.pathname));
  const [, ,routerId,n,mode]=process.argv;
  const count=Number(n);
  assert.ok(/^v24_[0-9a-f]{8}_r$/.test(routerId) && [1000,10000,50000,100000].includes(count));
  assert.ok(mode==='rows'||mode==='aggregate');
  const from=new Date('2025-01-01T00:00:00Z');
  const to=new Date(from.getTime()+60000*(count+1));
  const where={routerId,firstLoginAt:{gte:from,lt:to}};
  const db=new PrismaClient();
  try {
    const plan=mode==='rows'
      ? await db.$queryRaw`EXPLAIN SELECT snapshot_selling_price,snapshot_cost_price,snapshot_reseller_fee
          FROM hotspot_vouchers WHERE routerId=${routerId} AND firstLoginAt >= ${from} AND firstLoginAt < ${to}`
      : await db.$queryRaw`EXPLAIN SELECT COUNT(*),SUM(snapshot_selling_price),SUM(snapshot_cost_price),SUM(snapshot_reseller_fee)
          FROM hotspot_vouchers WHERE routerId=${routerId} AND firstLoginAt >= ${from} AND firstLoginAt < ${to}`;
    const samplesMs:number[]=[];
    const initialRss=process.memoryUsage().rss;
    let total=0;
    for(let i=0;i<3;i++) {
      const start=performance.now();
      if(mode==='rows') {
        const rows=await db.hotspotVoucher.findMany({where,select:{snapshotSellingPrice:true,snapshotCostPrice:true,snapshotResellerFee:true}});
        assert.equal(rows.length,count);
        total=rows.reduce((sum,r)=>sum+(r.snapshotSellingPrice??0),0);
      } else {
        const out=await aggregateVoucherRevenueFromDb(db,where);
        assert.equal(out.count,count);
        assert.equal(out.unestablishedCount,0);
        total=out.totalSellingPrice;
      }
      samplesMs.push(Number((performance.now()-start).toFixed(2)));
      assert.equal(total,count*500);
    }
    console.log(JSON.stringify({count,total,mode,samplesMs,initialRss,peakKiB:process.resourceUsage().maxRSS,plan},
      (_,v)=>typeof v==='bigint'?String(v):v));
  } finally { await db.$disconnect(); }
}
measure().catch(e=>{console.error(e);process.exitCode=1});
