import type { Prisma } from '@prisma/client';
import { z } from 'zod';

export const distributionFields = z.object({
  creditLimit: z.number().int().min(0).max(2147483647).optional(),
  commissionBps: z.number().int().min(0).max(10000).nullable().optional(),
  parentShareBps: z.number().int().min(0).max(10000).optional(),
  parentAgentId: z.string().min(1).max(191).nullable().optional(),
  canIssue: z.boolean().optional(),
  canSell: z.boolean().optional(),
  canPrint: z.boolean().optional(),
  dailyIssueLimit: z.number().int().min(0).max(2147483647).nullable().optional(),
  monthlyIssueLimit: z.number().int().min(0).max(2147483647).nullable().optional(),
});

export const parentSelection = {
  parentShareBps:true, id:true, name:true, routerId:true, isActive:true, parentAgentId:true,
  canIssue:true, canPrint:true, canSell:true,
} as const;
export const tree = {
  parentAgent: { select: { ...parentSelection, parentAgent: { select: parentSelection } } },
} as const;

type Account = Prisma.agentGetPayload<{select: typeof parentSelection & typeof tree}>;
export function distributionAccess(agent: Account) {
  const parent = agent.parentAgent;
  const root = parent?.parentAgent;
  const chain = [agent, ...(parent ? [parent] : []), ...(root ? [root] : [])];
  const active = chain.every(a => a.isActive && a.routerId === agent.routerId) &&
    !root?.parentAgentId && (!agent.parentAgentId || (!!parent && !!agent.routerId)) &&
    (!parent?.parentAgentId || !!root);
  return {
    active, canSell: active && chain.every(a=>a.canSell), canIssue: active && chain.every(a=>a.canIssue), canPrint: active && chain.every(a=>a.canPrint),
    role: root ? 'POS' : parent ? 'DISTRIBUTOR' : 'AGENT',
    principal: root ?? parent ?? agent,
    distributor: root ? parent : parent ? agent : null,
  };
}

export class InvalidAssignment extends Error {}

export async function validateAssignment(tx: Prisma.TransactionClient, id: string, routerId: string | null,
  parentId: string | null, changing: boolean) {
  if (changing && await tx.agent.count({where:{parentAgentId:id}})) {
    throw new InvalidAssignment('انقل الحسابات التابعة أولاً قبل تغيير الشبكة أو الارتباط.');
  }
  if (!parentId) return;
  const parent = await tx.agent.findUnique({where:{id:parentId},select:{...parentSelection,...tree}});
  if (!parent || !routerId || parent.routerId !== routerId || parent.id === id ||
      parent.parentAgentId === id || parent.parentAgent?.parentAgentId || !distributionAccess(parent).active) {
    throw new InvalidAssignment('اختر وكيلًا أو موزعًا نشطًا على الشبكة نفسها دون تكرار أو تجاوز المستويات.');
  }
}
