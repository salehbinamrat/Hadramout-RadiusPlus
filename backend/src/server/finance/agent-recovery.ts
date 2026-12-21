import { createHash } from 'node:crypto';
import { Prisma, type hotspotVoucher } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '@/server/db/client';
import { bookedShares, delayed } from './agent-accrual';

const key = (id:string) => createHash('sha256').update(id).digest('hex');
export const transferPrefix = (id:string) => 'transfer-' + key(id) + '-';
const reviewId = (id:string) => 'commission-review-' + key(id);
const amount = z.number().int().nonnegative().max(2147483647);
const termsSchema = z.object({
  agentId:z.string().min(1), parentId:z.string().min(1).optional(), principalId:z.string().min(1).optional(),
  split:z.object({own:amount,parent:amount,principal:amount}), profileName:z.string().min(1),
});

type Receipt = {id:string;action:string;metadata:string|null;createdAt:Date;userId:string|null};
function termsFromHistory(v:hotspotVoucher, events:Receipt[], receipt?:Receipt) {
  if (!v.agentId || !v.routerId || !v.firstLoginAt || (delayed(v.settlementPoint) && !v.settledAt)) return null;
  let evidence: unknown;
  try {
    const transfer = events[0];
    if (transfer) {
      if (transfer.createdAt.getTime() === events[1]?.createdAt.getTime()) return null;
      const m = JSON.parse(transfer.metadata ?? '{}');
      if (m.voucherId !== v.id || m.to?.agentId !== v.agentId ||
          m.to.routerId !== v.routerId || m.to.profileId !== v.profileId) return null;
      evidence = m.terms;
    } else if (receipt?.action === 'AGENT_GENERATE_VOUCHER' && receipt.userId === v.agentId) {
      const m = JSON.parse(receipt.metadata ?? '{}');
      const q = m.quote;
      if (m.batchCode !== v.batchCode || !Array.isArray(m.voucherIds) || !m.voucherIds.includes(v.id) ||
          m.creator?.id !== v.agentId || q.agentId !== v.agentId || q.profileId !== v.profileId ||
          q.routerId !== v.routerId || q.resellerFee !== v.snapshotResellerFee) return null;
      // An issuance snapshot omits allocation only when the creator kept the entire pool.
      const pos = m.creator.role === 'POS';
      evidence = {
        agentId:v.agentId, profileName:m.profileName,
        parentId:pos ? m.distributor?.id : m.creator.role === 'DISTRIBUTOR' ? m.principal?.id : undefined,
        principalId:pos ? m.principal?.id : undefined,
        split:q.allocation ?? {own:q.resellerFee,parent:0,principal:0},
      };
    }
  } catch { return null; }
  const parsed = termsSchema.safeParse(evidence);
  if (!parsed.success) return null;
  const terms = parsed.data;
  const {own,parent,principal} = terms.split;
  const ids = [terms.agentId, terms.parentId, terms.principalId].filter(Boolean);
  if (terms.agentId !== v.agentId || (parent && !terms.parentId) || (principal && !terms.principalId) ||
      new Set(ids).size !== ids.length || own + parent + principal !== v.snapshotResellerFee) return null;
  return bookedShares(v, terms.profileName, false, v.settledAt ?? v.firstLoginAt, terms);
}

// No historical evidence means manual review, never silently credit the full
// pool to today's owner. A persistent marker prevents starving later pages.
async function recover(tx:Prisma.TransactionClient, ids:string[]) {
  const claimed = await tx.$queryRaw<{id:string}[]>`
    SELECT v.id FROM hotspot_vouchers v WHERE v.id IN (${Prisma.join(ids)})
      AND v.agentId IS NOT NULL AND v.firstLoginAt IS NOT NULL AND v.cancelledAt IS NULL
      AND v.status IN ('ACTIVE','EXPIRED','SOLD')
      AND NOT EXISTS (SELECT 1 FROM agent_sales s WHERE s.voucherCode=v.code)
      AND NOT EXISTS (SELECT 1 FROM activity_logs a WHERE a.id=CONCAT('commission-review-',SHA2(v.id,256)))
      ORDER BY v.id FOR UPDATE`;
  if (!claimed.length) return {recorded:0,review:0};
  const vouchers = await tx.hotspotVoucher.findMany({where:{id:{in:claimed.map(v=>v.id)}}});
  const receiptId = (batch:string) => 'agent_issue_' + batch.slice(6);
  const events = await tx.activityLog.findMany({
    where:{OR:[
      {action:'AGENT_GENERATE_VOUCHER',id:{in:vouchers.flatMap(v=>v.batchCode?.startsWith('AGENT-')?[receiptId(v.batchCode)]:[])}},
      ...vouchers.map(v=>({action:'VOUCHER_STOCK_TRANSFER',id:{startsWith:transferPrefix(v.id)}})),
    ]},
    select:{id:true,action:true,metadata:true,userId:true,createdAt:true},orderBy:{createdAt:'desc'},
  });
  const pending = vouchers.map(v=>{
    const prefix = transferPrefix(v.id);
    return {v, rows:termsFromHistory(v, events.filter(e=>e.id.startsWith(prefix)),
      v.batchCode?.startsWith('AGENT-') ? events.find(e=>e.id===receiptId(v.batchCode!)) : undefined)};
  });
  const recipients = await tx.agent.findMany({where:{id:{in:pending.flatMap(p=>p.rows?.map(r=>r.agentId) ?? [])}},
    select:{id:true,routerId:true}});
  const networks = new Map(recipients.map(a=>[a.id,a.routerId]));
  const reviews: Prisma.activityLogCreateManyInput[] = [];
  const shares: Prisma.agentSaleCreateManyInput[] = [];
  for (const {v,rows} of pending) {
    if (rows && rows.every(row=>networks.get(row.agentId) === v.routerId)) shares.push(...rows);
    else reviews.push({
      id:reviewId(v.id), userId:v.agentId, username:'system', module:'agent', action:'AGENT_COMMISSION_REVIEW',
      description:'تحتاج حصة عمولة الكرت إلى مراجعة مالية لغياب إثبات مطابق للمستفيدين.', status:'warning',
      metadata:JSON.stringify({voucherId:v.id,routerId:v.routerId,agentId:v.agentId,amount:v.snapshotResellerFee}),
    });
  }
  if (reviews.length) await tx.activityLog.createMany({data:reviews});
  if (shares.length) await tx.agentSale.createMany({data:shares});
  return {recorded:vouchers.length-reviews.length,review:reviews.length};
}

export async function runAgentSales() {
  let recorded = 0, review = 0, total = 0;
  const errors:string[] = [];
  try {
    const pending = await prisma.$queryRaw<{id:string}[]>`
      SELECT v.id FROM hotspot_vouchers v
      WHERE v.status IN ('ACTIVE','EXPIRED','SOLD') AND v.agentId IS NOT NULL
        AND v.firstLoginAt IS NOT NULL AND v.cancelledAt IS NULL
        AND NOT EXISTS (SELECT 1 FROM agent_sales s WHERE s.voucherCode=v.code)
        AND NOT EXISTS (SELECT 1 FROM activity_logs a WHERE a.id=CONCAT('commission-review-',SHA2(v.id,256)))
      ORDER BY v.firstLoginAt,v.id LIMIT 500`;
    total = pending.length;
    for (let i=0;i<total;i+=25) {
      const ids = pending.slice(i,i+25).map(row=>row.id);
      const result = await prisma.$transaction(tx=>recover(tx,ids),{isolationLevel:'ReadCommitted'});
      recorded += result.recorded;
      review += result.review;
    }
    if (review) errors.push('أُحيلت عمولات '+review+' كرت للمراجعة في سجل العمليات.');
  } catch { errors.push('تعذر تسجيل عمولات الوكلاء'); }
  return {recorded,total,review,errors};
}
