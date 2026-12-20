import { Prisma } from '@prisma/client';
import { prisma } from '@/server/db/client';

const action = 'AGENT_PRINT_ATTEMPT';

export async function beginAgentPrint(agentId: string, rows: { id: string; routerId: string | null }[],
  paper: string, templates: { id: string; version: string }[], share=false) {
  const agent = await prisma.agent.findUnique({
    where: { id: agentId }, select: { name: true, routerId: true, isActive: true },
  });
  if (!agent?.isActive || !agent.routerId || rows.some(row => row.routerId !== agent.routerId)) {
    throw new Error('Inventory changed');
  }
  const id = (share?'share_':'print_') + crypto.randomUUID();
  const metadata = JSON.stringify({
    routerId: agent.routerId, voucherIds: rows.map(v => v.id), paper, templates,
  });
  if (Buffer.byteLength(metadata) > 65535) throw new Error('Print record exceeds capacity');
  await prisma.activityLog.create({ data: {
    id, action:share?'AGENT_PDF_SHARE':action, userRole: 'AGENT', userId: agentId, username: agent.name, module: 'agent',
    status:share?'PREPARED':'UNKNOWN', description:share?'تحضير ملف مشاركة':'تحضير طباعة كروت الوكيل', metadata,
  } });
  return id;
}

// Acknowledgement is the agent's report, never inferred from a successful socket write.
export async function finishAgentPrint(agentId: string, id: string, status: 'CONFIRMED' | 'FAILED') {
  const where = { id, userId: agentId, action, userRole: 'AGENT' };
  return prisma.$transaction(async tx => {
    const reportedAt = new Date();
    const result = await tx.activityLog.updateMany({
      where: { ...where, status: 'UNKNOWN' },
      data: { status, description: JSON.stringify({ reportedAt: reportedAt.toISOString(), source: 'agent' }) },
    });
    if (!result.count) return !!await tx.activityLog.findFirst({where:{...where,status},select:{id:true}});
    if (status === 'CONFIRMED') {
      const row = await tx.activityLog.findUniqueOrThrow({where:{id},select:{metadata:true}});
      const ids = JSON.parse(row.metadata ?? '{}').voucherIds;
      if (!Array.isArray(ids) || !ids.length || ids.length > 500 || ids.some(id=>typeof id !== 'string')) {
        throw new Error('Invalid print attempt');
      }
      // Bookkeeping must not change the version of stock already being printed.
      await tx.$executeRaw`UPDATE hotspot_vouchers SET agentPrintCount = agentPrintCount + 1,
        agentPrintedAt = GREATEST(COALESCE(agentPrintedAt, ${reportedAt}), ${reportedAt})
        WHERE id IN (${Prisma.join(ids)})`;
    }
    return true;
  });
}
