import { z } from 'zod';
import type { PrismaClient } from '@prisma/client';
import { canAccessRouter, type OperatorScope } from '@/server/auth/tenant-scope';

export const adjustmentSchema = z.object({
  agentId: z.string().min(1).max(191),
  amount: z.number().int().positive().max(2147483647),
  type: z.enum(['add', 'subtract','repay']),
  note: z.string().trim().max(500).nullish().transform(v => v || null),
  expectedDebt: z.number().int().nonnegative().optional(),
  expectedBalance: z.number().int(),
  idempotencyKey: z.string().regex(/^[a-f0-9-]{32,64}$/),
});

export class AdjustmentError extends Error {
  constructor(public readonly status: number, message: string) { super(message); }
}

export async function adjustAgent(db: PrismaClient, scope: OperatorScope, input: z.output<typeof adjustmentSchema>) {
  const { agentId, amount, type, expectedBalance, note, idempotencyKey } = input;
  const id = 'agent_adjust_' + idempotencyKey;
  const delta = type === 'repay' ? 0 : type === 'add' ? amount : -amount;
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM agents WHERE id = ${agentId} FOR UPDATE`;
    const agent = await tx.agent.findUnique({ where: { id: agentId } });
    if (!agent || !canAccessRouter(scope, agent.routerId)) {
      throw new AdjustmentError(404, 'الوكيل غير متاح.');
    }
    const previousBalance = agent.balance;
    const receipt = await tx.activityLog.findUnique({ where: { id } });
    if (receipt) {
      const saved = JSON.parse(receipt.metadata ?? 'null');
      if (receipt.action !== 'AGENT_BALANCE_ADJUSTED' || receipt.userId !== scope.userId ||
          saved?.agentId !== agentId || saved.routerId !== agent.routerId || saved.type !== type ||
          (type === 'repay' && saved.previousDebt !== input.expectedDebt) ||
          saved.amount !== amount || saved.previousBalance !== expectedBalance || saved.note !== note) {
        throw new AdjustmentError(409, 'استُخدم مفتاح الطلب لعملية أخرى.');
      }
      return { receiptId:id, debt:saved.debt, name: agent.name, previousBalance: expectedBalance, newBalance: expectedBalance + delta, replayed: true };
    }
    if (previousBalance !== expectedBalance) throw new AdjustmentError(409, 'تغيّر الرصيد. حدّث بيانات الوكيل.');
    const newBalance = previousBalance + delta;
    if (type === 'repay' && (input.expectedDebt !== agent.creditUsed || amount > agent.creditUsed)) {
      throw new AdjustmentError(409,'راجع المديونية الحالية والمبلغ المستلم.');
    }
    const debt = type === 'repay' ? agent.creditUsed - amount : agent.creditUsed;
    if (newBalance > 2147483647 || (delta < 0 && newBalance < Math.max(0, agent.minBalance))) {
      throw new AdjustmentError(409, 'يتجاوز التعديل حدود الرصيد.');
    }
    await tx.agent.update({ where: { id: agentId }, data: type === 'repay' ? {creditUsed: debt} : {balance:newBalance} });
    // A collection reduces the receivable. It must not increase spendable
    // balance or book a second income for the underlying card.
    if (type !== 'repay') await tx.agentDeposit.create({ data: {
      id, agentId, amount: delta, status: 'PAID', paymentGateway: 'manual',
      paymentToken: 'MANUAL-' + idempotencyKey, transactionId: id, paidAt: new Date(),
    } });
    await tx.activityLog.create({ data: {
      id, userId: scope.userId, username: scope.username, userRole: scope.role,
      action: 'AGENT_BALANCE_ADJUSTED', module: 'agent', description: type === 'repay' ? 'إيصال تحصيل مديونية' : 'تعديل رصيد الوكيل',
      metadata: JSON.stringify({ previousDebt:agent.creditUsed, debt, agentId, routerId: agent.routerId, previousBalance, newBalance, amount, type, note }),
    } });
    return { receiptId:id, debt, name: agent.name, previousBalance, newBalance, replayed: false };
  });
}
