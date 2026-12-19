import 'server-only';
import { prisma } from '@/server/db/client';
import { postGatewayInvoice } from '@/server/finance/gateway-invoice';
import { logActivity } from '@/server/services/activity-log.service';

/** Gateway and QRIS both use the shared money and service transaction.
 * Customer delivery and activation are durable tasks owned by that transaction. */
export async function handleInvoicePayment(
  orderId: string,
  status: string,
  gateway: string,
  paymentType: string,
  paidAt: Date | null,
  transactionId: string = '',
  webhookAmount?: number,
) {
  if (['expire', 'cancel', 'deny', 'failed'].includes(status)) {
    // A failed attempt does not cancel the debt or undo a concurrent successful payment.
    await prisma.paymentAttempt.updateMany({
      where: { orderId, gateway, status: { in: ['CREATED', 'PENDING', 'PROCESSING'] } },
      data: { status: status === 'expire' ? 'EXPIRED' : status === 'cancel' ? 'CANCELLED' : 'FAILED' },
    });
    return;
  }
  if (status !== 'settlement' && status !== 'capture') return;
  if (webhookAmount === undefined) throw Error('AMOUNT_MISMATCH');
  const result = await postGatewayInvoice(prisma, {
    orderId, gateway, transactionId, paymentType, amount: webhookAmount, paidAt: paidAt ?? new Date(),
  });
  if (result.state === 'replay') return;

  const { invoice, kind, user } = result;
  const affectsService = ['RENEWAL', 'INSTALLATION', 'PACKAGE'].includes(kind);
  if (affectsService && user) {
    try {
      const { cancelPendingOntTasksForPaidUser } = await import('@/server/services/ont-removal-task.service');
      await cancelPendingOntTasksForPaidUser(user.username);
    } catch { console.warn('[Payment] تعذر إلغاء مهمة سحب الجهاز'); }
  }

  try {
    const { NotificationService } = await import('@/server/services/notifications/dispatcher.service');
    await NotificationService.notifyPaymentReceived({
      amount: invoice.amount, invoiceId: invoice.id, gateway,
      customerName: user?.name || invoice.customerName || 'المشترك',
      customerUsername: user?.username,
    });
  } catch { console.warn('[Payment] تعذر إرسال إشعار الإدارة'); }

  try {
    await logActivity({
      username: user?.username || invoice.customerUsername || 'Customer',
      action: kind === 'TOPUP' ? 'CUSTOMER_TOPUP' : 'PAYMENT_RECEIVED',
      description: 'سداد الفاتورة ' + invoice.invoiceNumber + ' عبر ' + gateway,
      module: 'payment', status: 'success',
      metadata: {
        invoiceId: invoice.id, invoiceNumber: invoice.invoiceNumber, amount: invoice.amount,
        paymentGateway: gateway, paymentType, transactionId, orderId, kind,
      },
    });
  } catch { console.warn('[Payment] تعذر تسجيل إشعار العملية'); }

  if (!user) return;
  try {
    const { notifyCollectorsCustomerPaid } = await import('@/server/services/collector-notification.service');
    await notifyCollectorsCustomerPaid({ userId: user.id, invoiceNumber: invoice.invoiceNumber, amount: invoice.amount });
  } catch { console.warn('[Payment] تعذر إشعار المحصلين'); }

  if (affectsService) {
    try { await creditFirstPaymentReferral(user.id); }
    catch { console.warn('[Payment] تعذرت معالجة مكافأة الإحالة'); }
  }
}

async function creditFirstPaymentReferral(userId: string) {
  const customer = await prisma.pppoeUser.findUnique({
    where: { id: userId }, select: { referredById: true },
  });
  if (!customer?.referredById) return;
  const company = await prisma.company.findFirst({
    select: { referralEnabled: true, referralRewardAmount: true, referralRewardType: true },
  });
  if (!company?.referralEnabled || company.referralRewardType !== 'FIRST_PAYMENT') return;
  const where = { referrerId: customer.referredById, referredId: userId };
  if (await prisma.referralReward.findFirst({ where })) return;
  const payments = await prisma.invoice.count({
    where: { userId, status: 'PAID', invoiceType: { not: 'TOPUP' } },
  });
  if (payments !== 1) return;
  await prisma.referralReward.create({
    data: {
      ...where, amount: company.referralRewardAmount ?? 10000,
      status: 'CREDITED', type: 'FIRST_PAYMENT', creditedAt: new Date(),
    },
  });
}
