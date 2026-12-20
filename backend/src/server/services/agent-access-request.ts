import type { Prisma, hotspotVoucher } from '@prisma/client';
import { createHash } from 'node:crypto';
import { prisma } from '@/server/db/client';
import { agentInventory } from '@/server/auth/agent-inventory';
import { tree, distributionAccess } from '@/server/auth/agent-distribution';
import { voucherInputError } from './voucher-deletion';
import { reverseUnused } from '../finance/agent-accrual';
import { availableVouchers } from './voucher-availability';

type Tx = Prisma.TransactionClient;
type Action = 'pause' | 'resume' | 'stop';
const event = 'AGENT_ACCESS_REQUEST';
const conflict = () => voucherInputError('تغيرت حالة الكرت أو الطلب. حدّث القائمة.', 'CONFLICT');

async function owner(tx: Tx, agentId: string, voucherId: string) {
  const agent = await tx.agent.findUnique({where:{id:agentId},include:tree});
  if (!agent?.routerId || !distributionAccess(agent).active) throw conflict();
  const v = await tx.hotspotVoucher.findFirst({
    where:{...agentInventory(agentId,agent.routerId),id:voucherId},
  });
  if (!v || v.id !== voucherId || v.agentId !== agentId) throw conflict();
  const {profileIds} = distributionAccess(agent);
  if (profileIds && !profileIds.includes(v.profileId)) throw conflict();
  return {agent,v};
}

async function validate(tx:Tx,v:hotspotVoucher,action:Action,revision:number) {
  if (v.status === 'EXPIRED' || v.pauseRevision !== revision ||
      (action === 'resume' ? !v.pausedAt || !v.pauseFreeze : !!v.pausedAt) ||
      (action === 'stop' && (v.soldAt || !(await availableVouchers(tx,[v])).length))) throw conflict();
}

// Only state and identifiers travel into the audit log. Never accept a code or
// user-entered credentials as the reason. Retries share a single state transition.
export function requestVoucherAccess(agentId:string, voucherId:string, action:Action, revision:number) {
  return prisma.$transaction(async tx=>{
    await tx.$queryRaw`SELECT id FROM agents WHERE id = ${agentId} FOR UPDATE`;
    const {agent,v} = await owner(tx,agentId,voucherId);
    const metadata = JSON.stringify({routerId:v.routerId,voucherId,revision,action,
      ...(action==='stop' && v.settlementPoint && v.batchCode?.startsWith('AGENT-') &&
        {voidAmount:v.snapshotCostPrice,source:v.fundingSource}),
    });
    const id = 'access_' + createHash('sha256').update(JSON.stringify([agentId,metadata])).digest('hex');
    const existing = await tx.activityLog.findUnique({where:{id}});
    if (existing) {
      if (existing.userId !== agentId || existing.action !== event || existing.metadata !== metadata) throw conflict();
      return {id,status:existing.status};
    }
    await validate(tx,v,action,revision);
    await tx.activityLog.create({data:{id,action:event,userId:agentId,userRole:'AGENT',username:agent.name,
      module:'agent',description:'طلب مراجعة حالة كرت',metadata,status:'PENDING'}});
    return {id,status:'PENDING'};
  },{isolationLevel:'Serializable'});
}

// Called from the very transaction which installs/removes the central RADIUS ban.
export async function decideAccessRequest(tx:Tx, requestId:unknown, v:hotspotVoucher,
  action:Action | 'retry', revision:number, reject:boolean, actor:string, cancelAmount:unknown) {
  if (typeof requestId !== 'string' || !/^access_[a-f0-9]{64}$/.test(requestId) || action === 'retry') throw conflict();
  const row = await tx.activityLog.findUnique({where:{id:requestId}});
  if (row?.action !== event || row.status !== 'PENDING' || !row.userId || row.userRole !== 'AGENT' || !row.metadata) throw conflict();
  const data = JSON.parse(row.metadata);
  if (data.voucherId !== v.id || data.routerId !== v.routerId || data.action !== action || data.revision !== revision) throw conflict();
  if (!reject) {
    await owner(tx,row.userId,v.id);
    await validate(tx,v,action,revision);
    if (cancelAmount !== undefined) {
      if (action!=='stop' || data.voidAmount!==cancelAmount || data.source!==v.fundingSource) throw conflict();
      await reverseUnused(tx,v,requestId,actor,cancelAmount);
    }
  }
  const result = await tx.activityLog.updateMany({where:{id:requestId,status:'PENDING'},
    data:{status:reject?'REJECTED':'APPROVED'}});
  if (result.count !== 1) throw conflict();
}
