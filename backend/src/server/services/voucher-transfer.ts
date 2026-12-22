import { commissionRows } from '../finance/agent-accrual';
import { transferPrefix } from '../finance/agent-recovery';
import { allocateCommission } from '../finance/distribution-terms';
import { distributionAccess, parentSelection, tree } from '@/server/auth/agent-distribution';
import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/server/db/client';
import { hotspotVoucherGroup } from '@/lib/hotspot-speed';
import { snapshotVoucherPrices } from '@/server/finance/historical-pricing';
import { attributes, unlinkedRows, voucherInputError } from './voucher-deletion';
import { syncVoucherToRadius } from './radius/hotspot-sync.service';

type Assignment = {
  agentId: string; routerId: string; profileId: string; quantity: number; batchCode: string;
};

// Review the allocation before any stock is generated. The client receives no balance
// or hierarchy data. The same terms are checked again in the issuance transaction.
export async function quoteAssignment(tx: Prisma.TransactionClient, input: Assignment, actor: string) {
  const {agentId, routerId, profileId, quantity, batchCode} = input;
  if (!actor || !agentId || !routerId || !profileId || !batchCode ||
      !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 500)
    throw voucherInputError('حدّد الراوتر والموزع والباقة وكمية من 1 إلى 500 كرت للتخصيص المباشر.');
  const agent = await tx.agent.findFirst({ where: { id:agentId, routerId, isActive:true },
    select: { ...parentSelection, ...tree, accrualPoint:true, balance:true, minBalance:true } });
  const rule = agent && distributionAccess(agent);
  const profile = await tx.hotspotProfile.findFirst({where:{id:profileId, isActive:true, agentAccess:true}});
  if (!agent || !rule?.active || !profile || (rule.profileIds && !rule.profileIds.includes(profileId)) ||
      !await tx.router.findFirst({where:{id:routerId,isActive:true,authMode:'radius'},select:{id:true}}))
    throw voucherInputError('تعذّر تخصيص الباقة لهذا الموزع في الشبكة المحددة.');
  const {snapshotSellingPrice:sale, snapshotResellerFee:fee, snapshotCostPrice:cost} = snapshotVoucherPrices(profile);
  if (cost < 0 || fee < 0 || cost + fee !== sale) throw voucherInputError('راجع سعر الباقة وعمولتها قبل التخصيص.');
  const charge = agent.accrualPoint === 'ASSIGNMENT' ? quantity * cost : null;
  if (charge !== null && agent.balance - charge < Math.max(0, agent.minBalance))
    throw voucherInputError('رصيد الموزع لا يغطي صافي التخصيص.');
  const {balance: _balance, ...terms} = agent;
  const snapshot = createHash('sha256').update(JSON.stringify([
    actor, batchCode, quantity, routerId, profileId, terms, profile.updatedAt, sale, fee, cost,
  ])).digest('hex');
  return { snapshot, name:agent.name, gross:quantity*sale, commission:quantity*fee, net:quantity*cost, charge };
}

export async function assignIssuedStock(tx: Prisma.TransactionClient, ids: string[], input: Assignment,
  actor: string, expected: string) {
  const quote = await quoteAssignment(tx, input, actor);
  if (ids.length !== input.quantity || expected !== quote.snapshot)
    throw voucherInputError('تغيّرت شروط التخصيص. راجع الباقة والموزع مجددًا.', 'CONFLICT');
  return transferInTransaction(tx, ids, {agentId: input.agentId},
    {routerId:input.routerId, profileId:input.profileId, batchCode:input.batchCode, agentId:null},
    actor, false, {charge:quote.charge});
}

export async function transferStock(ids: string[], changes: Record<string, unknown>, scope: Record<string, unknown>,
  actor: string, preview: boolean, expected?: string) {
  return prisma.$transaction(tx => transferInTransaction(tx, ids, changes, scope, actor, preview, typeof expected === 'string' ? expected : undefined),
    {isolationLevel:'Serializable',timeout:60000});
}

async function transferInTransaction(tx: Prisma.TransactionClient, ids: string[], changes: Record<string, unknown>,
  scope: Record<string, unknown>, actor: string, preview: boolean, expected?: string | {charge:number|null}) {
  const invalid = (message: string) => voucherInputError(message, 'CONFLICT');
  if (!ids.length || ids.length > 500 || new Set(ids).size !== ids.length ||
      ids.some(id => typeof id !== 'string' || !id.trim()) ||
      Object.entries(changes).some(([key,x]) => key==='extraRouterIds'
        ? !Array.isArray(x) || x.length>32 || x.some(id=>typeof id!=='string'||!id.trim())
        : x !== null && (typeof x !== 'string' || !x.trim()))) {
    throw voucherInputError('حدّد حتى 500 كرت مختلف من الصفحة الحالية.');
  }
  const where = { id: { in: ids }, ...scope, status: 'WAITING' as const, pausedAt: null, soldAt:null, cancelledAt:null,
    OR: [{expiresAt:null},{expiresAt:{gt:new Date()}}] };
  const stock = await tx.hotspotVoucher.findMany({ where, select: { ...attributes, profile: { select: {name:true, isActive:true, agentAccess:true} }, snapshotSellingPrice:true,snapshotCostPrice:true,snapshotResellerFee:true,settlementPoint:true }, orderBy: {id:'asc'} });
  if (stock.length !== ids.length || (await unlinkedRows(tx, stock)).length !== stock.length)
    throw invalid('النقل متاح للمخزون غير المستخدم وغير المباع داخل نطاقك فقط.');
  const names = stock.map(v=>v.code);
  if (await tx.radcheck.count({where:{username:{in:names},attribute:'Auth-Type',value:'Reject'}}) ||
      await tx.pppoeUser.count({where:{username:{in:names}}})) throw invalid('الاختيار يتضمن كرتًا موقوفًا أو اسمًا مشتركًا.');
  const target = typeof changes.profileId === 'string' ? await tx.hotspotProfile.findUnique({where:{id:changes.profileId}}) : null;
  if (changes.profileId && !target?.isActive) throw invalid('الباقة الجديدة موقوفة أو غير موجودة.');
  const nextRouter = changes.routerId as string | null | undefined;
  const nextAgent = changes.agentId as string | null | undefined;
  if (nextRouter && !await tx.router.findFirst({where:{id:nextRouter,isActive:true,authMode:'radius'}}))
    throw invalid('حدّد راوتر RADIUS نشطًا.');
  const extra = changes.extraRouterIds as string[] | undefined;
  if (extra && (!nextRouter || stock.some(v=>nextAgent===undefined ? v.agentId : nextAgent) ||
      await tx.router.count({where:{id:{in:extra},isActive:true,authMode:'radius'}})!==extra.length))
    throw invalid('راجع نشاط الراوترات. لا يتاح النطاق الإضافي للمخزون المخصص لموزع.');
  const agentIds = [...new Set(stock.map(v=>nextAgent === undefined ? v.agentId : nextAgent).filter((id): id is string=>!!id))];
  const agents = await tx.agent.findMany({where:{id:{in:agentIds},isActive:true},select:{...parentSelection,...tree,accrualPoint:true,balance:true,minBalance:true}});
  const rules = new Map(agents.map(a=>[a.id,distributionAccess(a)]));
  const activeNetworks = agentIds.length ? new Set((await tx.router.findMany({
    where:{id:{in:agents.flatMap(a=>a.routerId ? [a.routerId] : [])},isActive:true,authMode:'radius'},select:{id:true},
  })).map(r=>r.id)) : new Set<string>();
  for (const v of stock) {
    const agent = nextAgent === undefined ? v.agentId : nextAgent;
    const router = nextRouter === undefined ? v.routerId : nextRouter;
    const profile = target ?? v.profile;
    const rule = agent ? rules.get(agent) : null;
    if (agent && (!rule?.active || (rule.profileIds && !rule.profileIds.includes(target?.id ?? v.profileId)) || !router || !activeNetworks.has(router) || !agents.some(a=>a.id===agent && a.routerId===router) ||
        !profile.isActive || !profile.agentAccess))
      throw invalid('ارتباط الوكيل لا يطابق الشبكة أو صلاحيات الباقة.');
  }
  const moving = target ? stock.filter(v=>v.profileId!==target.id) : [];
  const batches = [...new Set(stock.map(v=>v.batchCode).filter((x): x is string=>!!x))];
  const issues = await tx.voucherIssueBatch.findMany({where:{batchCode:{in:batches}},select:{batchCode:true,issued:true,total:true,printCount:true}});
  if (issues.some(b=>b.issued!==b.total || b.printCount>0))
    throw invalid('تضم القائمة دفعة غير مكتملة أو سبق تجهيز ملفها. راجع المخزون قبل النقل.');
  const recipient = agents.find(a=>a.id===nextAgent && a.accrualPoint==='ASSIGNMENT');
  const assigned = recipient ? stock.filter(v=>v.agentId!==recipient.id) : [];
  let charge = 0;
  const now = new Date();
  const commissions = assigned.flatMap(v=>{
    const prices=target && v.profileId!==target.id ? snapshotVoucherPrices(target) : v;
    const cost=prices.snapshotCostPrice, fee=prices.snapshotResellerFee;
    if (!recipient || v.settlementPoint || cost==null || fee==null || fee<0 || cost<0 ||
        cost+fee!==prices.snapshotSellingPrice) throw invalid('راجع أسعار الكروت قبل التخصيص المالي.');
    charge+=cost;
    return commissionRows(recipient,v,target?.name ?? v.profile.name,fee,false,now);
  });
  if (recipient && assigned.length && recipient.balance-charge < Math.max(0,recipient.minBalance))
    throw invalid('رصيد الوكيل لا يغطي صافي التخصيص.');
  const snapshot = createHash('sha256').update(JSON.stringify([actor,changes,target?.updatedAt,stock,agents.sort((a,b)=>a.id.localeCompare(b.id))])).digest('hex');
  const summary = {snapshot, charge:assigned.length?charge:null, count:stock.length, moving:moving.length, price:target?.sellingPrice ?? null};
  if (preview) return summary;
  if (typeof expected === 'object' ? expected.charge !== summary.charge : expected !== snapshot) throw invalid('تغيّرت معاينة النقل. راجع الاختيار من جديد.');
  if (target) {
    for (const v of moving) {
      const memberships = await tx.radusergroup.findMany({where:{username:v.code},take:2});
      const old = memberships[0];
      const group = hotspotVoucherGroup(target.name,v.code);
      if (group.length>64 || memberships.length!==1 || old.nas_identifier!==null ||
          !old.groupname.startsWith('hotspot-') || !old.groupname.endsWith('-'+v.code)) throw invalid('تعذر التحقق من مجموعة الكرت.');
      const groups = {groupname:{in:[old.groupname,group]}};
      if (await tx.radusergroup.count({where:groups})!==1 || await tx.radgroupcheck.count({where:groups}) ||
          (group!==old.groupname && await tx.radgroupreply.count({where:{groupname:group}})))
        throw invalid('تعذر نقل مجموعة مشتركة أو مستخدمة.');
      await tx.radusergroup.delete({where:{id:old.id}});
      await tx.radgroupreply.deleteMany({where:{groupname:old.groupname}});
      await tx.hotspotVoucher.update({where:{id:v.id},data:{profileId:target.id,...snapshotVoucherPrices(target)}});
      await syncVoucherToRadius(v.id,undefined,undefined,undefined,tx);
    }
  }
  // Moving ownership or assigning a distributor must never carry hidden grants.
  const reset=stock.filter(v=>extra!==undefined || (nextRouter!==undefined && v.routerId!==nextRouter) || nextAgent).map(v=>v.id);
  if (reset.length) await tx.voucherRadiusGrant.deleteMany({where:{voucherId:{in:reset}}});
  if (extra?.length && nextRouter) {
    const data=ids.flatMap(voucherId=>extra.map(routerId=>({voucherId,ownerId:nextRouter,routerId})));
    if ((await tx.voucherRadiusGrant.createMany({data})).count!==data.length) throw invalid('تعذّر تأكيد النطاق.');
  }
  const {extraRouterIds: _grants, ...fields}=changes;
  const result = await tx.hotspotVoucher.updateMany({where,data:fields as Prisma.hotspotVoucherUncheckedUpdateManyInput});
  if (result.count!==stock.length) throw invalid('لم يكتمل النقل. أُلغي التعديل.');
  if (assigned.length && recipient) {
    const debit=await tx.agent.updateMany({where:{id:recipient.id,balance:recipient.balance,isActive:true,
      accrualPoint:'ASSIGNMENT',routerId:recipient.routerId},data:{balance:{decrement:charge}}});
    if (debit.count!==1) throw invalid('تغيّر رصيد التخصيص.');
    const booked=await tx.hotspotVoucher.updateMany({
      where:{id:{in:assigned.map(v=>v.id)},agentId:recipient.id,settlementPoint:null},
      data:{settlementPoint:'ASSIGNMENT',fundingSource:'WALLET',settledAt:now},
    });
    if (booked.count!==assigned.length) throw invalid('تغيّر تخصيص المخزون.');
    await tx.agentSale.createMany({data:commissions});
    for (const beneficiary of [recipient,recipient.parentAgent,recipient.parentAgent?.parentAgent]) {
      if (!beneficiary) continue;
      const rows=commissions.filter(c=>c.agentId===beneficiary.id);
      if (!rows.length) continue;
      await tx.activityLog.create({data:{
        id:'allocation_'+snapshot+'_'+(beneficiary===recipient?'self':beneficiary===recipient.parentAgent?'parent':'root'),
        userId:beneficiary.id,userRole:'AGENT',username:beneficiary.name,module:'agent',
        action:'AGENT_ACCRUED',description:'تخصيص مخزون مع استحقاق فوري',
        metadata:JSON.stringify({actor,routerId:recipient.routerId,batchCode:'ALLOC-'+snapshot.slice(0,12),
          event:'ASSIGNMENT',quantity:assigned.length,amount:rows.reduce((sum,row)=>sum+row.amount,0),
          ...(beneficiary===recipient && {cost:charge,balance:recipient.balance-charge})}),
      }});
    }
  }
  const transfers = stock.flatMap(v => {
    const agentId = nextAgent === undefined ? v.agentId : nextAgent;
    const routerId = nextRouter === undefined ? v.routerId : nextRouter;
    const profileId = target?.id ?? v.profileId;
    if (extra===undefined && agentId === v.agentId && routerId === v.routerId && profileId === v.profileId) return [];
    // Persist today's recipients and integer amounts for a later first login.
    // Changes to the hierarchy must not reprice an already transferred card.
    const owner = agents.find(a=>a.id===agentId);
    const fee = target && target.id!==v.profileId ? target.resellerFee : v.snapshotResellerFee;
    const terms = owner && fee != null && fee >= 0 ? {
      agentId:owner.id, parentId:owner.parentAgent?.id, principalId:owner.parentAgent?.parentAgent?.id,
      split:allocateCommission(owner,fee), profileName:target?.name ?? v.profile.name,
    } : null;
    return [{
      id: transferPrefix(v.id) + crypto.randomUUID(), userId: actor, username: actor, module: 'voucher',
      action: 'VOUCHER_STOCK_TRANSFER', description: 'تغيير تخصيص كرت غير مستخدم',
      metadata: JSON.stringify({
        voucherId: v.id, batchCode: v.batchCode, terms,
        from: { agentId: v.agentId, routerId: v.routerId, profileId: v.profileId },
        to: { agentId, routerId, profileId, extraRouterIds:extra },
      }),
    }];
  });
  if (transfers.length) await tx.activityLog.createMany({ data: transfers });
  if (moving.length) {
    for (const b of issues.filter(b=>moving.some(v=>v.batchCode===b.batchCode))) {
      const prior = await tx.voucherIssueBatch.findUniqueOrThrow({where:{batchCode:b.batchCode}});
      await tx.voucherIssueBatch.update({where:{batchCode:b.batchCode},data:{
        profileSnapshot:JSON.stringify({...JSON.parse(prior.profileSnapshot),transferred:true}),
      }});
    }
  }
  return summary;
}
