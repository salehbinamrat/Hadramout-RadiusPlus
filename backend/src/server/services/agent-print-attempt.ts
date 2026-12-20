import { prisma } from '@/server/db/client';

const action = 'AGENT_PRINT_ATTEMPT';

export async function beginAgentPrint(agentId: string, rows: { id: string; routerId: string | null }[],
  paper: string, templates: { id: string; version: string }[]) {
  const agent = await prisma.agent.findUnique({
    where: { id: agentId }, select: { name: true, routerId: true, isActive: true },
  });
  if (!agent?.isActive || !agent.routerId || rows.some(row => row.routerId !== agent.routerId)) {
    throw new Error('Inventory changed');
  }
  const id = 'print_' + crypto.randomUUID();
  const metadata = JSON.stringify({
    routerId: agent.routerId, voucherIds: rows.map(v => v.id), paper, templates,
  });
  if (Buffer.byteLength(metadata) > 65535) throw new Error('Print record exceeds capacity');
  await prisma.activityLog.create({ data: {
    id, action, userRole: 'AGENT', userId: agentId, username: agent.name, module: 'agent',
    status: 'UNKNOWN', description: 'تحضير طباعة كروت الوكيل', metadata,
  } });
  return id;
}

// Acknowledgement is the agent's report, never inferred from a successful socket write.
export async function finishAgentPrint(agentId: string, id: string, status: 'CONFIRMED' | 'FAILED') {
  const where = { id, userId: agentId, action, userRole: 'AGENT' };
  const result = await prisma.activityLog.updateMany({
    where: { ...where, status: 'UNKNOWN' },
    data: { status, description: JSON.stringify({ reportedAt: new Date().toISOString(), source: 'agent' }) },
  });
  if (result.count === 1) return true;
  return !!await prisma.activityLog.findFirst({ where: { ...where, status }, select: { id: true } });
}
