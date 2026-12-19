import type { Prisma } from '@prisma/client';

type Order = { id: string; orderNumber: string; status: string; paidAt: Date | null; vouchers: unknown[] };
type History = Pick<Prisma.TransactionClient, 'hotspotVoucher' | 'transaction' | 'webhookLog' | 'qrisPending'>;

// Use the same policy for the list and the serializable delete. Older sales can
// have a batch code or a payment reference without an orderId FK or paidAt.
// Preserve even pending gateway attempts so delayed callbacks remain traceable.
export async function removableOrderIds(db: History, orders: Order[]) {
  const candidates = orders.filter(o =>
    !o.paidAt && !o.vouchers.length && (o.status === 'CANCELLED' || o.status === 'EXPIRED'),
  );
  const allowed = new Set<string>();
  for (let offset = 0; offset < candidates.length; offset += 200) {
    const chunk = candidates.slice(offset, offset + 200);
    const numbers = chunk.map(o => o.orderNumber);
    const refs = [...numbers, ...chunk.map(o => o.id)];
    const OR = [{ orderId: { in: refs } }, ...numbers.map(n => ({ orderId: { startsWith: n + '-' } }))];
    const [issued, ledger, callbacks, codes] = await Promise.all([
      db.hotspotVoucher.groupBy({ by: ['batchCode'], where: { batchCode: { in: numbers } } }),
      db.transaction.groupBy({ by: ['reference'], where: { reference: { in: refs } } }),
      db.webhookLog.groupBy({ by: ['orderId'], where: { OR } }),
      db.qrisPending.findMany({ where: { OR }, select: { orderId: true } }),
    ]);
    const linked = new Set([
      ...issued.map(o => o.batchCode), ...ledger.map(o => o.reference),
      ...callbacks.map(o => o.orderId), ...codes.map(o => o.orderId),
    ].map(value => value?.toLowerCase()));
    for (const order of chunk) {
      const number = order.orderNumber.toLowerCase();
      if (linked.has(order.id.toLowerCase()) || linked.has(number)) continue;
      if (![...linked].some(key => key?.startsWith(number + '-'))) allowed.add(order.id);
    }
  }
  return allowed;
}
