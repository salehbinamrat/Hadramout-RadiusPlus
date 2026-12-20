import { NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/server/db/client';
import { requireAgentAuth } from '@/server/middleware/agent-auth';
import { registerCashSale, SaleConflict } from '@/server/finance/agent-cash-sale';

const schema = z.object({
  voucherId: z.string().uuid(),
  expectedPrice: z.number().int().positive(),
  idempotencyKey: z.string().max(64),
}).strict();

export async function POST(request: Request) {
  const auth = await requireAgentAuth(request, 'sell');
  if (!auth.authorized) return auth.response;
  const body = schema.safeParse(await request.json().catch(() => null));
  if (!body.success || body.data.idempotencyKey !== 'cash-' + body.data.voucherId) {
    return NextResponse.json({error:'بيانات البيع غير صالحة.'},{status:422});
  }
  try {
    const result = await registerCashSale(prisma, auth.agentId, body.data.voucherId, body.data.expectedPrice);
    return NextResponse.json(result, {headers:{'Cache-Control':'private, no-store'}});
  } catch (error) {
    if (error instanceof SaleConflict) return NextResponse.json({error:error.message},{status:error.status});
    return NextResponse.json({error:'تعذر تأكيد البيع. حدّث السجل أو أعد نفس الطلب.'},{status:503});
  }
}
