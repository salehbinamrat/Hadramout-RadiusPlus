import { prisma } from '@/server/db/client';
import { postpaidShouldIsolate } from '@/server/services/billing/invoice-schedule';
import { hasServicePromise, serviceInvoiceTypes } from '@/server/services/radius/access-policy';
import { recordAccessTransition, deliverAccessTransition } from '@/server/services/subscriber-access-transition';

export interface RestoreResult {
  username: string;
  restored: boolean;
  message: string;
}

/** Staff repair and scheduled return share the exact-NAS transition. Closing
 * a leave request and restoring its subscriber must succeed or fail together. */
export async function restoreUserAccess(
  userId: string,
  expectedStatuses: string[] = ['isolated', 'stop'],
  logTag = 'RESTORE',
  scope: Record<string, unknown> = {},
  endingRequestId?: string,
): Promise<RestoreResult> {
  const changed = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM pppoe_users WHERE id = ${userId} FOR UPDATE`;
    const user = await tx.pppoeUser.findUnique({
      where: { id: userId, ...scope },
      select: {
        id: true, updatedAt: true, status: true, autoIsolationEnabled: true,
        expiredAt: true, subscriptionType: true, postpaidIsolirMode: true,
      },
    });
    if (!user) return null;
    const now = new Date();
    if (endingRequestId) {
      const done = await tx.suspendRequest.updateMany({
        where: { id: endingRequestId, userId, status: 'APPROVED', endDate: { lte: now } },
        data: { status: 'COMPLETED' },
      });
      if (!done.count) return null;
    }
    if (!expectedStatuses.includes(user.status)) return null;
    if (await tx.suspendRequest.findFirst({
      where: { userId, status: 'APPROVED', startDate: { lte: now }, endDate: { gt: now } },
      select: { id: true },
    })) return null;

    if (endingRequestId && user.autoIsolationEnabled && !await hasServicePromise(tx, userId, now)) {
      const company = await tx.company.findFirst({ select: { gracePeriodDays: true, isolationEnabled: true } });
      if (company?.isolationEnabled !== false) {
        const cutoff = new Date(+now - (company?.gracePeriodDays ?? 0) * 86400000);
        const owing = await tx.invoice.count({
          where: { userId, status: { in: ['PENDING', 'OVERDUE'] }, dueDate: { lt: cutoff },
            paidAt: null, invoiceType: { in: [...serviceInvoiceTypes] } },
        });
        if (user.subscriptionType === 'POSTPAID' ? postpaidShouldIsolate(user, owing, cutoff)
          : owing > 0 || (user.expiredAt && user.expiredAt < cutoff)) return null;
      }
    }
    const res = await tx.pppoeUser.updateMany({
      where: { id: user.id, ...scope, status: user.status, updatedAt: user.updatedAt },
      data: { status: 'active' },
    });
    if (!res.count) return null;
    return recordAccessTransition(tx, userId, 'active');
  }, { isolationLevel: 'ReadCommitted' });

  if (!changed) return { username: userId, restored: false, message: 'المشترك غير مؤهل لاستعادة الخدمة.' };
  await deliverAccessTransition(changed);
  console.log(`[${logTag}] Restored subscriber access`);
  return { username: changed.username, restored: true, message: 'active' };
}
