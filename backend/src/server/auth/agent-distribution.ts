import type { Prisma } from '@prisma/client';
import { z } from 'zod';

const profileList = z.array(z.string().min(1).max(191)).max(200)
  .refine(ids=>new Set(ids).size === ids.length && Buffer.byteLength(JSON.stringify(ids)) < 50000);

export function allowedProfiles(value:string|null):string[]|null {
  if (value === null) return null;
  try { return profileList.parse(JSON.parse(value)); } catch { return []; }
}

export const distributionFields = z.object({
  accrualPoint:z.enum(['ISSUE','ASSIGNMENT','SALE','ACTIVATION']).optional(),
  printContact:z.boolean().optional(),
  allowedProfileIds:profileList.transform(ids=>JSON.stringify(ids)).nullable().optional(),
  creditLimit: z.number().int().min(0).max(2147483647).optional(),
  parentShareBps: z.number().int().min(0).max(10000).optional(),
  parentAgentId: z.string().min(1).max(191).nullable().optional(),
  canIssue: z.boolean().optional(),
  canSell: z.boolean().optional(),
  canPrint: z.boolean().optional(),
  dailyIssueLimit: z.number().int().min(0).max(2147483647).nullable().optional(),
  monthlyIssueLimit: z.number().int().min(0).max(2147483647).nullable().optional(),
});

export const parentSelection = {
  allowedProfileIds:true, parentShareBps:true, id:true, name:true, routerId:true, isActive:true, parentAgentId:true,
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
  const lists = chain.map(a=>allowedProfiles(a.allowedProfileIds)).filter((ids):ids is string[]=>ids!==null);
  const profileIds = lists.length ? lists[0].filter(id=>lists.every(ids=>ids.includes(id))) : null;
  const active = chain.every(a => a.isActive && a.routerId === agent.routerId) &&
    !root?.parentAgentId && (!agent.parentAgentId || (!!parent && !!agent.routerId)) &&
    (!parent?.parentAgentId || !!root);
  return {
    active, profileIds, canSell: active && chain.every(a=>a.canSell), canIssue: active && chain.every(a=>a.canIssue), canPrint: active && chain.every(a=>a.canPrint),
    role: root ? 'POS' : parent ? 'DISTRIBUTOR' : 'AGENT',
    principal: root ?? parent ?? agent,
    distributor: root ? parent : parent ? agent : null,
  };
}

export class InvalidAssignment extends Error {}

export async function validateProfiles(tx:Prisma.TransactionClient, value?:string|null) {
  if (!value) return;
  const ids = allowedProfiles(value) ?? [];
  const matches = await tx.hotspotProfile.findMany({where:{id:{in:ids}},select:{id:true}});
  if (matches.length !== ids.length || matches.some(row=>!ids.includes(row.id)))
    throw new InvalidAssignment('راجع قائمة الباقات المحددة.');
}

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
