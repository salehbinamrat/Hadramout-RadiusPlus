import type { Prisma } from '@prisma/client';
import { ADEN_OFFSET_MS } from './aden-period';
import { prepaidDueDate } from '@/server/services/billing/invoice-schedule';
import { settleInvoice, SettlementConflict } from './settle-invoice';

type Candidate = {
  id: string;
  updatedAt: Date;
  expiredAt: Date | null;
  snapshotMonthlyPrice: number | null;
  profileId: string | null;
  profile: { ppnActive: boolean; ppnRate: number } | null;
};

/** A wallet debit consumes an existing receipt. It must not bring new cash
 * into the till or settle any other open order belonging to this customer. */
export async function payRenewalFromWallet(tx: Prisma.TransactionClient, candidate: Candidate, now: Date) {
  const userId = candidate.id;
  const [open, other] = await tx.$queryRaw<{id: string; amount: number; dueDate: Date; invoiceType: string}[]>`
    SELECT id, amount, dueDate, invoiceType FROM invoices
    WHERE userId = ${userId} AND status IN ('PENDING','OVERDUE')
      AND invoiceType IN ('RENEWAL','MONTHLY','INSTALLATION')
    ORDER BY dueDate, id LIMIT 2 FOR UPDATE`;
  await tx.$queryRaw`SELECT id FROM pppoe_users WHERE id = ${userId} FOR UPDATE`;
  const user = await tx.pppoeUser.findUnique({
    where: { id: userId },
    select: { name: true, username: true, updatedAt: true, expiredAt: true, discount: true, balance: true,
      autoRenewal: true, subscriptionType: true, status: true, profileId: true, snapshotMonthlyPrice: true,
      profile: { select: { id: true, name: true, ppnActive: true, ppnRate: true, isActive: true } } },
  });
  if (!user || !user.autoRenewal || user.subscriptionType !== 'PREPAID' || !user.profile?.isActive ||
      !['active','isolated'].includes(user.status) || user.updatedAt.getTime() !== candidate.updatedAt.getTime() ||
      !user.expiredAt || user.expiredAt.getTime() !== candidate.expiredAt?.getTime() ||
      user.expiredAt.getTime() > now.getTime() + 3 * 86400000 ||
      user.profileId !== candidate.profileId || user.snapshotMonthlyPrice === null ||
      user.snapshotMonthlyPrice !== candidate.snapshotMonthlyPrice ||
      user.profile.ppnActive !== candidate.profile?.ppnActive || user.profile.ppnRate !== candidate.profile.ppnRate) {
    return null;
  }
  // A one-day plan remains in the lead window even after it renews.
  // A second cron invocation on the same Aden day must not debit again.
  const localNow = new Date(now.getTime() + ADEN_OFFSET_MS);
  const dayStart = new Date(Date.UTC(localNow.getUTCFullYear(), localNow.getUTCMonth(), localNow.getUTCDate()) - ADEN_OFFSET_MS);
  if (await tx.invoice.findFirst({ where: {
    userId, status: 'PAID', paymentMethod: 'wallet', invoiceType: 'RENEWAL', paidAt: { gte: dayStart },
  }, select: { id: true } })) return null;
  const due = prepaidDueDate(user.expiredAt);
  const baseAmount = Math.max(0, user.snapshotMonthlyPrice - (user.discount || 0));
  const rate = user.profile.ppnActive ? user.profile.ppnRate : 0;
  const amount = Math.round(baseAmount + (baseAmount * rate / 100));
  if (user.balance < amount || amount < 1) return null;
  if (other || (open && (open.invoiceType !== 'RENEWAL' || open.amount !== amount ||
      prepaidDueDate(open.dueDate).getTime() !== due.getTime()))) {
    throw new SettlementConflict('يستلزم التجديد مطابقة الفواتير المفتوحة أو مبلغ الدورة.');
  }
  if (!open && await tx.customerAddon.findFirst({ where: {
    pppoeUserId: userId, endDate: null, addonType: { isRecurring: true, isActive: true },
  }, select: { id: true } })) {
    throw new SettlementConflict('بانتظار إصدار فاتورة تشمل رسوم الخدمات الإضافية.');
  }
  const invoiceId = open?.id ?? crypto.randomUUID();
  if (!open) await tx.invoice.create({ data: {
    issuedProfileId: user.profile.id,
    issuedProfileName: user.profile.name,
    issuedProfilePrice: user.snapshotMonthlyPrice,
    id: invoiceId, invoiceNumber: 'AUTO-' + invoiceId, userId, dueDate: due, amount, baseAmount,
    taxRate: rate || null, invoiceType: 'RENEWAL', customerName: user.name, customerUsername: user.username,
  } });
  const debit = await tx.pppoeUser.updateMany({
    where: { id: userId, updatedAt: user.updatedAt, balance: { gte: amount } }, data: { balance: { decrement: amount } },
  });
  if (debit.count !== 1) throw new SettlementConflict('تغيّر رصيد المحفظة.');
  const receipt = await settleInvoice(tx, {
    invoiceId, expectedAmount: amount, expectedUserId: userId, method: 'wallet', paymentMethod: 'wallet',
    paidAt: now, notes: 'تجديد تلقائي من رصيد المشترك',
  });
  if (receipt.state !== 'settled' || receipt.kind !== 'RENEWAL' || receipt.user.balance !== user.balance - amount) {
    throw new SettlementConflict('تعذّرت مطابقة رصيد التجديد.');
  }
  // Cash was already posted at top-up. Offset the draw against the wallet
  // category while keeping a positive, traceable service invoice posting.
  const topup = await tx.transactionCategory.upsert({
    where: { name: 'شحن الرصيد' }, update: {},
    create: { id: 'cat-income-topup', name: 'شحن الرصيد', type: 'INCOME' },
  });
  if (topup.type !== 'INCOME' || !topup.isActive) throw new SettlementConflict('راجع تصنيف شحن الرصيد.');
  await tx.transaction.create({ data: {
    id: crypto.randomUUID(), categoryId: topup.id, pppoeUserId: userId,
    type: 'INCOME', amount: -amount, date: now, reference: 'AUTO-RENEW-' + receipt.invoice.invoiceNumber,
    description: 'تحويل داخلي من المحفظة لسداد ' + receipt.invoice.invoiceNumber,
    notes: JSON.stringify({ invoiceId, before: user.balance, after: receipt.user.balance }),
  } });
  return receipt;
}
