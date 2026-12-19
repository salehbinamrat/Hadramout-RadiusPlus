import type { Prisma } from '@prisma/client';
import { hasOpenGatewayPayment, hasPendingProof } from './payment-reservation';
import { classifyInvoice, settleInvoice, SettlementConflict } from './settle-invoice';

type Tx = Prisma.TransactionClient;
type Scope = Prisma.pppoeUserWhereInput;

async function lockInvoice(tx: Tx, invoiceId: string, userId: string) {
  const [row] = await tx.$queryRaw<Array<{ userId: string | null }>>`
    SELECT userId FROM invoices WHERE id = ${invoiceId} FOR UPDATE`;
  if (!row || row.userId !== userId) throw new SettlementConflict('تغيّر مشترك الفاتورة.');
  await tx.$queryRaw`SELECT id FROM pppoe_users WHERE id = ${userId} FOR UPDATE`;
}

/** All customer and staff submission routes serialize on the same invoice,
 * including attempts from the portal, the mobile app and the field collector. */
export async function submitManualReceipt(
  tx: Tx, input: {
    invoiceId: string; userId: string; amount: number; bankName: string; accountName: string;
    paymentDate: Date; receiptImage?: string | null; accountNumber?: string | null; notes?: string | null;
  }, scope: Scope,
) {
  const { invoiceId, userId, amount } = input;
  await lockInvoice(tx, invoiceId, userId);
  const invoice = await tx.invoice.findFirst({
    where: { id: invoiceId, userId, amount, user: scope, status: { in: ['PENDING', 'OVERDUE'] } },
    select: { invoiceType: true, additionalFees: true },
  });
  if (!invoice || amount <= 0 || await hasPendingProof(tx, invoiceId) || await hasOpenGatewayPayment(tx, invoiceId)) {
    throw new SettlementConflict('الفاتورة غير متاحة أو المبلغ مختلف أو يوجد طلب سداد قيد المعالجة.');
  }
  classifyInvoice(invoice);
  return tx.manualPayment.create({
    data: { ...input, status: 'PENDING' },
    include: {
      user: { select: { name: true, username: true } },
      invoice: { select: { invoiceNumber: true, amount: true } },
    },
  });
}

/** The proof may be appended once, while still pending. An upload finishing
 * after a decision cannot reopen it or overwrite what the reviewer saw. */
export async function attachManualProof(
  tx: Tx, input: { id: string; invoiceId: string; userId: string; receiptImage: string },
) {
  const { id, invoiceId, userId, receiptImage } = input;
  await lockInvoice(tx, invoiceId, userId);
  const bill = await tx.invoice.findFirst({
    where: { id: invoiceId, userId, status: { in: ['PENDING', 'OVERDUE'] } }, select: { amount: true },
  });
  if (!bill || bill.amount <= 0) throw new SettlementConflict('الفاتورة غير متاحة لإرفاق الإثبات.');
  const updated = await tx.manualPayment.updateMany({
    where: {
      id, invoiceId, userId, amount: bill.amount, status: 'PENDING', receiptImage: null,
      invoice: { userId, status: { in: ['PENDING', 'OVERDUE'] } },
    },
    data: { receiptImage },
  });
  if (updated.count !== 1) throw new SettlementConflict('عولج الطلب أو سبق إرفاق إثبات لهذه الدفعة.');
}

/** A decision and the accounting entry are one unit. Only the winner sends
 * notices. The stable actor id comes from the session, never the request. */
export async function decideManualReceipt(
  tx: Tx, input: {
    id: string; invoiceId: string; userId: string; updatedAt: Date; actorId: string;
    action: 'APPROVE' | 'REJECT'; reason: string;
  }, scope: Scope,
) {
  const { id, invoiceId, userId, actorId, action, reason } = input;
  await lockInvoice(tx, invoiceId, userId);
  const proof = await tx.manualPayment.findFirst({
    where: { id, invoiceId, userId, user: scope },
    select: { status: true, updatedAt: true, amount: true },
  });
  if (!proof || !actorId) throw new SettlementConflict('تعذر التحقق من الدفعة.');
  const status = action === 'APPROVE' ? 'APPROVED' : 'REJECTED';
  if (proof.status === status) return { state: 'replay' } as const;
  if (proof.status !== 'PENDING' || +proof.updatedAt !== +input.updatedAt) {
    throw new SettlementConflict('سبق تسجيل قرار آخر أو تغيّر الإثبات. حدّث القائمة.');
  }
  if (status === 'REJECTED' && !reason.trim()) throw new SettlementConflict('سبب الرفض مطلوب.');
  const paidAt = new Date();
  const decided = await tx.manualPayment.updateMany({
    where: { id, invoiceId, userId, status: 'PENDING', updatedAt: input.updatedAt, user: scope },
    data: { status, approvedBy: actorId, approvedAt: paidAt, rejectionReason: status === 'REJECTED' ? reason.trim() : null },
  });
  if (decided.count !== 1) throw new SettlementConflict('تغيّر طلب السداد. أعد تحميل القائمة.');
  if (status === 'REJECTED') return { state: 'rejected' } as const;

  if (await hasOpenGatewayPayment(tx, invoiceId)) throw new SettlementConflict('توجد محاولة دفع قيد المعالجة.');
  const result = await settleInvoice(tx, {
    invoiceId, expectedAmount: Number(proof.amount), expectedUserId: userId,
    actorId, method: 'manual_transfer', paymentMethod: 'manual_transfer', paidAt,
    notes: 'تحويل يدوي معتمد ' + id,
  });
  if (result.state !== 'settled') throw new SettlementConflict('عولجت الفاتورة مسبقًا. راجع التحصيل.');
  return { state: 'approved', kind: result.kind, profileId: result.user?.profileId } as const;
}
