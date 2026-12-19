import type { PrismaClient, qrisPending } from '@prisma/client';

/** Receipt and fulfilment are different states. Keep an actionable entry for
 * an invoice even if this process stops between receipt and posting. */
export async function receiveQris(
  db: PrismaClient, pending: qrisPending, sourceApp: string, paidAt: Date, manualLogId?: string,
) {
  return db.$transaction(async tx => {
    const claimed = await tx.qrisPending.updateMany({
      where: {
        id: pending.id, orderId: pending.orderId, invoiceId: pending.invoiceId, status: 'pending',
        baseAmount: pending.baseAmount, uniqueAmount: pending.uniqueAmount,
      },
      data: { status: pending.invoiceId ? 'received' : 'paid', sourceApp: sourceApp.slice(0, 100), paidAt },
    });
    if (!claimed.count) return false;
    if (pending.invoiceId) {
      const receipt = {
        orderId: pending.orderId, status: 'error', transactionId: pending.id,
        success: false, errorMessage: 'استُلم المبلغ وينتظر إتمام التسوية.',
      };
      if (manualLogId) {
        const linked = await tx.webhookLog.updateMany({
          where: {
            id: manualLogId, gateway: 'qris_own', amount: pending.uniqueAmount,
            status: { in: ['unmatched', 'ambiguous'] },
          },
          data: receipt,
        });
        if (!linked.count) throw Error('QRIS_LOG_CHANGED');
      } else {
        await tx.webhookLog.create({ data: {
          ...receipt, id: crypto.randomUUID(), gateway: 'qris_own', amount: pending.uniqueAmount,
          payload: JSON.stringify({ sourceApp: sourceApp.slice(0, 100), invoiceId: pending.invoiceId }),
        } });
      }
    }
    return true;
  });
}
