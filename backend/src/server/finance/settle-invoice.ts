import type { Prisma } from '@prisma/client';
import { expiryForInvoicePayment } from '@/server/services/billing/first-period';
import { serviceInvoiceTypes } from '@/server/services/radius/access-policy';
import { expiryAfterPayment, postpaidShouldIsolate } from '@/server/services/billing/invoice-schedule';
import { bookInvoiceReceipt } from './invoice-receipt';
import { hasOpenGatewayPayment, hasPendingProof } from './payment-reservation';

type Tx = Prisma.TransactionClient;
type Bill = { invoiceType: string; additionalFees: unknown };
type Kind = 'TOPUP' | 'PACKAGE' | 'INSTALLATION' | 'RENEWAL';
type SettlementInput = {
  invoiceId: string;
  method: string;
  paymentMethod: string;
  notes: string;
  paidAt: Date;
  actorId?: string | null;
  paidById?: string | null;
  collectorProof?: string | null;
  gatewayId?: string | null;
  ledgerId?: string;
  expectedAmount?: number;
  expectedUserId?: string;
  expectedUpdatedAt?: Date;
  manualRenewalProfileId?: string;
  canAccess?: (user: { areaId: string | null; routerId: string | null }) => boolean;
};

export class SettlementConflict extends Error {
  constructor(message: string, readonly status = 409) { super(message); }
}

function packageChange(bill: Bill) {
  const fees = bill.additionalFees as { items?: { metadata?: Record<string, unknown> }[] } | null;
  const changes = Array.isArray(fees?.items) ? fees.items.map(i => i?.metadata).filter(
    m => m?.type === 'package_change' || m?.type === 'package_upgrade',
  ) : [];
  if (!changes.length) return null;
  const pkg = changes[0];
  if (bill.invoiceType !== 'ADDON' || changes.length !== 1 || !pkg ||
      typeof pkg.newPackageId !== 'string' || !pkg.newPackageId.trim()) {
    throw new SettlementConflict('بيانات تغيير الباقة غير متطابقة. راجع الفاتورة.');
  }
  return { id: pkg.newPackageId, oldId: pkg.oldPackageId };
}

export function classifyInvoice(bill: Bill): Kind {
  if (packageChange(bill)) return 'PACKAGE';
  switch (bill.invoiceType) {
    case 'TOPUP': return 'TOPUP';
    case 'INSTALLATION': return 'INSTALLATION';
    case 'MONTHLY':
    case 'RENEWAL': return 'RENEWAL';
    default: throw new SettlementConflict('نوع الفاتورة لا يملك إجراء تسوية معتمدًا. راجع الإدارة.');
  }
}

async function categoryId(tx: Tx, kind: Kind) {
  const [id, name] = kind === 'TOPUP'
    ? ['cat-income-topup', 'شحن الرصيد'] : ['cat-income-pppoe', 'سداد الاشتراكات'];
  // Older seeded databases use a different name for the same fixed ID.
  const category = await tx.transactionCategory.findUnique({ where: { id } })
    ?? await tx.transactionCategory.upsert({ where: { name }, update: {}, create: { id, name, type: 'INCOME' } });
  if (category.type !== 'INCOME' || !category.isActive || (kind === 'TOPUP' && category.name !== name)) {
    throw new SettlementConflict('راجع تصنيف القيد المالي قبل السداد.');
  }
  return category.id;
}

const selectUser = {
  id: true, username: true, name: true, areaId: true, routerId: true, profileId: true,
  status: true, createdAt: true, updatedAt: true, expiredAt: true, balance: true,
  billingDay: true, subscriptionType: true, postpaidIsolirMode: true,
  profile: { select: { validityUnit: true, validityValue: true } },
} as const;

/**
 * Each entry point owns one outer transaction. Lock invoice -> subscriber
 * before a snapshot read (including when an entry point locks these first).
 * Only the winner of the transition writes money, service, or durable jobs.
 * Never call a device or send a message while holding these locks.
 */
export async function settleInvoice(tx: Tx, input: SettlementInput) {
  const { invoiceId, paidAt, method, paymentMethod, notes } = input;
  const actorId = input.actorId ?? input.paidById ?? null;
  const [locked] = await tx.$queryRaw<Array<{userId: string | null}>>`
    SELECT userId FROM invoices WHERE id = ${invoiceId} FOR UPDATE`;
  if (!locked) throw new SettlementConflict('الفاتورة غير موجودة.', 404);
  if (!locked.userId || (input.expectedUserId && input.expectedUserId !== locked.userId)) {
    throw new SettlementConflict('تحقق من ارتباط الفاتورة بالمشترك الصحيح.');
  }
  await tx.$queryRaw`SELECT id FROM pppoe_users WHERE id = ${locked.userId} FOR UPDATE`;
  const invoice = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
  const user = await tx.pppoeUser.findUnique({ where: { id: locked.userId }, select: selectUser });
  if (!user || invoice.id !== invoiceId || user.id !== invoice.userId ||
      (input.canAccess && !input.canAccess(user))) {
    throw new SettlementConflict('الفاتورة خارج النطاق المتاح.', 403);
  }
  const kind = classifyInvoice(invoice);
  if (input.manualRenewalProfileId && invoice.invoiceType !== 'RENEWAL') {
    throw new SettlementConflict('لا يمكن تبديل باقة من مسار سداد آخر.');
  }
  if (invoice.amount <= 0 || !Number.isFinite(paidAt.getTime()) ||
      (input.expectedAmount !== undefined && input.expectedAmount !== invoice.amount)) {
    throw new SettlementConflict('تحقق من المبلغ وتاريخ السداد.');
  }
  if (invoice.status === 'PAID') {
    const payment = await tx.payment.findUnique({ where: { invoiceId } });
    if (!payment || payment.status !== 'completed' || payment.method !== method ||
        payment.amount !== invoice.amount || (input.paidById ?? null) !== invoice.paidById ||
        paymentMethod !== invoice.paymentMethod) {
      throw new SettlementConflict('سُجّلت دفعة أخرى لهذه الفاتورة. راجع القيد.');
    }
    await bookInvoiceReceipt(tx, invoice, method, paidAt);
    return { state: 'replay', kind, invoice, user, wasDisabled: false, newExpiredAt: user.expiredAt } as const;
  }
  if (!['PENDING', 'OVERDUE'].includes(invoice.status) || invoice.paidAt ||
      (input.expectedUpdatedAt && input.expectedUpdatedAt.getTime() !== invoice.updatedAt.getTime())) {
    throw new SettlementConflict('تغيّرت الفاتورة أو أُلغيت. حدّث القائمة.');
  }
  if (await hasPendingProof(tx, invoiceId) ||
      (paymentMethod !== 'gateway' && await hasOpenGatewayPayment(tx, invoiceId))) {
    throw new SettlementConflict('يوجد إثبات أو طلب سداد قيد المعالجة. راجعه أولًا.');
  }
  const claim = await tx.invoice.updateMany({
    where: { id: invoiceId, status: { in: ['PENDING','OVERDUE'] }, userId: user.id,
      amount: invoice.amount, updatedAt: invoice.updatedAt, paidAt: null },
    data: { status: 'PAID', paidAt, paidById: input.paidById ?? null,
      paymentMethod, collectorProof: input.collectorProof ?? null },
  });
  if (claim.count !== 1) throw new SettlementConflict('تغيّرت الفاتورة أثناء التحصيل.');
  // A receipt fulfills only the promise made for this exact bill.
  await tx.paymentPromise.updateMany({
    where: { pppoeUserId: user.id, invoiceId, status: 'active' },
    data: { status: 'fulfilled' },
  });
  // Payment may clear a billing hold, never a staff block or an approved leave.
  // Evaluate the effective end state after the new expiry and receipt are known.
  let wasDisabled = false;
  let newExpiredAt = user.expiredAt;
  let profileId = user.profileId;
  let change: Prisma.pppoeUserUncheckedUpdateManyInput;
  if (kind === 'TOPUP') {
    if (user.balance + invoice.amount > 2147483647 ||
        (invoice.baseAmount != null && invoice.baseAmount !== invoice.amount) || invoice.addonAmount !== 0) {
      throw new SettlementConflict('راجع قيمة الشحن وحدود رصيد المحفظة.');
    }
    change = { balance: { increment: invoice.amount } };
  } else if (kind === 'PACKAGE') {
    const pkg = packageChange(invoice)!;
    const target = await tx.pppoeProfile.findUnique({ where: { id: pkg.id } });
    if (!target?.isActive || target.id === user.profileId || user.status.toLowerCase() !== 'active' ||
        (pkg.oldId !== undefined && pkg.oldId !== user.profileId)) {
      throw new SettlementConflict('تغيّرت الباقة أو حالة المشترك. أعد مراجعة الطلب.');
    }
    profileId = target.id;
    change = { profileId, snapshotMonthlyPrice: invoice.baseAmount ?? target.price };
  } else {
    const selected = input.manualRenewalProfileId ? await tx.pppoeProfile.findUnique({
      where: { id: input.manualRenewalProfileId, isActive: true },
      select: { id: true, price: true, validityUnit: true, validityValue: true },
    }) : null;
    let plan = selected ?? user.profile;
    // A published customer renewal includes the agreed duration. Editing the
    // catalogue later must not change what the customer has already ordered.
    const issued = (invoice.additionalFees as { renewal?: {
      profileId: string; validityUnit: NonNullable<typeof plan>['validityUnit']; validityValue: number;
    } } | null)?.renewal;
    if (invoice.invoiceType === 'RENEWAL' && issued) {
      if (selected || !user.profile || issued.profileId !== user.profileId ||
          !['MONTHS', 'DAYS', 'HOURS', 'MINUTES'].includes(issued.validityUnit) ||
          !Number.isSafeInteger(issued.validityValue) || issued.validityValue < 1) {
        throw new SettlementConflict('تغيّرت باقة المشترك أو مدة التجديد. راجع الفاتورة.');
      }
      plan = { ...user.profile, validityValue: issued.validityValue, validityUnit: issued.validityUnit };
    }
    if (!plan || (input.manualRenewalProfileId && !selected)) {
      throw new SettlementConflict('خطة المشترك غير متاحة للتجديد.');
    }
    if (selected) profileId = selected.id;
    if (invoice.invoiceType === 'RENEWAL') {
      // An explicit extension is not the already-running first period.
      newExpiredAt = expiryAfterPayment(user, plan, selected ? null : invoice.dueDate, selected ? paidAt : new Date());
    } else if (kind !== 'INSTALLATION' || user.subscriptionType !== 'POSTPAID') {
      newExpiredAt = await expiryForInvoicePayment(tx, user, invoiceId, invoice.dueDate, plan, new Date());
    }
    const now = new Date();
    if (['isolated', 'expired'].includes(user.status.toLowerCase())) {
      const suspension = await tx.suspendRequest.findFirst({
        where: { userId: user.id, status: 'APPROVED', startDate: { lte: now }, endDate: { gt: now } },
        select: { id: true },
      });
      wasDisabled = !suspension;
      if (wasDisabled && user.subscriptionType === 'POSTPAID') {
        const policy = await tx.company.findFirst({ select: { gracePeriodDays: true, isolationEnabled: true } });
        if (policy?.isolationEnabled !== false) {
          const cutoff = new Date(+now - (policy?.gracePeriodDays ?? 0) * 86400000);
          const remaining = await tx.invoice.count({
            where: { userId: user.id, invoiceType: { in: [...serviceInvoiceTypes] },
              status: 'OVERDUE', paidAt: null, dueDate: { lt: cutoff } },
          });
          wasDisabled = !postpaidShouldIsolate({ ...user, expiredAt: newExpiredAt }, remaining, cutoff);
        }
      }
    }
    change = {
      expiredAt: newExpiredAt, lastPaymentDate: paidAt, ...(wasDisabled && { status: 'active' }),
      ...(selected && { profileId, snapshotMonthlyPrice: selected.price }),
    };
  }
  const applied = await tx.pppoeUser.updateMany({
    where: { id: user.id, updatedAt: user.updatedAt, balance: user.balance, profileId: user.profileId,
      expiredAt: user.expiredAt, status: user.status }, data: change,
  });
  if (applied.count !== 1) throw new SettlementConflict('تغيّرت بيانات المشترك. أعد المحاولة.');
  const updated = await tx.pppoeUser.findUniqueOrThrow({ where: { id: user.id }, select: selectUser });
  if (updated.status === 'active' && (kind === 'INSTALLATION' || wasDisabled)) {
    await tx.registrationRequest.updateMany({
      where: { pppoeUserId: user.id, status: 'INSTALLED', OR: [{ invoiceId }, { invoiceId: null }] },
      data: { status: 'ACTIVE' },
    });
  }
  const paymentNotes = JSON.stringify({
    v: 1, kind, userId: user.id, actorId, notes, userUpdatedAt: updated.updatedAt.toISOString(),
    ...(kind === 'TOPUP' ? { before: user.balance, after: updated.balance, credit: invoice.amount }
      : { oldProfileId: user.profileId, profileId, oldExpiredAt: user.expiredAt, newExpiredAt, oldStatus: user.status }),
  });
  const category = await categoryId(tx, kind);
  try {
    await bookInvoiceReceipt(tx, invoice, method, paidAt, {
      categoryId: category, actorId, userId: user.id, notes, paymentNotes, gatewayId: input.gatewayId, ledgerId: input.ledgerId,
    });
  } catch (e) {
    if (e instanceof Error && /^INVOICE_(LEDGER|PAYMENT)_/.test(e.message)) {
      throw new SettlementConflict('توجد حركة سابقة تحتاج إلى مطابقة قبل السداد.');
    }
    throw e;
  }
  const operations: string[] = [];
  if (kind === 'TOPUP') operations.push('payment_topup');
  else {
    if (updated.status === 'active' && (wasDisabled || profileId !== user.profileId)) operations.push('payment_activate');
    if (newExpiredAt) operations.push('payment_wa', 'payment_email', 'payment_push');
    if (kind !== 'PACKAGE') operations.push('payment_first');
  }
  const payload = { kind, userId: user.id, username: user.username, routerId: user.routerId,
    profileId, newExpiredAt: newExpiredAt?.toISOString() ?? null, wasDisabled, profileChanged: user.profileId !== profileId };
  const tasks = await tx.externalTask.createMany({ data: operations.map(operation => ({
    entityType: 'invoice', entityId: invoiceId, operation, payload, nextRetryAt: new Date(),
  })) });
  if (tasks.count !== operations.length) throw new SettlementConflict('تعذّر حفظ مهام التفعيل والإشعار.');
  const paid = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
  return { state: 'settled', kind, invoice: paid, user: updated, wasDisabled, newExpiredAt } as const;
}
