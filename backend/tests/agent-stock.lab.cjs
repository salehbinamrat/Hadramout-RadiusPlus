// backend/ · migrated, disposable loopback MariaDB database phase4_stock only.
// V24_DISPOSABLE_DB=yes node --conditions=react-server --import tsx --test tests/agent-stock.lab.cjs
const {test}=require('node:test');
const assert=require('node:assert/strict');

test('Agent inventory, historical commissions and sales reporting',async t=>{
  assert.equal(process.env.V24_DISPOSABLE_DB,'yes');
  const url=new URL(process.env.DATABASE_URL);
  assert.equal(url.protocol,'mysql:');
  assert.equal(url.hostname,'127.0.0.1');
  assert.equal(url.pathname,'/phase4_stock');
  assert.equal(url.search,'');
  process.env.AGENT_JWT_SECRET=crypto.randomUUID();
  const db=require('@/server/db/client').prisma;
  const key='test'+crypto.randomUUID().slice(0,8);
  const routerId=key+'r', profileId=key+'p', principal=key+'a', parent=key+'b', child=key+'c';
  const ids=[principal,parent,child];
  let scope={isGlobal:true,isDenied:false};
  for (const [name,exports] of Object.entries({
    '@/server/middleware/api-auth':{requirePermission:async()=>({authorized:true,session:{}})},
    '@/server/auth/resolve-operator-scope':{resolveSessionOperatorScope:async()=>scope},
    '@/server/services/agent-notification.service':{createAgentNotificationAndPush:async()=>{}},
  })) {
    const path=require.resolve(name);
    require.cache[path]={id:path,filename:path,loaded:true,exports};
    t.after(()=>{delete require.cache[path]});
  }
  const {signAgentToken}=require('@/server/auth/agent-jwt');
  const {GET:report}=require('@/app/api/hotspot/agent-report/route');
  const {GET:dashboard}=require('@/app/api/agent/dashboard/route');
  const {generateVouchers}=require('@/server/services/hotspot.service');
  const {registerCashSale}=require('@/server/finance/agent-cash-sale');
  const {transferStock}=require('@/server/services/voucher-transfer');
  const {runAgentSales}=require('@/server/cron/additional-jobs');
  const issueDate=new Date('2026-08-31T21:00:00Z'),soldAt=new Date('2026-09-02T21:00:00Z');
  const card=(name,more={})=>({
    id:key+name,code:key+name,routerId,profileId,agentId:child,createdAt:issueDate,
    snapshotSellingPrice:1000,snapshotCostPrice:900,snapshotResellerFee:100,...more,
  });
  const assign=async id=>{
    const submit=(preview,snapshot)=>transferStock([id],{agentId:child},{routerId},key,preview,snapshot);
    const offer=await submit(true);
    await submit(false,offer.snapshot);
    return offer;
  };
  const readReport=async(day,scoped=true)=>{
    const req=new Request('http://localhost/?date=2026-09-0'+day+(scoped?'&routerId='+routerId:''));
    const res=await report(req);
    assert.equal(res.status,200);
    const {report:rows}=await res.json();
    return ids.map(id=>rows.find(row=>row.agentId===id));
  };
  const token=await signAgentToken(child,child);
  const readDashboard=async(query='')=>{
    const req=new Request('http://localhost/'+query,{headers:{Authorization:'Bearer '+token}});
    const res=await dashboard(req);
    assert.equal(res.status,200);
    return res.json();
  };
  const categoryIds=[];
  try {
    await db.router.create({data:{id:routerId,name:routerId,shortname:routerId,nasname:routerId,ipAddress:routerId,secret:crypto.randomUUID()}});
    for (let i=0;i<3;i++) await db.agent.create({data:{
      id:ids[i],name:ids[i],phone:ids[i],routerId,parentAgentId:ids[i-1]??null,
      parentShareBps:[0,5000,3000][i],canSell:true,balance:1000,
    }});
    await db.hotspotProfile.create({data:{
      id:profileId,name:profileId,speed:'1M/1M',validityUnit:'DAYS',validityValue:1,agentAccess:true,
      sellingPrice:1000,costPrice:900,resellerFee:100,
    }});
    await t.test('new administrative issuance cannot skip reviewed allocation',async()=>{
      await assert.rejects(generateVouchers({quantity:1,batchCode:key,agentId:child,routerId,profileId},
        {user:{id:key,username:key,role:'ADMIN'}}),{code:'VALIDATION'});
      assert.equal(await db.voucherIssueBatch.count({where:{batchCode:key}}),0);
      assert.equal(await db.hotspotVoucher.count({where:{profileId}}),0);
    });
    await t.test('transferred stock uses frozen recipients despite a later change of policy',async()=>{
      const moved=card('moved',{agentId:null});
      await db.hotspotVoucher.create({data:moved});
      await assign(moved.id);
      await db.agent.update({where:{id:child},data:{parentShareBps:9000}});
      await db.hotspotVoucher.update({where:{id:moved.id},data:{status:'ACTIVE',firstLoginAt:soldAt}});
      const first=await runAgentSales();
      assert.equal(first.recorded,1,JSON.stringify(first));
      assert.equal((await runAgentSales()).recorded,0);
      const rows=await db.agentSale.findMany({where:{voucherCode:moved.code}});
      assert.deepEqual(ids.map(id=>rows.find(s=>s.agentId===id)?.amount),[15,15,70]);
      await db.agent.update({where:{id:child},data:{parentShareBps:3000}});
    });
    await t.test('Aden creation and sale dates, scoped beneficiary totals, no fees counted as sales',async()=>{
      const [root,up,owner]=await readReport(3);
      assert.deepEqual([root,up,owner].map(r=>r.totalCommission),[15,15,70]);
      assert.deepEqual([root,up,owner].map(r=>r.totalSalesAmount),[0,0,1000]);
      assert.deepEqual([root,up,owner].map(r=>r.salesCount),[0,0,1]);
      assert.deepEqual((await readReport(3,false)).map(r=>r.totalCommission),[15,15,70]);
      assert.equal(owner.totalGenerated,0);
      const created=(await readReport(1))[2];
      assert.deepEqual([created.totalGenerated,created.totalRevenue],[1,0]);
      scope={isGlobal:false,isDenied:false,allowedRouterIds:['other']};
      assert.equal((await report(new Request('http://localhost/?routerId='+routerId))).status,403);
      scope={isGlobal:true,isDenied:false};
    });
    await t.test('a valid original issuance receipt restores all three shares even after policy changes',async()=>{
      const batchCode='AGENT-'+key;
      const issued=card('issued',{batchCode,status:'ACTIVE',firstLoginAt:soldAt,settledAt:issueDate,settlementPoint:'ISSUE'});
      await db.hotspotVoucher.create({data:issued});
      await db.activityLog.create({data:{
        id:'agent_issue_'+key,userId:child,userRole:'AGENT',username:child,module:'agent',action:'AGENT_GENERATE_VOUCHER',
        description:'fixture',metadata:JSON.stringify({
          batchCode,voucherIds:[issued.id],creator:{id:child,role:'POS'},distributor:{id:parent},principal:{id:principal},
          profileName:profileId,quote:{agentId:child,routerId,profileId,resellerFee:100,allocation:{own:80,parent:14,principal:6}},
        }),
      }});
      assert.equal((await runAgentSales()).recorded,1);
      const rows=await db.agentSale.findMany({where:{voucherCode:issued.code}});
      assert.deepEqual(ids.map(id=>rows.find(s=>s.agentId===id)?.amount),[6,14,80]);
      assert.equal((await runAgentSales()).recorded,0);
      await db.agentSale.deleteMany({where:{voucherCode:issued.code}});
      await db.hotspotVoucher.delete({where:{id:issued.id}});
    });
    await t.test('a historical gap without evidence requires review exactly once',async()=>{
      const old=card('old',{status:'ACTIVE',firstLoginAt:soldAt});
      await db.hotspotVoucher.create({data:old});
      assert.equal((await runAgentSales()).review,1);
      assert.equal((await runAgentSales()).review,0);
      assert.equal(await db.agentSale.count({where:{voucherCode:old.code}}),0);
      assert.equal(await db.activityLog.count({where:{action:'AGENT_COMMISSION_REVIEW',userId:child}}),1);
    });
    await t.test('only available stock contributes to dashboard count and report value',async()=>{
      await db.hotspotVoucher.createMany({data:[
        card('available'),card('paused',{pausedAt:issueDate}),card('cancelled',{pausedAt:issueDate,cancelledAt:issueDate}),
        card('expired',{expiresAt:new Date(0)}),card('disabled'),card('archived'),
      ]});
      await db.radcheck.create({data:{username:key+'disabled',attribute:'Auth-Type',op:':=',value:'Reject'}});
      await db.radacctUsageArchive.create({data:{username:key+'archived'}});
      await db.agentSale.createMany({data:['paused','cancelled'].map((name,i)=>({
        id:key+name,agentId:child,voucherCode:key+name,profileName:profileId,amount:100,
        createdAt:issueDate,paymentStatus:i?'CANCELLED':'RESERVED',
      }))});
      const owner=(await readReport(1))[2];
      assert.deepEqual([owner.currentStock,owner.stockValue,owner.pausedStock,owner.cancelledStock],[1,900,1,1]);
      assert.deepEqual([owner.totalSalesAmount,owner.totalCommission,owner.reservedAmount,owner.cancelledAmount],[0,0,100,100]);
      const {agent,stats}=await readDashboard();
      assert.deepEqual([agent.voucherStock,stats.waiting,stats.pausedStock,stats.cancelledStock],[1,1,1,1]);
      const list=await readDashboard('?view=vouchers&limit=1');
      assert.equal(list.vouchers.length,1);
      assert.equal(list.stats,undefined);
      assert.equal((await db.agent.findUniqueOrThrow({where:{id:child}})).lastLogin,null);
    });
    await t.test('assignment charge and reattempted cash sale post only once',async()=>{
      const stock=card('cash',{agentId:null});
      await db.hotspotVoucher.create({data:stock});
      await db.agent.update({where:{id:child},data:{accrualPoint:'ASSIGNMENT'}});
      const offer=await assign(stock.id);
      assert.equal(offer.charge,900);
      for (const [id,type] of [['cat-income-hotspot','INCOME'],['cat-expense-komisi','EXPENSE']]) {
        if (!await db.transactionCategory.findUnique({where:{id}})) {
          await db.transactionCategory.create({data:{id,name:key+type,type}});
          categoryIds.push(id);
        }
      }
      const sell=()=>registerCashSale(db,child,stock.id,1000);
      assert.equal((await sell()).replayed,false);
      assert.equal((await sell()).replayed,true);
      assert.equal((await db.agent.findUniqueOrThrow({where:{id:child}})).balance,100);
      assert.equal(await db.agentSale.count({where:{voucherCode:stock.code}}),3);
    });
  } finally {
    await db.transaction.deleteMany({where:{reference:'cash-'+key+'cash'}});
    await db.transactionCategory.deleteMany({where:{id:{in:categoryIds}}});
    await db.radcheck.deleteMany({where:{username:key+'disabled'}});
    await db.radacctUsageArchive.deleteMany({where:{username:key+'archived'}});
    await db.activityLog.deleteMany({where:{userId:{in:[key,...ids]}}});
    await db.agentSale.deleteMany({where:{agentId:{in:ids}}});
    await db.hotspotVoucher.deleteMany({where:{profileId}});
    await db.hotspotProfile.deleteMany({where:{id:profileId}});
    for (const id of [...ids].reverse()) await db.agent.deleteMany({where:{id}});
    await db.router.deleteMany({where:{id:routerId}});
    await db.$disconnect();
  }
});
