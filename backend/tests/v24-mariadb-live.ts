/**
 * Run with a migrated, disposable database only. All business data below are
 * isolated test fixtures. This file is not included in the application or seed.
 */
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { PrismaClient } from '@prisma/client';
import { activateVoucher } from '../src/server/services/radius/voucher-activation';
import { bookInvoiceReceipt } from '../src/server/finance/invoice-receipt';
import { agentSessionPage } from '../src/server/services/radius/agent-session-page';
import { reserveInvoicePayment } from '../src/server/finance/payment-reservation';
import { readSessionPage } from '../src/server/services/radius/session-page';
import { readVoucherRecap } from '../src/server/finance/voucher-recap';
import { readRevenueSeries } from '../src/server/finance/revenue-series';
import { aggregateVoucherRevenueFromDb } from '../src/server/finance/historical-pricing';
import { buildOperatorScope } from '../src/server/auth/tenant-scope';

test('V24 MariaDB | concurrent first login, price snapshots, Aden, scope and plans', async () => {
  const url = new URL(process.env.DATABASE_URL!);
  assert.equal(process.env.V24_DISPOSABLE_DB, 'yes');
  assert.ok(url.hostname === '127.0.0.1' && /\/(hadratest|fresh24|v24_test)$/.test(url.pathname));
  const db = new PrismaClient();
  const prefix = 'v24_' + crypto.randomUUID().slice(0,8);
  const ip = '192.0.2.' + (20 + parseInt(prefix.slice(-4),16)%230);
  const router = prefix + '_r';
  const user = prefix + '_u';
  const code = prefix + '_c';
  const scope = buildOperatorScope({id: prefix, role: 'ADMIN', collectorRouterIds: [router]});
  const day = new Date('2026-12-01T21:00:00Z');
  const end = new Date(day.getTime() + 86400000);
  try {
    for (const [id, name, type] of [
      ['cat-income-pppoe','مدفوعات PPPoE','INCOME'],
      ['cat-income-hotspot','مدفوعات الهوتسبوت','INCOME'],
      ['cat-expense-komisi','عمولات الوكلاء','EXPENSE'],
    ] as const) await db.transactionCategory.upsert({where: {id}, update: {}, create: {id, name, type}});
    await db.router.create({ data: {id: router, name: router, nasname: ip, ipAddress: ip,
      shortname: prefix, secret: crypto.randomUUID()} });
    await db.agent.create({data: {id: prefix, name: prefix, phone: prefix, routerId: router}});
    await db.hotspotProfile.create({data: {id: prefix, name: prefix, validityValue: 1, validityUnit: 'DAYS',
      speed: '2M/2M', costPrice: 400, sellingPrice: 500, resellerFee: 100}});
    const fields = {profileId: prefix, agentId: prefix, routerId: router, batchCode: prefix};
    await db.hotspotVoucher.create({data: {id: code, code, ...fields, snapshotSellingPrice: 500, snapshotCostPrice: 400, snapshotResellerFee: 100}});
    await db.hotspotProfile.update({where: {id: prefix}, data: {sellingPrice: 1200, costPrice: 910, resellerFee: 290}});
    const claims = await Promise.all(Array.from({length: 12}, () => activateVoucher(db, code, day)));
    assert.equal(claims.filter(v => v === 'activated').length, 1);
    assert.equal(await activateVoucher(db, code, new Date(day.getTime()+15000)), 'active');
    const card = await db.hotspotVoucher.findUniqueOrThrow({where: {code}});
    assert.equal(card.firstLoginAt?.getTime(), day.getTime());
    assert.equal(card.expiresAt?.getTime(), end.getTime());
    const postings = await db.transaction.findMany({where: {reference: {in: ['VOUCHER-'+code,'COMMISSION-'+code]}}, orderBy: {amount:'asc'}});
    assert.deepEqual(postings.map(e => e.amount), [100,500]);
    await db.hotspotVoucher.createMany({data:[
      {id:prefix+'x', code:prefix+'x', ...fields, firstLoginAt:day, status:'ACTIVE'},
      {id:prefix+'y', code:prefix+'y', ...fields, firstLoginAt:end, status:'ACTIVE', snapshotSellingPrice: 900},
      {id:prefix+'z', code:prefix+'z', ...fields, routerId:null, firstLoginAt:day, status:'ACTIVE', snapshotSellingPrice: 900},
    ]});
    await db.pppoeUser.create({data: {id:user, username:user, name:user, phone:prefix, password:crypto.randomUUID(), routerId: router}});
    await db.invoice.create({data: {id:user, invoiceNumber:user, userId:user, status:'PAID', paidAt:day, dueDate:end, amount:1000}});
    await db.payment.create({data: {id:user, invoiceId:user, status:'completed', method:'cash', paidAt:day, amount:1000}});
    const daily = await readRevenueSeries(db, scope, null, day, end, 'day');
    assert.deepEqual(daily.get('2026-12-02'), {income:1500, expense:0, hotspot:500, broadband:1000, historicalSnapshots:1, unestablishedCount:1});
    assert.equal((await readRevenueSeries(db, scope, 'other', day, end, 'day')).size, 0);
    assert.equal((await readRevenueSeries(db, scope, router, day, end, 'month')).get('2026-12')?.income,1500);
    const summary = await aggregateVoucherRevenueFromDb(db,{routerId:router, firstLoginAt:{gte:day,lt:end}});
    assert.deepEqual([summary.count,summary.totalSellingPrice,summary.totalResellerFee,summary.unestablishedCount],[2,500,100,1]);
    console.log('12 concurrent claims, 1 winner, 2 ledger postings. Aden boundary and router filter verified.');
    const recap = await readVoucherRecap(db,scope,new URLSearchParams({date:'2026-12-02',routerId:router}));
    assert.deepEqual([recap.totalSold,recap.totalRevenue,recap.unestablishedCount],[2,500,1]);
    assert.equal(recap.dailyBreakdown?.[0].revenue,500);
    const key={acctuniqueid:prefix};
    const counters={acctinputoctets:4294967305n,acctoutputoctets:8500000000n,acctsessiontime:600,acctupdatetime:day};
    await db.radacct.create({data:{...key,...counters,acctsessionid:prefix,username:code,nasipaddress:ip,
      acctstarttime:day,calledstationid:'',callingstationid:'',acctterminatecause:'',framedipaddress:''}});
    await db.radacct.update({where:key,data:counters});
    const stale={acctinputoctets:8n,acctoutputoctets:0n,acctsessiontime:1,acctupdatetime:new Date(+day-5000),acctstoptime:null};
    await db.radacct.update({where:key,data:stale});
    const page=await readSessionPage(db,scope,router,[ip],'hotspot',code,0,1);
    assert.deepEqual([page.total,page.hotspot,page.upload,page.download],[1,1,4294967305,8500000000]);
    assert.equal(page.rows[0].acctsessiontime,600);
    assert.equal((await agentSessionPage(db,prefix,1,10))[0].username,code);
    assert.equal((await agentSessionPage(db,prefix+'other',1,10)).length,0);
    assert.equal(page.rows[0].acctupdatetime?.getTime(),+day);
    assert.equal((await readSessionPage(db,scope,router,[ip],'hotspot',code,1,1)).rows.length,0);
    assert.equal((await readSessionPage(db,scope,router,[],'hotspot',code,0,1)).total,0);
    await db.radacct.update({where:key,data:{acctstoptime:end}});
    await db.radacct.update({where:key,data:stale});
    assert.equal((await db.radacct.findUniqueOrThrow({where:key})).acctstoptime?.getTime(),+end);
    console.log('Recap, session pagination, NAS scope, 64-bit cumulative counters, late interim after stop verified.');
    const invoiceId=prefix+'_pay';
    const paymentToken=crypto.randomUUID();
    const pay={invoiceId,orderId:prefix,gateway:'transfer',amount:1000,paymentToken};
    await db.invoice.create({data:{id:invoiceId,invoiceNumber:invoiceId,userId:user,status:'PENDING',dueDate:end,amount:1000,paymentToken}});
    const attempts=await Promise.all(Array.from({length:10},(_,n)=>reserveInvoicePayment(db,{...pay,orderId:prefix+'-'+n})));
    assert.equal(attempts.filter(x=>x.state==='reserved').length,1);
    assert.equal(await db.paymentAttempt.count({where:{invoiceId}}),1);
    await db.paymentAttempt.updateMany({where:{invoiceId},data:{status:'PENDING',paymentUrl:'https://example.invalid/test-only'}});
    assert.equal((await reserveInvoicePayment(db,pay)).state,'resume');
    assert.equal((await reserveInvoicePayment(db,{...pay,amount:2000})).state,'conflict');
    assert.equal((await reserveInvoicePayment(db,{...pay,gateway:'other'})).state,'conflict');
    console.log('10 concurrent payment reservations, one winner, resumable payment, amount and provider conflicts verified.');
    const post=async (abort=false)=>db.$transaction(async tx=>{
      const claimed=await tx.invoice.updateMany({where:{id:invoiceId,status:'PENDING'},data:{status:'PAID',paidAt:day}});
      if(claimed.count===1) {
        await bookInvoiceReceipt(tx,{id:invoiceId,invoiceNumber:invoiceId,amount:1000},'transfer',day);
        if(abort) throw Error('deliberate test rollback');
      }
      return claimed.count;
    });
    await db.payment.create({data:{id:prefix,invoiceId,amount:1000,method:'transfer',status:'pending'}});
    await assert.rejects(post(true),/deliberate test rollback/);
    assert.equal((await db.payment.findUniqueOrThrow({where:{invoiceId}})).status,'pending');
    assert.equal(await db.transaction.count({where:{reference:'INV-'+invoiceId}}),0);
    assert.equal((await Promise.all(Array.from({length:8},()=>post()))).reduce((a,b)=>a+b,0),1);
    assert.equal((await db.payment.findUniqueOrThrow({where:{invoiceId}})).status,'completed');
    assert.equal(await db.transaction.count({where:{reference:'INV-'+invoiceId}}),1);
    console.log('Invoice rollback, 8 concurrent settlements, one invoice and one receipt posting verified.');
    // Exercise two connections as the synthetic legacy record moves in and
    // out of a report. Either state is valid, mixing the two is not.
    const replay=async(amount:number,method:string)=>db.$transaction(tx=>bookInvoiceReceipt(tx,{id:invoiceId,invoiceNumber:invoiceId,amount},method,end));
    await replay(1000,'transfer');
    await assert.rejects(replay(2000,'transfer'),/INVOICE_PAYMENT_CONFLICT/);
    await assert.rejects(replay(1000,'cash'),/INVOICE_PAYMENT_CONFLICT/);
    const original=await db.payment.findUniqueOrThrow({where:{invoiceId}});
    assert.deepEqual([original.paidAt,original.amount,original.method],[day,1000,'transfer']);
    assert.equal(await db.transaction.count({where:{reference:'INV-'+invoiceId}}),1);
    console.log('Replay preserves original payment time, method and value.');
    const writer=new PrismaClient();
    const legacy=prefix+'x';
    const selection={code:legacy,firstLoginAt:day};
    try {
      await Promise.all([
        (async()=>{for (let j=0;j<40;j++) {
          await writer.hotspotVoucher.update({where:{id:legacy},data:{firstLoginAt:j%2?day:end}});
        }})(),
        (async()=>{for(let j=0;j<40;j++) {
          const view=await aggregateVoucherRevenueFromDb(db,selection);
          assert.ok(view.count===0 || view.count===1);
          assert.equal(view.count,view.unestablishedCount);
          assert.equal(view.historicalSnapshotCount,0);
        }})(),
      ]);
      const restored=await aggregateVoucherRevenueFromDb(db,selection);
      assert.equal(restored.unestablishedCount,1);
      console.log('40 concurrent financial report reads and 40 isolated eligibility changes agree.');
    } finally { await writer.$disconnect(); }
    if (process.env.V24_BENCHMARK !== 'yes') return;
    await db.$executeRaw`INSERT INTO hotspot_vouchers(id,code,profileId,routerId,updatedAt,firstLoginAt,expiresAt,status,snapshot_selling_price,snapshot_cost_price,snapshot_reseller_fee,batchCode)
      SELECT CONCAT(${prefix},'B',seq),CONCAT(${prefix},'B',seq),${prefix},${router},NOW(),DATE_ADD('2025-01-01',INTERVAL seq MINUTE),
      DATE_ADD('2025-01-02',INTERVAL seq MINUTE),IF(seq%100=0,'ACTIVE','EXPIRED'),500,400,100,CONCAT(${prefix},FLOOR(seq/100)) FROM seq_1_to_100000`;
    await db.$executeRaw`INSERT INTO radacct(acctsessionid,acctuniqueid,username,nasipaddress,acctstarttime,acctstoptime,acctinputoctets,acctoutputoctets,calledstationid,callingstationid,acctterminatecause,framedipaddress)
      SELECT CONCAT(${prefix},seq),MD5(CONCAT(${prefix},seq)),CONCAT(${prefix},'B',seq%5000),'192.0.2.18',DATE_ADD('2025-01-01', INTERVAL seq MINUTE),IF(seq%97=0,NULL,'2025-04-01'),4294967297,128,'','','','' FROM seq_1_to_100000`;
    await db.$queryRaw`ANALYZE TABLE radacct,hotspot_vouchers`;
    const plans = [
      await db.$queryRaw`EXPLAIN SELECT SUM(acctinputoctets) FROM radacct WHERE username=${prefix+'B12'} AND acctstoptime IS NULL`,
      await db.$queryRaw`EXPLAIN SELECT radacctid FROM radacct WHERE acctstoptime IS NULL ORDER BY radacctid LIMIT 100`,
      await db.$queryRaw`EXPLAIN SELECT id FROM hotspot_vouchers WHERE status='ACTIVE' AND expiresAt < '2025-01-15'`,
      await db.$queryRaw`EXPLAIN SELECT SUM(snapshot_selling_price) FROM hotspot_vouchers WHERE firstLoginAt >= '2025-01-05' AND firstLoginAt < '2025-01-06' AND routerId=${router}`,
    ];
    console.log('EXPLAIN',JSON.stringify(plans,(_,v)=>typeof v === 'bigint'? Number(v):v));
    // Separate processes prevent previous reads or retained arrays contaminating the next peak RSS.
    for (const count of [1000,10000,50000,100000]) {
      for (const mode of ['rows','aggregate']) {
        const result = execFileSync(process.execPath, ['--import','tsx',fileURLToPath(new URL('./v24-query-benchmark.ts',import.meta.url)),router,String(count),mode],
          {encoding:'utf8',timeout:90000});
        const row = JSON.parse(result.trim());
        assert.equal(row.count,count);
        assert.equal(row.total,count*500);
        console.log('V24_SAMPLE '+JSON.stringify(row));
      }
    }
    const where = {routerId:router, firstLoginAt:{gte:new Date('2025-01-01Z'), lt:new Date('2025-04-01Z')}};
    const ms:number[][]=[];
    for(let i=0;i<4;i++){
      const a=performance.now();
      const rows=await db.hotspotVoucher.findMany({where,select:{snapshotSellingPrice:true,snapshotCostPrice:true,snapshotResellerFee:true}});
      const sum=rows.reduce((s,v)=>s+(v.snapshotSellingPrice??0),0);
      const b=performance.now();
      const out=await aggregateVoucherRevenueFromDb(db,where);
      const c=performance.now();
      assert.equal(rows.length,100000); assert.equal(out.totalSellingPrice,50000000);assert.equal(sum,out.totalSellingPrice);
      ms.push([Math.round(b-a),Math.round(c-b)]);
    }
    console.log('100000 vouchers: materialize+sum vs DB aggregate+missing count (ms)', JSON.stringify(ms));
  } finally { await db.$disconnect(); }
});
