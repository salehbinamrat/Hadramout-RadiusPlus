import type { Prisma } from '@prisma/client';
import { prisma } from '@/server/db/client';
import { distributionAccess, parentSelection, tree } from './agent-distribution';

// Run in the same transaction that invalidates the agent's JWTs. A suspended
// principal also invalidates the two subordinate levels, not unrelated agents.
export async function detachAgentDevices(tx: Prisma.TransactionClient, id: string, descendants = false) {
  const where: Prisma.agentWhereInput = descendants
    ? { OR: [{ id }, { parentAgentId: id }, { parentAgent: { parentAgentId: id } }] }
    : { id };
  await tx.agentPushToken.deleteMany({ where: { agent: where } });
  await tx.agentPushSubscription.deleteMany({ where: { agent: where } });
}

export class AgentSessionChanged extends Error {}

// Serialize registration with logout and account edits. A successful earlier
// middleware check cannot authorize a delayed write under a new session.
export function withAgentDevice<T>(
  id: string, version: number, run: (tx: Prisma.TransactionClient) => Promise<T>,
) {
  return prisma.$transaction(async tx => {
    const agent = await tx.agent.findUnique({
      where: { id }, select: { sessionVersion: true, ...parentSelection, ...tree },
    });
    if (!agent || agent.id !== id || agent.sessionVersion !== version || !distributionAccess(agent).active) {
      throw new AgentSessionChanged();
    }
    return run(tx);
  }, { isolationLevel: 'Serializable' });
}
