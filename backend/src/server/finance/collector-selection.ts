import type { Prisma } from '@prisma/client';
import { ReceiptConflict } from './collector-receipt';
import { classifyInvoice } from './settle-invoice';
import { hasPendingProof, hasOpenGatewayPayment } from './payment-reservation';

type Selection = {
  userId?: unknown;
  invoiceId?: unknown;
  expectedAmount?: unknown;
  expectedKind?: unknown;
  expectedInvoiceNumber?: unknown;
  expectedDueDate?: unknown;
};

/** A field action never falls back to a customer's first invoice or total.
 * Lock in the same order as the receipt path, before the first snapshot read. */
export async function lockCollectorBill(
  tx: Prisma.TransactionClient,
  input: Selection,
  canAccess: (user: { areaId: string | null; routerId: string | null }) => boolean,
) {
  const { userId, invoiceId } = input;
  if (typeof userId !== 'string' || !userId.trim() ||
      typeof invoiceId !== 'string' || !invoiceId.trim()) {
    throw new ReceiptConflict('اختر مشتركًا وفاتورة محدّدة.', 400);
  }
  const [locked] = await tx.$queryRaw<Array<{userId: string | null}>>`
    SELECT userId FROM invoices WHERE id = ${invoiceId} FOR UPDATE`;
  if (locked?.userId !== userId) throw new ReceiptConflict('تحقق من ارتباط الفاتورة بالمشترك.', 409);
  await tx.$queryRaw`SELECT id FROM pppoe_users WHERE id = ${userId} FOR UPDATE`;
  const bill = await tx.invoice.findUnique({
    where: { id: invoiceId },
    select: {
      id: true, invoiceNumber: true, userId: true, invoiceType: true, additionalFees: true,
      dueDate: true, amount: true, status: true, paidAt: true, paymentToken: true,
      user: { select: {
        id: true, name: true, username: true, customerId: true, address: true, phone: true,
        areaId: true, routerId: true, area: { select: { name: true } },
        profile: { select: { name: true } },
      } },
    },
  });
  if (!bill || bill.id !== invoiceId || bill.user?.id !== userId || !canAccess(bill.user)) {
    throw new ReceiptConflict('الفاتورة خارج نطاق عملك.', 403);
  }
  const kind = classifyInvoice(bill);
  if (!['PENDING', 'OVERDUE'].includes(bill.status) || bill.paidAt || bill.amount <= 0 ||
      (input.expectedAmount !== undefined && input.expectedAmount !== bill.amount) ||
      (input.expectedKind !== undefined && input.expectedKind !== kind) ||
      (input.expectedInvoiceNumber !== undefined && input.expectedInvoiceNumber !== bill.invoiceNumber) ||
      (input.expectedDueDate !== undefined && input.expectedDueDate !== bill.dueDate.toISOString())) {
    throw new ReceiptConflict('تغيّرت الفاتورة أو لم تعد مفتوحة. حدّث القائمة.');
  }
  if (await hasPendingProof(tx, invoiceId) || await hasOpenGatewayPayment(tx, invoiceId)) {
    throw new ReceiptConflict('يوجد طلب سداد قيد المعالجة. انتظر نتيجة المراجعة.');
  }
  return { bill, user: bill.user, kind };
}
