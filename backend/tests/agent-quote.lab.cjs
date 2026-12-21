// From backend/: node --conditions=react-server --import tsx --test tests/agent-quote.lab.cjs
// Isolated MariaDB. Only replace the request identity and outgoing notifications.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const ts = require('typescript');
const {PrismaClient} = require('@prisma/client');

test('M15 | one reviewed agent quote, charge and batch', async t => {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(process.env.V24_DISPOSABLE_DB, 'yes');
  assert.equal(url.host, '127.0.0.1:3306');
  assert.equal(url.pathname, '/phase2_agent');
  assert.equal(url.search, '');
  const db = globalThis.prisma = new PrismaClient();
  const key = 'q'+crypto.randomUUID().slice(0,8);
  const profileId = key+'p', agentId = key+'a', routerId = key+'r';
  let fail = false, notices = 0, adminNotices = 0, rejectPush = false;
  const client = db.$extends({query:{activityLog:{async create({query, args}) {
    const row = await query(args);
    if (fail) throw Error('Injected receipt failure');
    return row;
  }}}});
  const stubs = {
    'next/server':{NextResponse:Response},
    '@/server/db/client':{prisma:client},
    '@/server/middleware/agent-auth':{requireAgentAuth:()=>({authorized:true, agentId})},
    '@/server/services/agent-notification.service':{createAgentNotificationAndPush:async(_,msg)=>{
      if (msg.type === 'voucher_generated') notices++;
      if (rejectPush) throw Error('test-provider-private-details');
    }},
    '@/server/services/notifications/admin-notification.service':{createAdminNotification:async()=>{adminNotices++;}},
  };
  const source = readFileSync('src/app/api/agent/generate-voucher/route.ts','utf8');
  const js = ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  const api = {};
  new Function('exports','require',js)(api,k=>stubs[k] ?? require(k));
  const historySource = readFileSync('src/app/api/agent/voucher-batches/route.ts','utf8');
  const history = {};
  new Function('exports','require',ts.transpileModule(historySource,{
    compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS},
  }).outputText)(history,k=>stubs[k] ?? require(k));
  const batches = (query='')=>history.GET(new Request('http://localhost/api/agent/voucher-batches'+query));
  const get = (qty = 10)=>api.GET(new Request(`http://localhost/api/agent/generate-voucher?profileId=${profileId}&quantity=${qty}`));
  const read = async()=>{
    const response = await get();
    assert.equal(response.status,200);
    assert.match(response.headers.get('cache-control'),/no-store/);
    return (await response.json()).quote;
  };
  const send = (quote, options={})=>api.POST({json:async()=>({
    agentId, profileId, quantity:10, quote, codeLength:18, prefix:key, ...options,
  })});
  const setAgent = data=>db.agent.update({where:{id:agentId},data});
  const setProfile = data=>db.hotspotProfile.update({where:{id:profileId},data});
  const state = async()=>[
    (await db.agent.findUniqueOrThrow({where:{id:agentId}})).balance,
    await db.hotspotVoucher.count({where:{agentId}}),
    await db.agentSale.count({where:{agentId}}),
    await db.radusergroup.count({where:{username:{startsWith:key}}}),
    await db.radcheck.count({where:{username:{startsWith:key}}}),
    await db.activityLog.count({where:{username:key,action:'AGENT_GENERATE_VOUCHER'}}),
  ];
  const empty=[1700,0,0,0,0,0];
  try {
    await db.router.create({data:{
      id:routerId, name:key, nasname:'192.0.2.1', ipAddress:'192.0.2.1', shortname:key, secret:crypto.randomUUID(),
    }});
    await db.agent.create({data:{id:agentId,name:key,phone:key,routerId,balance:1700,minBalance:300}});
    await db.hotspotProfile.create({data:{
      id:profileId, name:key, costPrice:150, sellingPrice:200, resellerFee:50,
      speed:'1M/1M',validityValue:1,validityUnit:'DAYS',usageQuota:1500000000n,
    }});
    await t.test('10 × 150 from 1700, floor 300 shows 100 shortfall and blocks all writes',async()=>{
      const q=await read();
      assert.deepEqual([q.sellingPrice,q.costPrice,q.margin,q.totalCost,q.remaining,q.minBalance,q.deficit,q.eligible],
        [200,150,50,1500,200,300,100,false]);
      assert.equal((await send(q)).status,409);
      assert.equal((await send(undefined)).status,409);
      assert.equal((await send({...q,eligible:true,minBalance:0})).status,409);
      assert.deepEqual(await state(),empty);
    });
    await t.test('invalid quantity, unavailable profile, changed price or changed minimum require a fresh quote',async()=>{
      assert.equal((await get(501)).status,422);
      await setAgent({minBalance:0});
      const q=await read();
      await setAgent({minBalance:1});
      assert.equal((await send(q)).status,409);
      await setAgent({minBalance:0});
      await setProfile({costPrice:160,sellingPrice:210});
      assert.equal((await send(q)).status,409);
      await setProfile({isActive:false});
      assert.equal((await get()).status,403);
      assert.equal((await send(q)).status,403);
      await setProfile({costPrice:150,sellingPrice:200,isActive:true});
      assert.deepEqual(await state(),empty);
    });
    const quote=await read();
    await t.test('failure after posting the receipt rolls back debit, sales, cards and RADIUS together',async()=>{
      fail=true;
      assert.equal((await send(quote)).status,500);
      fail=false;
      assert.deepEqual(await state(),empty);
      assert.equal(notices,0);
    });
    const otherQuote = await read();
    let original;
    await t.test('parallel retries produce 10 cards, one charge of 1500 and balance 200',async()=>{
      const replies=await Promise.all([send(quote),send(quote),send(quote)]);
      assert.deepEqual(replies.map(r=>r.status),[200,200,200]);
      const bodies=await Promise.all(replies.map(r=>r.json()));
      original=bodies.find(b=>!b.replayed);
      assert.equal(bodies.filter(b=>!b.replayed).length,1);
      assert.equal(original.newBalance,200);
      assert.equal(original.cost,1500);
      assert.deepEqual(original.quote,quote);
      assert.equal(new Set(bodies.map(b=>b.batchCode)).size,1);
      assert.equal(new Set(bodies.flatMap(b=>b.vouchers.map(v=>v.id))).size,10);
      assert.equal((await send(otherQuote)).status,409);
      assert.equal((await send(quote,{codeLength:17})).status,409);
      assert.deepEqual(await state(),[200,10,10,10,10,1]);
      assert.equal(notices,1);
    });
    await t.test('read-only recovery preserves creator and excludes unavailable stock',async()=>{
      const before = await state();
      const query = '?batchCode='+original.batchCode;
      const receipt = await db.activityLog.findUniqueOrThrow({where:{id:'agent_issue_'+quote.id}});
      assert.equal(receipt.userId,agentId);
      assert.deepEqual(JSON.parse(receipt.metadata).voucherIds.sort(),original.vouchers.map(v=>v.id).sort());
      assert.equal((await send(quote,{agentId:'unrelated'})).status,409);
      const list = await batches();
      assert.match(list.headers.get('cache-control'), /no-store/);
      const body = await list.json();
      assert.equal(body.batches.length,1);
      assert.equal(body.batches[0].totalCommission,500);
      assert.equal(body.batches[0].creatorName,key);
      assert.ok(!JSON.stringify(body).includes(original.vouchers[0].code));
      assert.equal((await batches('?page=0')).status,400);
      assert.equal((await batches('?batchCode=AGENT-'+crypto.randomUUID())).status,404);
      const detail = await (await batches(query)).json();
      assert.equal(detail.vouchers.length,10);
      assert.ok(detail.vouchers.every(v=>!('password' in v)));
      const first=original.vouchers[0].id;
      for (const change of [{agentId:null},{agentId,pausedAt:new Date()}]) {
        await db.hotspotVoucher.update({where:{id:first},data:change});
        const remaining = await (await batches(query)).json();
        assert.equal(remaining.vouchers.length,9);
        assert.ok(!remaining.vouchers.some(v=>v.id===first));
        assert.equal((await send(quote)).status,409);
      }
      await db.hotspotVoucher.update({where:{id:first},data:{pausedAt:null}});
      const auth = stubs['@/server/middleware/agent-auth'];
      const originalAuth = auth.requireAgentAuth;
      try {
        auth.requireAgentAuth=()=>({authorized:true,agentId:key+'other'});
        assert.equal((await batches(query)).status,404);
        assert.deepEqual((await (await batches()).json()).batches,[]);
      } finally { auth.requireAgentAuth=originalAuth; }
      assert.deepEqual(await state(),before);
    });
    await t.test('replay after repricing and balance replenishment preserves issued amounts, then blocks changed stock',async()=>{
      await setAgent({balance:1700});
      await setProfile({costPrice:250,sellingPrice:300});
      const replay=await (await send(quote)).json();
      assert.equal(replay.replayed,true);
      assert.equal(replay.batchCode,original.batchCode);
      assert.equal(replay.profile.sellingPrice,200);
      assert.equal(replay.profile.costPrice,150);
      assert.ok(replay.vouchers.every(v=>v.snapshotSellingPrice===200 && v.snapshotCostPrice===150));
      await db.hotspotVoucher.update({where:{id:original.vouchers[0].id},data:{status:'ACTIVE'}});
      assert.equal((await send(quote)).status,409);
      assert.deepEqual(await state(),[1700,10,10,10,10,1]);
      assert.equal(notices,1);
    });
    await t.test('500 numeric cards, exact minimum and bounded collision replacement',async()=>{
      await setAgent({balance:125300,minBalance:300});
      const quote=(await (await get(500)).json()).quote;
      assert.equal(quote.eligible,true);
      const shortage=await send(quote,{quantity:500,codeLength:key.length+1,codeType:'numeric'});
      assert.equal(shortage.status,400);
      assert.deepEqual(await state(),[125300,10,10,10,10,1]);
      const reply=await send(quote,{quantity:500,codeLength:key.length+4,codeType:'numeric'});
      assert.equal(reply.status,200);
      const data=await reply.json();
      assert.equal(new Set(data.vouchers.map(v=>v.code)).size,500);
      assert.equal(data.newBalance,300);
      assert.deepEqual(await state(),[300,510,510,510,510,2]);
    });
    await t.test('independent agents can issue concurrently without crossing balances or receipts',async()=>{
      await setAgent({balance:1700,minBalance:0});
      const secondId=key+'second';
      const secondApi={};
      const secondDeps={...stubs,
        '@/server/middleware/agent-auth':{requireAgentAuth:()=>({authorized:true,agentId:secondId})},
      };
      new Function('exports','require',js)(secondApi,k=>secondDeps[k] ?? require(k));
      await db.agent.create({data:{id:secondId,name:secondId,phone:secondId,routerId,balance:250}});
      try {
        const url='http://localhost/api/agent/generate-voucher?profileId='+profileId+'&quantity=1';
        const secondQuote=(await (await secondApi.GET(new Request(url))).json()).quote;
        const firstQuote=(await (await get(1)).json()).quote;
        const secondPost=()=>secondApi.POST({json:async()=>({
          agentId:secondId,profileId,quantity:1,quote:secondQuote,codeLength:18,prefix:key,
        })});
        assert.equal((await send(secondQuote,{agentId:secondId,quantity:1})).status,409);
        const [first,second,again]=await Promise.all([send(firstQuote,{quantity:1}),secondPost(),secondPost()]);
        assert.deepEqual([first.status,second.status,again.status],[200,200,200]);
        const [a,b,c]=await Promise.all([first.json(),second.json(),again.json()]);
        assert.notEqual(a.vouchers[0].code,b.vouchers[0].code);
        assert.equal(b.vouchers[0].id,c.vouchers[0].id);
        assert.equal(b.vouchers[0].agentId,secondId);
        assert.equal(a.newBalance,1450);
        assert.equal(b.newBalance,0);
        assert.equal(await db.agentSale.count({where:{agentId:secondId}}),1);
        assert.equal((await batches('?batchCode='+b.batchCode)).status,404);
      } finally {
        await db.hotspotVoucher.deleteMany({where:{agentId:secondId}});
        await db.agentSale.deleteMany({where:{agentId:secondId}});
        await db.activityLog.deleteMany({where:{userId:secondId}});
        await db.agent.deleteMany({where:{id:secondId}});
      }
    });
    await t.test('distributor inherits suspension, issues against own wallet and respects both caps',async()=>{
      const parent=key+'principal';
      const template=await db.voucherTemplate.create({data:{id:key,name:key,htmlTemplate:'{{username}}'}});
      await setProfile({voucherTemplateId:key});
      await db.agent.create({data:{id:parent,phone:parent,name:parent,routerId,balance:5000}});
      try {
        await setAgent({parentAgentId:parent,balance:1000,dailyIssueLimit:512,monthlyIssueLimit:513});
        assert.equal((await get(2)).status,409);
        const offer=(await (await get(1)).json()).quote;
        const post=()=>send(offer,{quantity:1});
        await db.agent.update({where:{id:parent},data:{canIssue:false}});
        assert.equal((await post()).status,403);
        await db.agent.update({where:{id:parent},data:{canIssue:true,isActive:false}});
        assert.equal((await post()).status,403);
        await db.agent.update({where:{id:parent},data:{isActive:true}});
        const issued=await (await post()).json();
        assert.equal(issued.newBalance,750);
        assert.equal((await post()).status,200);
        assert.equal((await get(1)).status,409);
        await setAgent({dailyIssueLimit:null});
        assert.equal((await get(2)).status,409);
        const log=await db.activityLog.findUniqueOrThrow({where:{id:'agent_issue_'+offer.id}});
        const info=JSON.parse(log.metadata);
        assert.deepEqual(info.issuanceTemplate,{id:key,version:template.updatedAt.toISOString()});
        assert.equal(info.principal.id,parent);
        assert.equal(info.distributor.id,agentId);
        assert.equal(info.creator.role,'DISTRIBUTOR');
        assert.equal((await db.agent.findUniqueOrThrow({where:{id:parent}})).balance,5000);
      } finally {
        await setProfile({voucherTemplateId:null});
        await db.voucherTemplate.delete({where:{id:key}});
        await setAgent({parentAgentId:null});
        await db.agent.deleteMany({where:{id:parent}});
      }
    });
    await t.test('cash receipt survives retry and activation without another debit or ledger entry',async()=>{
      const {registerCashSale}=require('@/server/finance/agent-cash-sale');
      const {activateVoucher}=require('@/server/services/radius/voucher-activation');
      const card=original.vouchers[2];
      const sell=(price=200)=>registerCashSale(db,agentId,card.id,price);
      const reference='cash-'+card.id;
      const before=await state();
      const categories=[
        {id:'cat-income-hotspot',type:'INCOME',name:key+'income'},
        {id:'cat-expense-komisi',type:'EXPENSE',name:key+'commission'},
      ];
      try {
        await assert.rejects(sell(),{status:403});
        await setAgent({canSell:true});
        await assert.rejects(sell(201),{status:409});
        await db.transactionCategory.createMany({data:categories,skipDuplicates:true});
        const replies=await Promise.all([sell(),sell(),sell()]);
        assert.equal(replies.filter(x=>!x.replayed).length,1);
        const sold=await db.hotspotVoucher.findUniqueOrThrow({where:{id:card.id}});
        assert.equal(sold.status,'SOLD');
        assert.ok(sold.soldAt);
        assert.equal(sold.firstLoginAt,null);
        assert.equal(await activateVoucher(db,card.code,new Date()),'activated');
        assert.equal((await sell()).replayed,true);
        const rows=await db.transaction.findMany({where:{reference:{in:[
          reference,'VOUCHER-'+card.code,'COMMISSION-'+card.code,
        ]}}});
        assert.equal(rows.length,2);
        assert.equal(rows.find(r=>r.type==='INCOME').amount,200);
        assert.equal(rows.find(r=>r.type==='EXPENSE').amount,50);
        assert.deepEqual(await state(),before);
      } finally {
        await db.transaction.deleteMany({where:{reference:{in:[reference,'VOUCHER-'+card.code,'COMMISSION-'+card.code]}}});
        await db.transactionCategory.deleteMany({where:{name:{in:categories.map(c=>c.name)}}});
        await db.activityLog.deleteMany({where:{id:reference}});
      }
    });
    await t.test('credit cap serializes competing quotes and splits a single fee across three levels',async()=>{
      const main=key+'main',sub=key+'sub';
      const offer=async()=>api.GET(new Request(`http://localhost/api/agent/generate-voucher?profileId=${profileId}&quantity=1&payment=CREDIT`));
      assert.equal((await offer()).status,403);
      await db.agent.create({data:{id:main,name:main,phone:main,routerId}});
      await db.agent.create({data:{id:sub,name:sub,phone:sub,routerId,parentAgentId:main,parentShareBps:5000}});
      try {
        await setProfile({costPrice:160,sellingPrice:200,commissionBps:2000,resellerFee:40});
        await setAgent({balance:0,creditLimit:160,parentShareBps:2500,parentAgentId:sub,monthlyIssueLimit:null});
        await db.agent.update({where:{id:main},data:{allowedProfileIds:'[]'}});
        assert.equal((await offer()).status,403);
        await db.agent.update({where:{id:main},data:{allowedProfileIds:JSON.stringify([profileId])}});
        const a=(await (await offer()).json()).quote;
        const b=(await (await offer()).json()).quote;
        assert.deepEqual(a.allocation,{own:30,parent:5,principal:5});
        const submit=q=>send(q,{quantity:1});
        assert.equal((await submit({...a,credit:{...a.credit,limit:300}})).status,409);
        fail=true;
        assert.equal((await submit(a)).status,500);
        fail=false;
        const responses=await Promise.all([submit(a),submit(b)]);
        assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
        const receipt=await responses.find(r=>r.status===200).json();
        assert.equal((await (await submit(receipt.quote)).json()).replayed,true);
        assert.equal((await (await offer()).json()).quote.eligible,false);
        const account=await db.agent.findUniqueOrThrow({where:{id:agentId}});
        assert.equal(account.balance,0);
        assert.equal(account.creditUsed,160);
        assert.equal(receipt.quote.commissionBps,2000);
        const shares=await db.agentSale.findMany({where:{voucherCode:receipt.vouchers[0].code}});
        assert.deepEqual(Object.fromEntries(shares.map(s=>[s.agentId,s.amount])),{[agentId]:30,[sub]:5,[main]:5});
        assert.equal(receipt.vouchers[0].snapshotResellerFee,40);
      } finally {
        await setAgent({parentAgentId:null});
        await db.agentSale.deleteMany({where:{agentId:{in:[sub,main]}}});
        await db.agent.delete({where:{id:sub}});
        await db.agent.delete({where:{id:main}});
      }
    });
    await t.test('reserved credit and wallet settle once on the reviewed event, with unused reversal',async()=>{
      const {registerCashSale}=require('@/server/finance/agent-cash-sale');
      const {activateVoucher}=require('@/server/services/radius/voucher-activation');
      const {requestVoucherAccess}=require('@/server/services/agent-access-request');
      const {changeVoucherAccess}=require('@/server/services/voucher-access');
      const scope={userId:key,username:key,role:'ADMIN',isGlobal:true,isDenied:false,allowedRouterIds:null,allowedAreaId:null};
      const refs=[];
      const account=()=>db.agent.findUniqueOrThrow({where:{id:agentId}});
      const categoryNames=[key+'income',key+'commission'];
      await db.transactionCategory.createMany({data:[
        {id:'cat-income-hotspot',type:'INCOME',name:categoryNames[0]},
        {id:'cat-expense-komisi',type:'EXPENSE',name:categoryNames[1]},
      ],skipDuplicates:true});
      const offer=async()=>api.GET(new Request(`http://localhost/api/agent/generate-voucher?profileId=${profileId}&quantity=1&payment=CREDIT`));
      const issue=async q=>{
        const response=await send(q,{quantity:1});
        assert.equal(response.status,200);
        const card=(await response.json()).vouchers[0];
        refs.push('cash-'+card.id,'VOUCHER-'+card.code,'COMMISSION-'+card.code);
        return card;
      };
      try {
        await setAgent({creditLimit:320,creditUsed:160,accrualPoint:'ACTIVATION',minBalance:0,canSell:true,balance:480});
        const q=(await (await offer()).json()).quote;
        assert.equal(q.accrualPoint,'ACTIVATION');
        assert.equal((await send({...q,accrualPoint:'SALE'},{quantity:1})).status,409);
        const first=await issue(q);
        assert.equal((await account()).creditReserved,160);
        assert.equal((await account()).creditUsed,160);
        assert.equal((await (await offer()).json()).quote.eligible,false);
        await setAgent({accrualPoint:'SALE'});
        await registerCashSale(db,agentId,first.id,200);
        assert.equal((await account()).creditReserved,160);
        assert.equal(await db.transaction.count({where:{reference:'cash-'+first.id}}),1);
        assert.equal(await activateVoucher(db,first.code,new Date()),'activated');
        assert.equal(await activateVoucher(db,first.code,new Date()),'active');
        assert.equal(await db.transaction.count({where:{reference:'cash-'+first.id}}),2);
        assert.equal((await account()).creditReserved,0);
        assert.equal((await account()).creditUsed,320);
        const second=await issue((await (await get(1)).json()).quote);
        assert.equal((await account()).balanceReserved,160);
        await registerCashSale(db,agentId,second.id,200);
        assert.equal((await account()).balanceReserved,0);
        assert.equal((await account()).balance,320);
        const unused=await issue((await (await get(1)).json()).quote);
        const {id:requestId}=await requestVoucherAccess(agentId,unused.id,'stop',0);
        const cancel=cancelAmount=>changeVoucherAccess(scope,{id:unused.id,reason:'unused',action:'stop',
          revision:0,requestId,cancelAmount});
        await assert.rejects(cancel(161),{code:'CONFLICT'});
        assert.equal((await account()).balance,160);
        await cancel(160);
        await assert.rejects(cancel(160),{code:'CONFLICT'});
        assert.equal((await account()).balance,320);
        assert.equal((await account()).balanceReserved,0);
        assert.equal((await db.agentSale.findUniqueOrThrow({where:{id:'sale_'+unused.id}})).paymentStatus,'CANCELLED');
        await assert.rejects(changeVoucherAccess(scope,{id:unused.id,reason:'retry',action:'resume',revision:1}),{code:'CONFLICT'});
        assert.equal(await activateVoucher(db,unused.code,new Date()),'changed');
      } finally {
        await db.transaction.deleteMany({where:{reference:{in:refs}}});
        await db.transactionCategory.deleteMany({where:{name:{in:categoryNames}}});
        await db.activityLog.deleteMany({where:{userId:{in:[agentId,key]}}});
      }
    });
    await t.test('T02 and T04 | 10 percent credit, print recovery, cash and activation share a single receipt', async()=>{
      const {profileTerms}=require('@/server/finance/distribution-terms');
      const {registerCashSale}=require('@/server/finance/agent-cash-sale');
      const {activateVoucher}=require('@/server/services/radius/voucher-activation');
      const {directVoucherPrint}=require('@/server/services/voucher-print-direct');
      const {finishAgentPrint}=require('@/server/services/agent-print-attempt');
      const principal=key+'root', distributor=key+'dist', template=key+'arabic';
      const categoryNames=[key+'cash',key+'expense'];
      const account=async()=>{
        const a=await db.agent.findUniqueOrThrow({where:{id:agentId}});
        return [a.balance,a.creditUsed,a.creditReserved];
      };
      const quoteForCredit=async()=>{
        const res=await api.GET(new Request('http://localhost/api/agent/generate-voucher?payment=CREDIT&quantity=1&profileId='+profileId));
        assert.equal(res.status,200);
        return (await res.json()).quote;
      };
      const refs=[];
      try {
        for(const [id,parentAgentId,parentShareBps] of [[principal,null,0],[distributor,principal,5000]]) {
          await db.agent.create({data:{id,name:id,phone:id,routerId,parentAgentId,parentShareBps,canPrint:true,canSell:true}});
        }
        await db.transactionCategory.createMany({data:[
          {id:'cat-income-hotspot',type:'INCOME',name:categoryNames[0]},
          {id:'cat-expense-komisi',type:'EXPENSE',name:categoryNames[1]},
        ],skipDuplicates:true});
        await db.voucherTemplate.create({data:{id:template,name:template,
          htmlTemplate:'<div class="hr-voucher-card" dir="rtl">حضرموت {{price}} ر.ي {{username}} <div style="width:22mm;height:22mm">{{qr}}</div></div>'}});
        await setProfile({...profileTerms(1000,'10'),voucherTemplateId:template});
        await setAgent({parentAgentId:distributor,parentShareBps:3000,canSell:true,canPrint:true,
          creditUsed:0,creditLimit:900,balance:0,accrualPoint:'ACTIVATION'});
        const q=await quoteForCredit();
        assert.deepEqual([q.sellingPrice,q.commissionBps,q.resellerFee,q.totalCost,q.credit.after],[1000,1000,100,900,900]);
        assert.deepEqual(q.allocation,{own:70,parent:15,principal:15});
        const submit=quote=>send(quote,{quantity:1,voucherType:'different'});
        assert.equal((await submit({...q,commissionBps:1100})).status,409);
        const countBefore = [notices, adminNotices];
        rejectPush = true;
        const replies=await Promise.all([submit(q),submit(q)]);
        rejectPush = false;
        assert.deepEqual([notices,adminNotices],[countBefore[0]+1,countBefore[1]+1]);
        assert.deepEqual(replies.map(r=>r.status),[200,200]);
        const pair=await Promise.all(replies.map(r=>r.json()));
        assert.equal(pair.filter(r=>r.replayed).length,1);
        const {batchCode,vouchers:[card]}=pair[0];
        assert.equal(pair[1].vouchers[0].id,card.id);
        const cash='cash-'+card.id;
        refs.push(cash,'COMMISSION-'+card.code,'VOUCHER-'+card.code);
        const ledger=()=>db.transaction.findMany({where:{reference:{in:refs}},select:{amount:true,type:true}});
        const details=()=>db.hotspotVoucher.findUniqueOrThrow({where:{id:card.id}});
        const shares=()=>db.agentSale.findMany({where:{voucherCode:card.code}});
        const log=await db.activityLog.findUniqueOrThrow({where:{id:'agent_issue_'+q.id}});
        const meta=JSON.parse(log.metadata);
        assert.deepEqual([log.userId,meta.creator.role,meta.distributor.id,meta.principal.id,meta.issuanceTemplate.id],
          [agentId,'POS',distributor,principal,template]);
        assert.ok(!log.metadata.includes(card.code)&&!log.metadata.includes(card.password));
        assert.deepEqual(await account(),[0,0,900]);
        assert.equal((await quoteForCredit()).eligible,false);
        assert.equal((await shares()).filter(r=>r.paymentStatus==='RESERVED').length,3);
        assert.equal(await db.radcheck.count({where:{username:card.code}}),1);
        const ticket={codes:[card.code],voucherIds:[card.id],output:'thermal-raster'};
        const print=async paper=>{
          const response=await directVoucherPrint({...ticket,paper},{agentId});
          assert.equal(response.status,200);
          assert.match(response.headers.get('cache-control'),/no-store/);
          const result=await response.json();
          assert.ok(result.parts[0].includes('حضرموت 1000 ر.ي'));
          assert.ok(result.parts[0].includes('data:image/png;base64,'));
          if(process.env.V24_SCAN_QR==='yes') await require('./fixtures/thermal-scan.cjs')(result,paper,card);
          assert.equal((await directVoucherPrint({...ticket,output:'confirm-print',times:result.times},{agentId})).status,200);
          return result.attemptId;
        };
        const first=await print('58');
        assert.equal(await finishAgentPrint(distributor,first,'CONFIRMED'),false);
        assert.equal(await finishAgentPrint(agentId,first,'FAILED'),true);
        assert.equal((await details()).agentPrintCount,0);
        const recovered=await (await batches('?batchCode='+batchCode)).json();
        assert.equal(recovered.vouchers[0].id,card.id);
        assert.deepEqual([recovered.totalCost,recovered.totalCommission],[900,70]);
        // Repricing the profile and changing the hierarchy split cannot change this receipt.
        await setProfile(profileTerms(1200,'5'));
        await setAgent({parentShareBps:2000});
        const second=await print('80');
        assert.notEqual(second,first);
        for(let i=0;i<2;i++)assert.equal(await finishAgentPrint(agentId,second,'CONFIRMED'),true);
        assert.equal((await details()).agentPrintCount,1);
        assert.equal(await db.hotspotVoucher.count({where:{batchCode}}),1);
        assert.deepEqual(await account(),[0,0,900]);
        assert.deepEqual(await ledger(),[]);
        const sell=()=>registerCashSale(db,agentId,card.id,1000);
        const cashReceipts=await Promise.all([sell(),sell()]);
        assert.equal(cashReceipts.filter(r=>!r.replayed).length,1);
        assert.deepEqual(await account(),[0,0,900]);
        assert.deepEqual(await ledger(),[{type:'INCOME',amount:1000}]);
        const use=()=>activateVoucher(db,card.code,new Date());
        assert.deepEqual((await Promise.all([use(),use()])).sort(),['activated','active']);
        assert.equal((await sell()).replayed,true);
        assert.deepEqual(await account(),[0,900,0]);
        assert.equal((await ledger()).length,2);
        assert.equal((await ledger()).find(r=>r.type==='EXPENSE').amount,100);
        const booked=await shares();
        assert.equal(booked.length,3);
        assert.ok(booked.every(s=>s.paymentStatus==='UNPAID'));
        assert.deepEqual(Object.fromEntries(booked.map(s=>[s.agentId,s.amount])),{[agentId]:70,[distributor]:15,[principal]:15});
        assert.equal((await directVoucherPrint({...ticket,paper:'58'},{agentId})).status,409);
        assert.equal((await submit(q)).status,409);
        assert.equal(await db.hotspotVoucher.count({where:{batchCode}}),1);
      } finally {
        await setAgent({parentAgentId:null});
        await setProfile({voucherTemplateId:null});
        await db.voucherTemplate.deleteMany({where:{id:template}});
        await db.transaction.deleteMany({where:{reference:{in:refs}}});
        await db.transactionCategory.deleteMany({where:{name:{in:categoryNames}}});
        await db.activityLog.deleteMany({where:{userId:{in:[principal,distributor,agentId]}}});
        await db.agentSale.deleteMany({where:{agentId:{in:[principal,distributor]}}});
        for (const id of [distributor,principal]) await db.agent.deleteMany({where:{id}});
      }
    });
  } finally {
    await db.radgroupreply.deleteMany({where:{groupname:{startsWith:'hotspot-'+key+'-'+key}}});
    await db.radcheck.deleteMany({where:{username:{startsWith:key}}});
    await db.radusergroup.deleteMany({where:{username:{startsWith:key}}});
    await db.hotspotVoucher.deleteMany({where:{agentId}});
    await db.agentSale.deleteMany({where:{agentId}});
    await db.activityLog.deleteMany({where:{username:key,action:'AGENT_GENERATE_VOUCHER'}});
    await db.agent.deleteMany({where:{id:agentId}});
    await db.hotspotProfile.deleteMany({where:{id:profileId}});
    await db.router.deleteMany({where:{id:routerId}});
    await db.$disconnect();
  }
});
