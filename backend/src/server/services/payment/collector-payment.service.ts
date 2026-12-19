import { prisma } from '@/server/db/client';
import { applyCollectorReceipt } from '@/server/finance/collector-receipt';
import { classifyInvoice, settleInvoice, SettlementConflict } from '@/server/finance/settle-invoice';

export async function processCollectorReceipt(
  request: Parameters<typeof applyCollectorReceipt>[1],
  canAccess: Parameters<typeof applyCollectorReceipt>[2]['canAccess'],
) {
  const result = await prisma.$transaction(tx => applyCollectorReceipt(tx, request, {
    canAccess, classify: classifyInvoice, settle: settleInvoice,
  }), { timeout: 15000 });
  if (result.state === 'settled') {
    if (result.kind !== 'TOPUP') {
      try {
        const { cancelPendingOntTasksForPaidUser } = await import('@/server/services/ont-removal-task.service');
        await cancelPendingOntTasksForPaidUser(result.username);
      } catch { console.warn('[Collector] تعذّر تحديث مهمة سحب الجهاز'); }
    }
    try {
      const { NotificationService } = await import('@/server/services/notifications/dispatcher.service');
      await NotificationService.notifyPaymentReceived({
        invoiceId: result.invoiceId, amount: result.amount, customerUsername: result.username,
        gateway: 'collector_' + result.method,
      });
    } catch { console.warn('[Collector] تعذّر إشعار الإدارة بعد السداد'); }
  }
  return result;
}

/** Do not expose internal package metadata or fetch proof images for billing lists. */
export function collectorInvoiceInfo(invoice: { invoiceType: string; additionalFees: unknown }) {
  const labels = {
    RENEWAL: 'تجديد الاشتراك', TOPUP: 'شحن الرصيد دون تمديد', PACKAGE: 'تغيير الباقة',
    INSTALLATION: 'رسوم التركيب', ADDON: 'خدمة إضافية',
  };
  try {
    const collectionKind = classifyInvoice(invoice);
    return { collectionKind, collectionLabel: labels[collectionKind] };
  } catch (error) {
    if (!(error instanceof SettlementConflict)) throw error;
    return { collectionKind: null, collectionLabel: 'تستلزم مراجعة الإدارة' };
  }
}

export async function pendingCollectorTransfers(invoices: Array<{ id: string; status: string }>) {
  const ids = invoices.filter(i => i.status === 'PENDING' || i.status === 'OVERDUE').map(i => i.id);
  const pending = new Set<string>();
  for (let index = 0; index < ids.length; index += 5000) {
    const invoiceId = { in: ids.slice(index, index + 5000) };
    const select = { invoiceId: true } as const;
    const [field, bank] = await Promise.all([
      prisma.paymentProof.findMany({ where: { invoiceId, status: 'pending' }, select }),
      prisma.manualPayment.findMany({ where: { invoiceId, status: 'PENDING' }, select }),
    ]);
    for (const row of [...field, ...bank]) pending.add(row.invoiceId);
  }
  return pending;
}
