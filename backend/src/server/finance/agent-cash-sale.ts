import { accrueVoucher, shareKeys } from './agent-accrual';
import type { PrismaClient } from '@prisma/client';
import { distributionAccess, tree } from '@/server/auth/agent-distribution';
import { agentInventory } from '@/server/auth/agent-inventory';
import { availableVouchers } from '@/server/services/voucher-availability';

export class SaleConflict extends Error {
  constructor(public status: number, message: string) { super(message); }
}

// One terminal cash receipt per prepaid voucher. The issuance debit and
// agentSale commission already exist. Activation must not book them again.
export async function registerCashSale(db: PrismaClient, agentId: string, voucherId: string, expectedPrice: number) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM agents WHERE id = ${agentId} FOR UPDATE`;
    const agent = await tx.agent.findUnique({where:{id:agentId},include:tree});
    if (!agent?.routerId || !distributionAccess(agent).canSell) {
      throw new SaleConflict(403,'البيع النقدي غير مصرح به.');
    }
    const v = await tx.hotspotVoucher.findFirst({
      where:{...agentInventory(agentId,agent.routerId),id:voucherId},
    });
    if (!v || v.id !== voucherId) throw new SaleConflict(404,'الكرت غير متاح.');
    const {profileIds} = distributionAccess(agent);
    if (profileIds && !profileIds.includes(v.profileId)) throw new SaleConflict(403,'الباقة غير مصرح بها.');
    const price = v.snapshotSellingPrice;
    const fee = v.snapshotResellerFee;
    const id = 'cash-' + v.id;
    if (!price || price !== expectedPrice || fee === null || fee < 0) {
      throw new SaleConflict(409,'راجع سعر الكرت والعمولة.');
    }
    const receipt = await tx.activityLog.findUnique({where:{id}});
    if (receipt) {
      if (receipt.userId !== agentId || receipt.action !== 'AGENT_CASH_SALE' || !v.soldAt) {
        throw new SaleConflict(409,'تعذر مطابقة الإيصال.');
      }
      return {id, price, soldAt:v.soldAt, replayed:true};
    }
    const shares = await tx.agentSale.findMany({where:{id:{in:shareKeys(v.id)}}});
    const commission = shares.find(s=>s.id==='sale_'+v.id);
    const total = shares.reduce((sum,s)=>sum+s.amount,0);
    if ((!v.batchCode?.startsWith('AGENT-') && v.settlementPoint!=='ASSIGNMENT') || !commission || commission.agentId !== agentId ||
        shares.some(s=>s.voucherCode !== v.code || s.amount < 0) || total !== fee || v.soldAt ||
        !(await availableVouchers(tx,[v])).length) {
      throw new SaleConflict(409,'البيع متاح للكروت الصادرة غير المستخدمة فقط.');
    }
    const soldAt = new Date();
    const result = await tx.hotspotVoucher.updateMany({
      where:{id:v.id,agentId,routerId:agent.routerId,updatedAt:v.updatedAt,status:'WAITING',
        soldAt:null,firstLoginAt:null,pausedAt:null,orderId:null},
      data:{status:'SOLD',soldAt},
    });
    if (result.count !== 1) throw new SaleConflict(409,'تغيّرت حالة الكرت.');
    await accrueVoucher(tx,v,'SALE',soldAt);
    const entries = [
      {type:'INCOME' as const,categoryId:'cat-income-hotspot',amount:price,description:'بيع كرت نقدي'},
      {type:'EXPENSE' as const,categoryId:'cat-expense-komisi',amount:v.settlementPoint==='ACTIVATION'?0:fee,description:'عمولة كرت نقدي'},
    ];
    for (const entry of entries) {
      if (!entry.amount) continue;
      await tx.transaction.create({data:{...entry,id:id+'-'+entry.type,reference:id,date:soldAt}});
    }
    await tx.activityLog.create({data:{
      id,userId:agentId,username:agent.name,userRole:'AGENT',action:'AGENT_CASH_SALE',
      module:'agent',description:'بيع كرت نقدي',createdAt:soldAt,
      metadata:JSON.stringify({routerId:agent.routerId,batchCode:v.batchCode,voucherIds:[v.id],price,fee}),
    }});
    return {id, price, soldAt, replayed:false};
  },{isolationLevel:'Serializable'});
}
