import { createHash } from 'node:crypto';
import type { Prisma, PrismaClient, invoice, pppoeUser } from '@prisma/client';
import { classifyInvoice, settleInvoice, SettlementConflict } from './settle-invoice';
import { settlePaymentAttempt } from '@/server/services/payment/payment-attempt.service';

type Lookups = Pick<Prisma.TransactionClient, 'invoice' | 'paymentAttempt' | 'qrisPending'>;
type Callback = {
  orderId: string;
  gateway: string;
  transactionId: string;
  paymentType: string;
  paidAt: Date;
  amount: number;
};

// Fail before sending the customer to a provider. The locked settlement
// revalidates all fields because subscriber status can change during checkout.
export function canOpenGatewayCheckout(
  bill: Pick<invoice, 'userId' | 'invoiceType' | 'amount' | 'additionalFees' | 'baseAmount' | 'addonAmount'>,
  user: Pick<pppoeUser, 'id' | 'status' | 'profileId' | 'balance'> | null,
): boolean {
  if (!user || user.id !== bill.userId || bill.amount <= 0) return false;
  try {
    const kind = classifyInvoice(bill);
    if (kind === 'PACKAGE') return user.status.toLowerCase() === 'active';
    if (kind === 'TOPUP') {
      return (bill.baseAmount === null || bill.baseAmount === bill.amount) &&
        bill.addonAmount === 0 && user.balance + bill.amount <= 2147483647;
    }
    return !!user.profileId;
  } catch (error) {
    if (error instanceof SettlementConflict) return false;
    throw error;
  }
}

/** Stable mappings take precedence. Legacy links may have a time suffix,
 * but an amount or a timestamp alone never identifies a subscriber. */
export async function gatewayInvoiceId(db: Lookups, orderId: string) {
  const attempt = await db.paymentAttempt.findUnique({
    where: { orderId }, select: { orderId: true, invoiceId: true },
  });
  if (attempt) return attempt.orderId === orderId ? attempt.invoiceId : null;
  const qr = await db.qrisPending.findUnique({
    where: { orderId }, select: { orderId: true, invoiceId: true },
  });
  if (qr) return qr.orderId === orderId ? qr.invoiceId : null;
  if (orderId.startsWith('TOPUP-TEMP-')) return null;
  // Both invoiceNumber-timestamp[-hex] and INV-INV-...-timestamp were issued.
  const base = orderId.replace(/-\d{10,}(?:-[a-f0-9]{8})?$/, '');
  const candidates = [...new Set([orderId, base, ...(base.startsWith('INV-INV-') ? [base.slice(4)] : [])])];
  const matches = await db.invoice.findMany({
    where: { invoiceNumber: { in: candidates } }, select: { id: true, invoiceNumber: true }, take: 2,
  });
  return matches.length === 1 && candidates.includes(matches[0].invoiceNumber) ? matches[0].id : null;
}

/** Reserve attempts, settle receipts, and apply service effects in invoice lock order.
 * No gateway, mail, or device I/O occurs during the transaction. */
export async function postGatewayInvoice(db: PrismaClient, callback: Callback) {
  const { orderId, gateway, transactionId, paymentType, paidAt, amount } = callback;
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > 2147483647) throw Error('AMOUNT_MISMATCH');
  const invoiceId = await gatewayInvoiceId(db, orderId);
  if (!invoiceId) throw Error('INVOICE_ORDER_UNRESOLVED');
  const result = await db.$transaction(async tx => {
    const [invoice] = await tx.$queryRaw<Array<{ status: string; amount: number; invoiceType: string; userId: string | null }>>`
      SELECT status, amount, invoiceType, userId FROM invoices WHERE id = ${invoiceId} FOR UPDATE`;
    if (invoice?.userId) {
      await tx.$queryRaw`SELECT id FROM pppoe_users WHERE id = ${invoice.userId} FOR UPDATE`;
    }
    if (!invoice || await gatewayInvoiceId(tx, orderId) !== invoiceId) throw Error('INVOICE_ORDER_UNRESOLVED');
    if (orderId.startsWith('TOPUP-') && invoice.invoiceType !== 'TOPUP') throw Error('INVOICE_TYPE_MISMATCH');

    const attempt = await tx.paymentAttempt.findUnique({ where: { orderId } });
    const qr = await tx.qrisPending.findUnique({ where: { orderId } });
    if (attempt && (attempt.invoiceId !== invoiceId || attempt.gateway !== gateway)) throw Error('PAYMENT_ATTEMPT_CONFLICT');
    if (gateway === 'qris_own' || qr) {
      if (!qr || gateway !== 'qris_own' || qr.id !== transactionId || qr.invoiceId !== invoiceId ||
          qr.baseAmount !== amount || !['received', 'paid'].includes(qr.status)) throw Error('QRIS_RECEIPT_CONFLICT');
    }

    if (invoice.amount !== amount || (attempt && attempt.amount !== amount)) {
      // Commit only the mismatch marker, then fail the delivery outside the transaction.
      await tx.paymentAttempt.updateMany({
        where: { orderId, gateway, invoiceId, status: { in: ['CREATED', 'PROCESSING', 'PENDING'] } },
        data: { status: 'FAILED', mismatchFlagged: true, gatewayAmount: amount, errorMessage: 'AMOUNT_MISMATCH' },
      });
      return null;
    }
    if (invoice.status === 'PAID') {
      // A second order or transaction on a paid invoice needs reconciliation, not a second receipt.
      if (!attempt || attempt.status !== 'PAID' || (attempt.transactionId || '') !== transactionId) {
        throw Error('PAYMENT_ALREADY_SETTLED_ELSEWHERE');
      }
    } else {
      if (!['PENDING', 'OVERDUE'].includes(invoice.status)) throw Error('INVOICE_STATE_CHANGED');
      if (transactionId && await tx.paymentAttempt.findFirst({
        where: { gateway, transactionId, status: 'PAID', NOT: { orderId } }, select: { id: true },
      })) throw Error('PAYMENT_REFERENCE_CONFLICT');
      if (attempt) {
        const claimed = await settlePaymentAttempt({ orderId, gatewayAmount: amount, transactionId, paidAt }, tx);
        if (!claimed.settled) throw Error('PAYMENT_ATTEMPT_CONFLICT');
      } else {
        // Older checkout links and QRIS orders predate reservations. Record their original identity too.
        await tx.paymentAttempt.create({ data: {
          invoiceId, orderId, gateway, transactionId: transactionId || null, amount, gatewayAmount: amount,
          status: 'PAID', paidAt,
        } });
      }
    }
    if (qr?.status === 'received') {
      const confirmed = await tx.qrisPending.updateMany({
        where: { id: qr.id, invoiceId, status: 'received', baseAmount: amount }, data: { status: 'paid' },
      });
      if (confirmed.count !== 1) throw Error('QRIS_RECEIPT_CONFLICT');
    }
    const provider = gateway === 'qris_own' ? null : await tx.paymentGateway.findUnique({
      where: { provider: gateway }, select: { id: true },
    });
    // One external reference may never fund two invoices, even when callbacks
    // arrive on different connections for different customers. The ledger PK is
    // the final concurrency guard and outlives the short-lived webhook log.
    const ledgerId = transactionId
      ? 'gw-' + createHash('sha256').update(JSON.stringify([gateway, transactionId])).digest('hex')
      : undefined;
    const receipt = await settleInvoice(tx, {
      ledgerId,
      gatewayId: provider?.id,
      invoiceId, paidAt, expectedAmount: amount, paymentMethod: 'gateway',
      method: gateway === 'qris_own' ? gateway : gateway + '_' + paymentType,
      notes: 'بوابة الدفع ' + gateway + ' · ' + orderId,
    });
    if (qr) {
      await tx.webhookLog.updateMany({
        where: { orderId, gateway, transactionId: qr.id, status: 'error' },
        data: { success: true, status: 'settlement', errorMessage: null },
      });
    }
    return receipt;
  }, { timeout: 15000 });
  if (!result) throw Error('AMOUNT_MISMATCH');
  return result;
}
