import 'server-only'
import { hasOpenGatewayPayment, hasPendingProof } from '@/server/finance/payment-reservation';
import crypto from 'crypto';
import { prisma } from '@/server/db/client';
import { staticToDynamic, generateUniqueAmountSafeAsync } from '@/lib/qris';

const QRIS_TTL_MS = 60 * 60 * 1000; // 60 menit

export class QrisUnavailableError extends Error {}

export interface QrisPayment {
  orderId: string;
  qrString: string;
  baseAmount: number;
  uniqueAmount: number;
  expiresAt: Date;
  /** Hosted page that shows the QR and follows the payment. */
  paymentUrl: string;
}

/**
 * QRIS Mandiri as an entry in a payment-gateway list, or null when it is not
 * set up. It is not a paymentGateway row, so lists add it explicitly.
 */
export async function qrisOwnOption() {
  if (!(await qrisOwnAvailable())) return null;
  return { id: 'qris_own', name: 'QRIS (جميع المحافظ الإلكترونية والبنوك)', provider: 'qris_own', isActive: true };
}

/** Whether QRIS Mandiri is set up, for offering it as a payment option. */
export async function qrisOwnAvailable(): Promise<boolean> {
  const company = await prisma.company.findFirst({ select: { qrisEnabled: true, qrisStaticCode: true } });
  return !!company?.qrisEnabled && !!company.qrisStaticCode;
}

/**
 * Creates a QRIS Mandiri payment for any order. The orderId decides what
 * is settled when the payment arrives (see settleOrder): INV- invoice,
 * EVC- voucher order, TOPUP- balance top-up, or an agent deposit id.
 *
 * The QR is dynamic: the amount (bill + a unique 1-999 code) is inside it,
 * so the payer cannot type a different number. An unexpired QR for the
 * same order is reused instead of creating a second one.
 */
export async function createQrisPayment(params: {
  orderId: string;
  baseAmount: number;
  invoiceId?: string | null;
  userId?: string | null;
  /** Relative path the QR page links back to after payment. */
  returnPath?: string;
}): Promise<QrisPayment> {
  const company = await prisma.company.findFirst({
    select: { qrisEnabled: true, qrisStaticCode: true, qrisUniqueMin: true, qrisUniqueMax: true, baseUrl: true },
  });
  if (!company?.qrisEnabled || !company.qrisStaticCode) {
    throw new QrisUnavailableError('لم يتم إعداد QRIS Mandiri بعد. افتح لوحة الإدارة ← بوابات الدفع ← QRIS Mandiri.');
  }

  const base = (company.baseUrl || '').replace(/\/+$/, '');
  const back = params.returnPath && params.returnPath.startsWith('/') && !params.returnPath.startsWith('//') ? params.returnPath : '';
  const pageUrl = (orderId: string) =>
    `${base}/pay/qris/${encodeURIComponent(orderId)}${back ? `?back=${encodeURIComponent(back)}` : ''}`;

  const now = new Date();
  const existing = await prisma.qrisPending.findUnique({ where: { orderId: params.orderId } });
  if (existing?.status === 'pending' && existing.expiresAt > new Date(now.getTime() + 60_000) && existing.baseAmount === params.baseAmount) {
    return {
      orderId: existing.orderId,
      qrString: existing.qrString,
      baseAmount: existing.baseAmount,
      uniqueAmount: existing.uniqueAmount,
      expiresAt: existing.expiresAt,
      paymentUrl: pageUrl(existing.orderId),
    };
  }
  if (existing?.status === 'received' || existing?.status === 'paid') {
    throw new QrisUnavailableError('تم سداد هذا الطلب مسبقاً.');
  }

  const uniqueAmount = await generateUniqueAmountSafeAsync(
    params.baseAmount,
    params.orderId,
    async (amt) =>
      !!(await prisma.qrisPending.findFirst({
        where: { uniqueAmount: amt, NOT: { orderId: params.orderId }, OR: [
          { status: 'pending', expiresAt: { gt: new Date() } }, { status: 'received' },
          { status: 'paid', paidAt: { gt: new Date(Date.now() - 30 * 60 * 1000) } },
        ] },
        select: { id: true },
      })),
    company.qrisUniqueMin ?? 1,
    company.qrisUniqueMax ?? 999,
  );
  const qrString = staticToDynamic(company.qrisStaticCode, uniqueAmount);
  const expiresAt = new Date(now.getTime() + QRIS_TTL_MS);
  const data = {
    invoiceId: params.invoiceId ?? null,
    userId: params.userId ?? null,
    baseAmount: params.baseAmount,
    uniqueAmount,
    qrString,
    status: 'pending',
    expiresAt,
    sourceApp: null,
    paidAt: null,
  };

  // An expired QR for the same order is replaced in place (orderId is unique).
  await prisma.$transaction(async tx => {
    if (params.invoiceId) {
      const [invoice] = await tx.$queryRaw<Array<{ amount: number; status: string; userId: string | null }>>`
        SELECT amount, status, userId FROM invoices WHERE id = ${params.invoiceId} FOR UPDATE`;
      if (!invoice || !['PENDING', 'OVERDUE'].includes(invoice.status) ||
          invoice.amount !== params.baseAmount || invoice.userId !== (params.userId ?? null) ||
          await hasPendingProof(tx, params.invoiceId) || await hasOpenGatewayPayment(tx, params.invoiceId)) {
        throw new QrisUnavailableError('يوجد طلب دفع سابق أو تغيّرت الفاتورة.');
      }
    }
    if (existing) {
      const refreshed = await tx.qrisPending.updateMany({
        where: { id: existing.id, status: { in: ['expired', 'pending'] }, updatedAt: existing.updatedAt },
        data,
      });
      if (!refreshed.count) throw new QrisUnavailableError('تغيّرت حالة الطلب.');
    } else {
      await tx.qrisPending.create({ data: { id: crypto.randomUUID(), orderId: params.orderId, ...data } });
    }
  });

  try {
    await prisma.webhookLog.create({
      data: {
        id: crypto.randomUUID(),
        gateway: 'qris_own',
        orderId: params.orderId,
        status: 'pending',
        amount: uniqueAmount,
        payload: JSON.stringify({ type: 'qris_own', baseAmount: params.baseAmount, uniqueAmount }),
        success: true,
      },
    });
  } catch (e) {
    console.error('[QRIS] webhook log failed:', e);
  }

  return { orderId: params.orderId, qrString, baseAmount: params.baseAmount, uniqueAmount, expiresAt, paymentUrl: pageUrl(params.orderId) };
}
