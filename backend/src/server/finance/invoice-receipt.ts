import type { Prisma } from '@prisma/client';

interface Posting {
  categoryId: string;
  userId: string;
  actorId: string | null;
  notes: string;
  paymentNotes: string;
  gatewayId?: string | null;
  ledgerId?: string;
}

/** Called under the invoice lock. Historic callers can verify a matching
 * receipt. A fresh settlement must never adopt an existing ledger entry. */
export async function bookInvoiceReceipt(
  tx: Prisma.TransactionClient,
  invoice: { id: string; invoiceNumber: string; amount: number },
  method: string,
  paidAt: Date,
  posting?: Posting,
) {
  const { amount, invoiceNumber, id: invoiceId } = invoice;
  if (!Number.isSafeInteger(amount) || amount < 0 || amount > 2147483647) throw Error('INVALID_RECEIPT_AMOUNT');
  const reference = 'INV-' + invoiceNumber;
  const payment = await tx.payment.findUnique({ where: { invoiceId } });
  const entries = await tx.transaction.findMany({
    where: { reference: { in: [reference, invoiceNumber, 'TOPUP-' + invoiceNumber] } },
    select: { amount: true, type: true }, take: 2,
  });
  if (payment && (payment.amount !== amount || !['pending', 'completed'].includes(payment.status))) {
    throw Error('INVOICE_PAYMENT_CONFLICT');
  }
  if (payment?.status === 'completed') {
    if (posting || payment.method !== method) throw Error('INVOICE_PAYMENT_CONFLICT');
    if (!entries.length) throw Error('INVOICE_LEDGER_MISSING');
    if (entries.length !== 1 || entries[0].amount !== amount || entries[0].type !== 'INCOME') {
      throw Error('INVOICE_LEDGER_CONFLICT');
    }
    return;
  }
  if (entries.length) throw Error('INVOICE_LEDGER_CONFLICT');
  const data = {
    amount, method, paidAt, status: 'completed',
    ...(posting && { notes: posting.paymentNotes, gatewayId: posting.gatewayId ?? null }),
  };
  if (payment) {
    const result = await tx.payment.updateMany({ where: { id: payment.id, invoiceId, status: 'pending', amount }, data });
    if (result.count !== 1) throw Error('INVOICE_PAYMENT_CONFLICT');
  } else {
    await tx.payment.create({ data: { ...data, id: crypto.randomUUID(), invoiceId } });
  }
  await tx.transaction.create({ data: {
    id: posting?.ledgerId ?? crypto.randomUUID(), categoryId: posting?.categoryId ?? 'cat-income-pppoe',
    type: 'INCOME', amount, description: (posting?.categoryId === 'cat-income-topup' ? 'شحن رصيد ' : 'سداد فاتورة ') + invoiceNumber,
    date: paidAt, reference, notes: posting?.notes, createdBy: posting?.actorId, pppoeUserId: posting?.userId,
    ...(posting && { customerLinkedAt: paidAt }),
  } });
}
