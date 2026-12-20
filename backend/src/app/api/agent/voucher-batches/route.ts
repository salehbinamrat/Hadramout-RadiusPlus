import { distributionAccess, tree } from '@/server/auth/agent-distribution';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { agentInventory } from '@/server/auth/agent-inventory';
import { prisma } from '@/server/db/client';
import { requireAgentAuth } from '@/server/middleware/agent-auth';
import { availableVouchers } from '@/server/services/voucher-availability';
import { agentVoucherQuoteSchema } from '@/features/agents/schemas';

const receipt = z.object({
  agentId: z.string(),
  batchCode: z.string(),
  quote: agentVoucherQuoteSchema,
  voucherIds: z.array(z.string().uuid()).min(1).max(500),
});
const headers = { 'Cache-Control': 'private, no-store' };

// Read-only recovery. Never resubmit a charge to discover its outcome.
export async function GET(request: Request) {
  const auth = await requireAgentAuth(request, 'stock');
  if (!auth.authorized) return auth.response;
  const { agentId } = auth;
  const query = new URL(request.url).searchParams;
  const batch = query.get('batchCode');
  const page = Number(query.get('page') ?? '1');
  if (!Number.isInteger(page) || page < 1 || page > 100000 ||
      (batch !== null && (!batch.startsWith('AGENT-') || !z.string().uuid().safeParse(batch.slice(6)).success))) {
    return NextResponse.json({ error: 'طلب غير صالح' }, { status: 400, headers });
  }
  try {
    const logs = await prisma.activityLog.findMany({
      where: {
        userId: agentId, userRole: 'AGENT', action: 'AGENT_GENERATE_VOUCHER',
        ...(batch ? { id: 'agent_issue_' + batch.slice(6) } : {}),
      },
      select: { id: true, username: true, createdAt: true, metadata: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: batch ? 1 : 21, skip: batch ? 0 : (page - 1) * 20,
    });
    const batches = [];
    for (const log of logs.slice(0, 20)) {
      const data = receipt.parse(JSON.parse(log.metadata ?? 'null'));
      const { quote, batchCode, voucherIds } = data;
      if (data.agentId !== agentId || quote.agentId !== agentId || batchCode !== 'AGENT-' + quote.id ||
          log.id !== 'agent_issue_' + quote.id || voucherIds.length !== quote.quantity) {
        throw new Error('Invalid receipt');
      }
      const summary = {
        batchCode, createdAt: log.createdAt, creatorName: log.username,
        quantity: quote.quantity, profileName: quote.profileName, totalCost: quote.totalCost,
        payment: quote.credit ? 'CREDIT' : 'PREPAID',
        totalCommission: (quote.allocation?.own ?? quote.resellerFee) * quote.quantity,
      };
      if (!batch) {
        batches.push(summary);
        continue;
      }
      const agent = await prisma.agent.findUniqueOrThrow({where:{id:agentId},include:tree});
      const policy = distributionAccess(agent);
      if (!policy.active || (policy.profileIds && !policy.profileIds.includes(quote.profileId))) {
        return NextResponse.json({error:'راجع صلاحيات الباقة.'},{status:403,headers});
      }
      const rows = await prisma.hotspotVoucher.findMany({
        where: {
          ...agentInventory(agentId, quote.routerId), batchCode, profileId: quote.profileId,
          id: { in: voucherIds }, status: 'WAITING',
        },
        orderBy: { id: 'asc' },
      });
      const ready = await availableVouchers(prisma, rows);
      return NextResponse.json({
        ...summary, vouchers: ready.map(({ id, code }) => ({ id, code })),
      }, { headers });
    }
    if (batch) return NextResponse.json({ error: 'الدفعة غير متاحة' }, { status: 404, headers });
    return NextResponse.json({ batches, page, hasMore: logs.length > 20 }, { headers });
  } catch {
    return NextResponse.json({ error: 'تعذر التحقق من سجل الإصدار' }, { status: 503, headers });
  }
}
