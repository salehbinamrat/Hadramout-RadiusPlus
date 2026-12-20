import type { Prisma } from '@prisma/client';

// Constrain both sides of the assignment in every read, including reads
// made after a printer has connected or a dashboard page has been counted.
export function agentInventory(agentId: string, routerId: string | null): Prisma.hotspotVoucherWhereInput {
  if (!routerId) return { agentId, id: { in: [] } };
  return {
    agentId, routerId,
    agent: { is: { isActive: true, routerId } },
    router: { is: { isActive: true, authMode: 'radius' } },
  };
}
