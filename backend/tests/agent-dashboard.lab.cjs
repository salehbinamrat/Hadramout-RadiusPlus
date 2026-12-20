// From backend/ on a migrated local disposable MariaDB, V24_DISPOSABLE_DB=yes:
// node --conditions=react-server --import tsx --test tests/agent-dashboard.lab.cjs
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {prisma:db} = require('@/server/db/client');
const {signAgentToken} = require('@/server/auth/agent-jwt');
const {GET} = require('@/app/api/agent/dashboard/route');

test('B05 | agent dashboard uses historical prices and Aden sale times', async t => {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(process.env.V24_DISPOSABLE_DB, 'yes');
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.pathname, '/phase5b_b05');
  assert.equal(url.search, '');
  process.env.AGENT_JWT_SECRET = crypto.randomUUID();
  const key = 'd'+crypto.randomUUID().slice(0,8);
  const agentId = key+'a', other = key+'b', routerId = key+'r', away = key+'s', profileId = key+'p';
  const midnight = Date.parse('2026-12-19T21:00:00.000Z'); // Dec 20, Asia/Aden
  const now = midnight+120_000;
  t.mock.timers.enable({apis:['Date'],now});
  function row(n, overrides={}) {
    return {
      id:key+n, code:key+n, agentId, routerId, profileId,
      status:'ACTIVE', createdAt:new Date(midnight), firstLoginAt:new Date(midnight),
      snapshotSellingPrice:500, snapshotResellerFee:50, snapshotCostPrice:450, ...overrides,
    };
  }
  const token = await signAgentToken(agentId,agentId);
  const endpoint='http://localhost/api/agent/dashboard';
  const dashboard = async (query='')=>{
    const res=await GET(new Request(endpoint+query,{headers:{Authorization:'Bearer '+token}}));
    assert.equal(res.status,200);
    assert.match(res.headers.get('cache-control'), /no-store/);
    return res.json();
  };
  try {
    await db.router.createMany({data:[routerId,away].map((id,i)=>({
      id,name:id,shortname:id,nasname:'192.0.2.'+(i+1),ipAddress:'192.0.2.'+(i+1),secret:crypto.randomUUID(),
    }))});
    await db.agent.createMany({data:[agentId,other].map(id=>({id,name:id,phone:id,routerId}))});
    await db.hotspotProfile.create({data:{
      id:profileId,name:key,sellingPrice:9999,resellerFee:1000,costPrice:8999,
      speed:'1M/1M',validityUnit:'DAYS',validityValue:1,
    }});
    await db.hotspotVoucher.createMany({data:[
      row('1',{createdAt:new Date(midnight-1)}),
      row('2',{status:'SOLD',firstLoginAt:null,createdAt:new Date(now)}),
      row('prev',{status:'EXPIRED',firstLoginAt:new Date(midnight-1),createdAt:new Date(midnight-10)}),
      row('prevmonth',{firstLoginAt:new Date('2026-11-30T20:59:59.999Z')}),
      row('future',{firstLoginAt:new Date(now+1),snapshotSellingPrice:5000}),
      row('later',{status:'SOLD',firstLoginAt:null,createdAt:new Date(now+1)}),
      row('waiting',{status:'WAITING',firstLoginAt:null}),
      row('other',{agentId:other,snapshotSellingPrice:null}),
      row('away',{routerId:away,snapshotSellingPrice:null}),
    ]});
    await t.test('signed session, router and time window survive filters and pagination',async()=>{
      assert.equal((await GET(new Request(endpoint))).status,401);
      const result=await dashboard('?page=1&limit=1&status=WAITING&agentId='+other+'&routerId='+away);
      assert.deepEqual(result.vouchers.map(v=>v.id),[key+'waiting']);
      const {today,currentMonth,allTime}=result.stats;
      assert.deepEqual([today.count,today.income,today.total,today.unestablishedCount],[2,1000,100,0]);
      assert.deepEqual([currentMonth.count,currentMonth.income,currentMonth.total],[3,1500,150]);
      assert.deepEqual([allTime.count,allTime.income,allTime.total],[4,2000,200]);
    });
    await t.test('known fee survives missing price, real zero stays distinct, details remain scoped',async()=>{
      await db.hotspotVoucher.createMany({data:[
        row('gap',{snapshotSellingPrice:null,snapshotResellerFee:25}),
        row('fee',{snapshotSellingPrice:0,snapshotResellerFee:null}),
        row('cost',{snapshotSellingPrice:0,snapshotResellerFee:0,snapshotCostPrice:null}),
      ]});
      const {stats:{today}}=await dashboard('?limit=1&page=99');
      assert.deepEqual([today.count,today.income,today.total,today.unestablishedCount],[5,1000,125,3]);
      assert.deepEqual([today.missingSalePrices,today.missingFees,today.missingCosts],[1,1,1]);
      const details = today.incompleteVouchers;
      assert.deepEqual(details.map(v=>v.code).sort(),[key+'cost',key+'fee',key+'gap']);
      assert.equal(details.find(v=>v.code===key+'gap').sellingPrice,null);
      assert.equal(details.find(v=>v.code===key+'cost').resellerFee,0);
      assert.ok(details.every(v=>!('password' in v)));
    });
    await t.test('bounded preview counts each incomplete voucher once, even with overlapping gaps',async()=>{
      await db.hotspotVoucher.createMany({data:Array.from({length:12},(_,i)=>row('x'+i,{
        snapshotSellingPrice:null,snapshotResellerFee:null,snapshotCostPrice:null,
      }))});
      const {stats:{today}}=await dashboard();
      assert.equal(today.incompleteVouchers.length,10);
      assert.equal(today.unestablishedCount,15);
      assert.deepEqual([today.missingSalePrices,today.missingFees,today.missingCosts],[13,13,13]);
      assert.deepEqual([today.income,today.total],[1000,125]);
    });
    await t.test('agent and operator see only events attributed to the permitted network',async()=>{
      const {agentOperations}=require('@/server/services/agent-operations');
      const event=(id,network,actor=agentId)=>({
        id:key+id,userId:actor,userRole:'AGENT',username:key,module:'agent',description:key,
        action:'AGENT_PRINT_ATTEMPT',status:'UNKNOWN',
        metadata:JSON.stringify({routerId:network,paper:'58',voucherIds:['private-id']}),
      });
      try {
        await db.activityLog.createMany({data:[
          event('print',routerId),event('elsewhere',away),event('foreign',routerId,other),
          {...event('issued',routerId),action:'AGENT_GENERATE_VOUCHER',metadata:JSON.stringify({
            scope:{routerId},batchCode:'AGENT-test',profileName:'يومي',quantity:2,
            voucherIds:['private-id','private-other'],costPrice:300,quote:{resellerFee:50},
          })},
        ]});
        const result=await dashboard('?recent=1');
        assert.equal(result.recentOperations.length,2);
        assert.equal(result.recentOperations.find(op=>op.kind==='issue').commission,100);
        assert.equal(result.recentOperations.find(op=>op.kind==='print').status,'UNKNOWN');
        assert.ok(!JSON.stringify(result.recentOperations).includes('private-id'));
        const scope={allowed:true,where:{routerId:{in:[routerId]}}};
        const first=await agentOperations(agentId,scope,1,1);
        const second=await agentOperations(agentId,scope,2,1);
        assert.equal(first.hasMore,true);
        assert.equal(second.hasMore,false);
        assert.notEqual(first.operations[0].id,second.operations[0].id);
        assert.equal((await agentOperations(agentId,{allowed:false,where:{}})).operations.length,0);
      } finally {
        await db.activityLog.deleteMany({where:{username:key,userRole:'AGENT'}});
      }
    });
    await t.test('manual balance changes require a scoped operator and one receipt per request',async()=>{
      const {adjustAgent,adjustmentSchema} = require('@/server/finance/agent-adjustment');
      const scope={userId:key,username:key,role:'ADMIN',isDenied:false,isGlobal:false,allowedRouterIds:[routerId]};
      const request={agentId,amount:200,type:'add',expectedBalance:0,idempotencyKey:crypto.randomUUID(),note:null};
      const apply = (changes={},actor=scope)=>adjustAgent(db,actor,adjustmentSchema.parse({...request,...changes}));
      try {
        for (const amount of [-100,0,1.5,2147483648,'200']) {
          assert.equal(adjustmentSchema.safeParse({...request,amount}).success,false);
        }
        await assert.rejects(apply({},{...scope,allowedRouterIds:[away]}),{status:404});
        const answers=await Promise.all([apply(),apply(),apply()]);
        assert.equal(answers.filter(r=>!r.replayed).length,1);
        assert.ok(answers.every(r=>r.newBalance===200));
        await assert.rejects(apply({amount:201}),{status:409});
        await assert.rejects(apply({idempotencyKey:crypto.randomUUID()}),{status:409});
        await db.agent.update({where:{id:agentId},data:{minBalance:50}});
        const debit={type:'subtract',expectedBalance:200,idempotencyKey:crypto.randomUUID()};
        await assert.rejects(apply({...debit,amount:151}),{status:409});
        assert.equal((await apply({...debit,amount:150})).newBalance,50);
        assert.equal((await apply()).replayed,true);
        assert.equal((await db.agent.findUniqueOrThrow({where:{id:agentId}})).balance,50);
        assert.equal(await db.agentDeposit.count({where:{agentId}}),2);
        assert.equal(await db.activityLog.count({where:{userId:key,action:'AGENT_BALANCE_ADJUSTED'}}),2);
        await db.agent.update({where:{id:agentId},data:{creditLimit:500,creditUsed:350}});
        const repay={type:'repay',expectedDebt:350,expectedBalance:50,idempotencyKey:crypto.randomUUID()};
        await assert.rejects(apply({...repay,amount:351}),{status:409});
        const paid = await Promise.all([apply(repay),apply(repay)]);
        assert.equal(paid.filter(r=>!r.replayed).length,1);
        assert.ok(paid.every(r=>r.debt===150 && r.newBalance===50));
        await assert.rejects(apply({...repay,expectedDebt:150}),{status:409});
        assert.equal((await apply({...repay,expectedDebt:150,amount:150,idempotencyKey:crypto.randomUUID()})).debt,0);
        const view=await dashboard('?view=statement&agentId='+other+'&routerId='+away);
        assert.equal(view.operations.filter(r=>r.type==='repay').length,2);
        assert.equal(view.operations.some(r=>'actor' in r || 'note' in r),false);
        assert.equal(view.series[0].period,'2026-12-20');
        assert.equal(view.series[0].amount,1000);
        const months=await dashboard('?view=statement&unit=month');
        assert.equal(months.series[0].period,'2026-12');
        assert.equal(await db.agentDeposit.count({where:{agentId}}),2);
      } finally {
        await db.agentDeposit.deleteMany({where:{agentId}});
        await db.activityLog.deleteMany({where:{userId:key,action:'AGENT_BALANCE_ADJUSTED'}});
      }
    });
    await t.test('print and dashboard follow changes to the assigned NAS', async()=>{
      const {currentPrintStock} = require('@/server/services/voucher-print-stock');
      const stock = router => currentPrintStock({agentId},router,[key+'waiting']);
      assert.equal((await stock(null))[0].id,key+'waiting');
      await assert.rejects(stock(away), {code:'FORBIDDEN'});
      for (const data of [{isActive:false},{isActive:true,authMode:'local'}]) {
        await db.router.update({where:{id:routerId},data});
        assert.equal((await dashboard()).pagination.total,0);
        await assert.rejects(stock(null), {code:'CONFLICT'});
      }
      await db.router.update({where:{id:routerId},data:{authMode:'radius'}});
      await db.agent.update({where:{id:agentId},data:{routerId:away}});
      await assert.rejects(stock(null), {code:'CONFLICT'});
      assert.deepEqual((await dashboard()).vouchers.map(v=>v.id),[key+'away']);
      await db.agent.update({where:{id:agentId},data:{routerId:null}});
      const empty=await dashboard('?routerId='+routerId);
      assert.deepEqual(empty.vouchers,[]);
      assert.equal(empty.stats.generated,0);
      assert.equal(empty.stats.allTime.count,0);
      await assert.rejects(stock(routerId), {code:'FORBIDDEN'});
    });
    await t.test('deletion preserves cards, deposits and balances, even after reassignment',async()=>{
      const {agentRepository} = require('@/server/db/repositories/agent.repository');
      const remove = (id,router) => agentRepository.deleteUnused(id,router).then(r=>r.count);
      assert.equal(await remove(agentId,null),0);
      const id = key+'unused';
      await db.agent.create({data:{id,name:id,phone:id,routerId,balance:1}});
      try {
        assert.equal(await remove(id,routerId),0);
        await db.agent.update({where:{id},data:{balance:0}});
        assert.equal(await remove(id,away),0);
        await db.agentDeposit.create({data:{id,agentId:id,amount:1}});
        assert.equal(await remove(id,routerId),0);
        assert.equal(await db.agentDeposit.count({where:{agentId:id}}),1);
        await db.agentDeposit.delete({where:{id}});
        assert.equal(await remove(id,routerId),1);
      } finally {
        await db.agent.deleteMany({where:{id}});
      }
    });
  } finally {
    await db.hotspotVoucher.deleteMany({where:{profileId}});
    await db.agent.deleteMany({where:{id:{in:[agentId,other]}}});
    await db.hotspotProfile.deleteMany({where:{id:profileId}});
    await db.router.deleteMany({where:{id:{in:[routerId,away]}}});
    await db.$disconnect();
  }
});
