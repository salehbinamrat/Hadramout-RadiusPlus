import type { Prisma, PrismaClient } from '@prisma/client';
import { ADEN_OFFSET_MS } from './aden-period.ts';

type Input = { invoiceId: string; invoiceNumber: string; amount: number; reason: string };
type Entry = { id: string; type: string; categoryId: string; reference: string | null; notes: string | null;
  amount: number; createdBy: string | null };
type Payment = { id: string; invoiceId: string; amount: number; status: string;
  invoice: { invoiceNumber: string; status: string; amount: number; invoiceType: string } };

export class ReversalConflict extends Error {}

function metadata(value: string | null): Record<string, unknown> {
  try {
    const data = JSON.parse(value || 'null');
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch { /* Legacy notes are unstructured. */ }
  return {};
}

function adenDay(date: Date) {
  return new Date(date.getTime() + ADEN_OFFSET_MS).toISOString().slice(0, 10);
}

// Only a balanced, explicitly documented pair can be excluded from orphan checks.
export function isReconciledReversal(payment: Payment, entries: Entry[]): boolean {
  const { invoice, invoiceId, amount } = payment;
  if (invoice.status !== 'CANCELLED' || invoice.invoiceType !== 'TOPUP' || payment.status !== 'reversed' ||
      amount <= 0 || invoice.amount !== amount) return false;
  const original = entries.filter(e => e.reference === 'INV-' + invoice.invoiceNumber);
  const opposite = entries.filter(e => e.reference === 'REV-' + invoice.invoiceNumber);
  if (original.length !== 1 || opposite.length !== 1) return false;
  const [source] = original;
  const [reverse] = opposite;
  const info = metadata(reverse.notes);
  return source.amount === amount && reverse.amount === -amount && source.type === 'INCOME' &&
    reverse.type === 'INCOME' && source.categoryId === reverse.categoryId &&
    info.kind === 'CASH_TOPUP_REVERSAL' && info.v === 1 && info.invoiceId === invoiceId &&
    info.paymentId === payment.id && info.originalTransactionId === source.id &&
    !!reverse.createdBy && info.reviewerId === reverse.createdBy &&
    typeof info.actorId === 'string' && !!info.actorId && source.createdBy === info.actorId && info.actorId !== info.reviewerId &&
    typeof info.reason === 'string' && info.reason.trim().length >= 5;
}

/**
 * Same-day correction of a cash credit that was recorded in error.
 * Never infer prior service from today's plan, and never refund a gateway here.
 * Serialize in the same invoice -> subscriber order as collection.
 */
export async function reverseCashTopup(db: PrismaClient, input: Input, reviewerId: string) {
  const { invoiceId, invoiceNumber, amount } = input;
  const reason = input.reason.trim();
  if (reason.length < 5 || reason.length > 300 || !Number.isSafeInteger(amount) || amount <= 0) {
    throw new ReversalConflict('راجع المبلغ واكتب سببًا واضحًا من 5 إلى 300 حرف.');
  }
  return db.$transaction(async (tx: Prisma.TransactionClient) => {
    const [locked] = await tx.$queryRaw<Array<{ userId: string | null }>>`
      SELECT userId FROM invoices WHERE id = ${invoiceId} FOR UPDATE`;
    if (!locked?.userId) throw new ReversalConflict('الفاتورة غير مرتبطة بمشترك.');
    const userId = locked.userId;
    await tx.$queryRaw`SELECT id FROM pppoe_users WHERE id = ${userId} FOR UPDATE`;
    const reviewer = await tx.adminUser.findUnique({
      where: { id: reviewerId }, select: { id: true, username: true, role: true, isActive: true },
    });
    if (!reviewer?.isActive || reviewer.role !== 'SUPER_ADMIN' || reviewer.id !== reviewerId) {
      throw new ReversalConflict('يلزم اعتماد مدير رئيسي نشط.');
    }
    const bill = await tx.invoice.findUnique({
      where: { id: invoiceId },
      select: {
        id: true, invoiceType: true, invoiceNumber: true, amount: true, status: true, userId: true,
        paidAt: true, paidById: true, paymentMethod: true, settlementConfirmedAt: true, settlementConfirmedById: true,
        user: { select: { balance: true, updatedAt: true } },
        payments: { select: { id: true, method: true, status: true, paidAt: true, amount: true, gatewayId: true, notes: true } },
        _count: { select: { paymentAttempts: true, manualPayments: true } },
      },
    });
    const payment = bill?.payments[0];
    if (!bill?.user || bill.id !== invoiceId || bill.userId !== userId || bill.invoiceNumber !== invoiceNumber ||
        bill.invoiceType !== 'TOPUP' || bill.status !== 'PAID' || bill.paymentMethod !== 'cash' ||
        !bill.paidAt || bill.amount !== amount || bill.payments.length !== 1 || !payment ||
        payment.paidAt.getTime() !== bill.paidAt.getTime() || payment.status !== 'completed' ||
        payment.amount !== amount || payment.gatewayId || !['cash', 'collector_cash'].includes(payment.method)) {
      throw new ReversalConflict('يشترط شحن نقدي مسدد ومطابق. راجع حالة الفاتورة وسجل السداد.');
    }
    const now = new Date();
    const date = adenDay(bill.paidAt);
    if (date !== adenDay(now) || bill.paidAt > now || bill.settlementConfirmedAt || bill.settlementConfirmedById ||
        (bill.paidById && await tx.collectorSettlementConfirmation.findUnique({
          where: { collectorId_date: { collectorId: bill.paidById, date } }, select: { id: true },
        }))) {
      throw new ReversalConflict('التصحيح المباشر متاح ليوم التحصيل بتوقيت عدن وقبل اعتماد التوريد فقط.');
    }
    const info = metadata(payment.notes);
    if (info.v !== 1 || info.kind !== 'TOPUP' || info.userId !== userId || typeof info.actorId !== 'string' ||
        !info.actorId || (payment.method === 'collector_cash' && info.actorId !== bill.paidById) ||
        info.credit !== amount || typeof info.before !== 'number' || !Number.isSafeInteger(info.before) ||
        info.before < 0 || info.before + amount !== info.after || info.after !== bill.user.balance ||
        info.userUpdatedAt !== bill.user.updatedAt.toISOString()) {
      throw new ReversalConflict('تغيّر حساب المشترك أو ينقص سجل الشحن. تلزم مطابقة يدوية.');
    }
    if (info.actorId === reviewerId || bill.paidById === reviewerId) {
      throw new ReversalConflict('لا يمكن لمن سجّل الدفعة أو حصّلها أن يعتمد عكسها.');
    }
    if (bill._count.paymentAttempts || bill._count.manualPayments ||
        await tx.paymentProof.count({ where: { invoiceId } }) || await tx.qrisPending.count({ where: { invoiceId } })) {
      throw new ReversalConflict('للفاتورة محاولة دفع أخرى أو إيصال. تلزم مطابقة يدوية.');
    }
    const reference = 'REV-' + invoiceNumber;
    const entries = await tx.transaction.findMany({
      where: { reference: { in: [invoiceNumber, 'INV-' + invoiceNumber, 'TOPUP-' + invoiceNumber, reference] } },
      select: { id: true, type: true, categoryId: true, amount: true, reference: true, pppoeUserId: true, createdBy: true, date: true },
      take: 2,
    });
    const original = entries[0];
    if (entries.length !== 1 || original.reference !== 'INV-' + invoiceNumber || original.type !== 'INCOME' ||
        original.amount !== amount || original.pppoeUserId !== userId || original.createdBy !== info.actorId ||
        original.date.getTime() !== bill.paidAt.getTime()) {
      throw new ReversalConflict('تعذر مطابقة القيد الأصلي أو سبق تصحيحه.');
    }
    const reversed = await tx.invoice.updateMany({
      where: { id: invoiceId, status: 'PAID', settlementConfirmedAt: null },
      data: { status: 'CANCELLED', paymentLink: null, paymentToken: null },
    });
    const receipt = await tx.payment.updateMany({
      where: { id: payment.id, status: 'completed' }, data: { status: 'reversed' },
    });
    const wallet = await tx.pppoeUser.updateMany({
      where: { id: userId, balance: info.after, updatedAt: bill.user.updatedAt }, data: { balance: info.before },
    });
    if (reversed.count !== 1 || receipt.count !== 1 || wallet.count !== 1) {
      throw new ReversalConflict('تغيّر سجل الدفع. أعد تحميل الفاتورة.');
    }
    const entry = {
      v: 1, kind: 'CASH_TOPUP_REVERSAL', invoiceId, invoiceNumber, paymentId: payment.id,
      originalTransactionId: original.id, actorId: info.actorId, reviewerId, reason, amount,
      userId, before: info.after, after: info.before,
    };
    const reversal = await tx.transaction.create({
      data: {
        id: crypto.randomUUID(), type: 'INCOME', amount: -amount, categoryId: original.categoryId,
        date: now, reference, pppoeUserId: userId, customerLinkedAt: now, createdBy: reviewerId,
        description: 'عكس شحن نقدي للفاتورة ' + invoiceNumber, notes: JSON.stringify(entry),
      },
    });
    await tx.activityLog.create({
      data: {
        userId: reviewerId, username: reviewer.username, userRole: reviewer.role,
        module: 'invoice', action: 'INVOICE_TOPUP_REVERSED', description: reversal.description + ' • ' + reason,
        metadata: JSON.stringify({ ...entry, reversalId: reversal.id }),
      },
    });
    return { reference, invoiceNumber, amount };
  }, { isolationLevel: 'Serializable' }).catch((error: unknown) => {
    // MariaDB can reject a second SELECT FOR UPDATE before it sees CANCELLED.
    const dbError = error as { code?: string; meta?: { code?: string } } | null;
    if (dbError?.code === 'P2034' || (dbError?.code === 'P2010' &&
        ['1020', '1205', '1213'].includes(String(dbError.meta?.code)))) {
      throw new ReversalConflict('تغيّر السجل أثناء المراجعة. حدّث الفاتورة قبل إعادة المحاولة.');
    }
    throw error;
  });
}
