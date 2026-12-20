import type { hotspotVoucher, Prisma } from '@prisma/client';
import { allocateCommission } from './distribution-terms';

export const delayed = (point?:string|null) => point === 'SALE' || point === 'ACTIVATION';
export const shareKeys = (id:string) => ['sale_'+id,'parent_'+id,'principal_'+id];

export function commissionRows(account:Parameters<typeof allocateCommission>[0], v:{id:string;code:string},
  profileName:string,fee:number,reserved:boolean,createdAt:Date) {
  return bookedShares(v, profileName, reserved, createdAt, {
    agentId: account.id,
    parentId: account.parentAgent?.id,
    principalId: account.parentAgent?.parentAgent?.id,
    split: allocateCommission(account,fee),
  });
}

export function bookedShares(v:{id:string;code:string}, profileName:string, reserved:boolean, createdAt:Date,
  terms: {agentId:string; parentId?:string; principalId?:string; split:ReturnType<typeof allocateCommission>}) {
  const {split} = terms;
  const common = {voucherCode:v.code,profileName,createdAt,paymentStatus:reserved?'RESERVED':'UNPAID'};
  return [
    {...common,id:'sale_'+v.id,agentId:terms.agentId,amount:split.own},
    ...(split.parent ? [{...common,id:'parent_'+v.id,agentId:terms.parentId!,amount:split.parent}] : []),
    ...(split.principal ? [{...common,id:'principal_'+v.id,agentId:terms.principalId!,amount:split.principal}] : []),
  ];
}

// Caller has claimed the sale / first login in this transaction. A first use
// without a separate cash receipt is also the system's sale event.
export async function accrueVoucher(tx:Prisma.TransactionClient, v:hotspotVoucher,
  event:'SALE'|'ACTIVATION', at:Date) {
  if (!delayed(v.settlementPoint) || v.settledAt || (event === 'SALE' && v.settlementPoint !== 'SALE')) return;
  const cost = v.snapshotCostPrice;
  const credit = v.fundingSource === 'CREDIT';
  const agentId = v.agentId;
  if (!agentId || !v.routerId || v.cancelledAt || cost == null || cost < 0 ||
      (!credit && v.fundingSource !== 'WALLET')) throw new Error('Invalid reservation');
  const settled = await tx.hotspotVoucher.updateMany({
    where:{id:v.id,settledAt:null,cancelledAt:null,agentId,routerId:v.routerId},
    data:{settledAt:at},
  });
  if (settled.count !== 1) throw new Error('Reservation changed');
  const update = await tx.agent.updateMany({
    where:{id:agentId,routerId:v.routerId,...(credit?{creditReserved:{gte:cost}}:{balanceReserved:{gte:cost}})},
    data:credit ? {creditReserved:{decrement:cost},creditUsed:{increment:cost}} : {balanceReserved:{decrement:cost}},
  });
  if (update.count !== 1) throw new Error('Missing reservation');
  const where = {id:{in:shareKeys(v.id)},voucherCode:v.code,paymentStatus:'RESERVED'};
  const shares = await tx.agentSale.findMany({where});
  const own = shares.find(s=>s.id==='sale_'+v.id && s.agentId===agentId);
  if (!own || shares.some(s=>s.paidAmount!==0 || s.amount<0) ||
      shares.reduce((sum,s)=>sum+s.amount,0)!==v.snapshotResellerFee) throw new Error('Invalid commission hold');
  const released = await tx.agentSale.updateMany({where,data:{paymentStatus:'UNPAID'}});
  if (released.count !== shares.length) throw new Error('Commission changed');
  for (const share of shares) {
    const recipient = await tx.agent.findUniqueOrThrow({where:{id:share.agentId},select:{name:true,creditUsed:true}});
    await tx.activityLog.create({data:{
      id:'accrue_'+share.id, userId:share.agentId,username:recipient.name,userRole:'AGENT',module:'agent',
      action:'AGENT_ACCRUED',description:'استحقاق قيمة الكرت وحصة العمولة',
      metadata:JSON.stringify({event,routerId:v.routerId,batchCode:v.batchCode,amount:share.amount,
        ...(share.id===own.id && {cost,credit,debt:recipient.creditUsed})}),
    }});
  }
}

// Called only after central approval, a fresh unused-stock check, and before
// the RADIUS ban is committed in the same serializable transaction.
export async function reverseUnused(tx:Prisma.TransactionClient,v:hotspotVoucher,requestId:string,
  actor:string,amount:unknown) {
  const conflict = () => Object.assign(new Error('لا يمكن عكس هذا الكرت تلقائيًا. راجع المالية.'),{code:'CONFLICT'});
  const agentId = v.agentId;
  const cost = v.snapshotCostPrice;
  const credit = v.fundingSource === 'CREDIT';
  if (!agentId || !v.routerId || !v.batchCode?.startsWith('AGENT-') || !v.settlementPoint ||
      v.status!=='WAITING' || v.soldAt || v.cancelledAt || v.firstLoginAt || v.orderId ||
      cost==null || cost<0 || amount!==cost || (!credit && v.fundingSource!=='WALLET')) throw conflict();
  const receipt=await tx.activityLog.findUnique({where:{id:'agent_issue_'+v.batchCode.slice(6)}});
  const terms=JSON.parse(receipt?.metadata ?? '{}');
  if (receipt?.action!=='AGENT_GENERATE_VOUCHER' || receipt.userId!==agentId ||
      !terms.voucherIds?.includes(v.id) || terms.quote?.routerId!==v.routerId ||
      terms.quote.profileId!==v.profileId || terms.quote.costPrice!==cost ||
      !!terms.quote.credit!==credit || (terms.quote.accrualPoint ?? 'ISSUE')!==v.settlementPoint) throw conflict();
  const account=await tx.agent.findUniqueOrThrow({where:{id:agentId}});
  const reserved=!v.settledAt;
  // A later payment cannot safely be attributed to one particular issued
  // credit card. Leave those cases for manual reconciliation.
  if (credit && !reserved) {
    const payments=await tx.$queryRaw<{id:string}[]>`
      SELECT id FROM activity_logs WHERE action='AGENT_BALANCE_ADJUSTED' AND createdAt >= ${receipt.createdAt}
      AND JSON_VALID(metadata) AND JSON_UNQUOTE(JSON_EXTRACT(metadata,'$.agentId'))=${agentId}
      AND JSON_UNQUOTE(JSON_EXTRACT(metadata,'$.type'))='repay' LIMIT 1`;
    if (payments.length || account.creditUsed < cost) throw conflict();
  }
  if (reserved && (credit ? account.creditReserved : account.balanceReserved)<cost) throw conflict();
  if (!credit && account.balance+cost>2147483647) throw conflict();
  const where={id:{in:shareKeys(v.id)},voucherCode:v.code};
  const shares=await tx.agentSale.findMany({where});
  if (!shares.some(s=>s.id==='sale_'+v.id && s.agentId===agentId) ||
      shares.some(s=>s.paidAmount!==0 || s.paymentStatus!==(reserved?'RESERVED':'UNPAID')) ||
      shares.reduce((sum,s)=>sum+s.amount,0)!==v.snapshotResellerFee) throw conflict();
  await tx.agentSale.updateMany({where,data:{paymentStatus:'CANCELLED'}});
  const updated=await tx.agent.update({where:{id:agentId},data:credit
    ? (reserved?{creditReserved:{decrement:cost}}:{creditUsed:{decrement:cost}})
    : {balance:{increment:cost},...(reserved && {balanceReserved:{decrement:cost}})}});
  for (const share of shares) {
    const recipient=await tx.agent.findUniqueOrThrow({where:{id:share.agentId},select:{name:true}});
    await tx.activityLog.create({data:{
      id:'void_'+share.id,userId:share.agentId,username:recipient.name,userRole:'AGENT',module:'agent',
      action:'AGENT_VOID',description:'إلغاء كرت غير مستخدم وإلغاء حصته',
      metadata:JSON.stringify({actor,requestId,routerId:v.routerId,batchCode:v.batchCode,amount:share.amount,
        ...(share.agentId===agentId && {cost,credit,reserved,balance:updated.balance,debt:updated.creditUsed})}),
    }});
  }
}
