import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/server/db/client';
import { generateInvoiceNumber } from '@/server/services/billing/invoice.service';
import { companyDate, companyMonthRange, expiryAfterPayment, postpaidDueDate, prepaidDueDate } from '@/server/services/billing/invoice-schedule';
import { resolveSubscriptionMonthlyPrice } from './historical-pricing';

type Tx = Prisma.TransactionClient;
type Requester =
  | { kind: 'customer'; quoteVersion: unknown; profileId?: unknown }
  | { kind: 'admin'; where: Prisma.pppoeUserWhereInput };

export async function renewalSession(headers: Headers) {
  const token = headers.get('authorization')?.replace(/^Bearer /, '');
  if (!token) return null;
  return prisma.customerSession.findFirst({
    where: { token, verified: true, expiresAt: { gte: new Date() } }, select: { userId: true },
  });
}

async function prepare(tx: Tx, userId: string, where: Prisma.pppoeUserWhereInput = {}) {
  const user = await tx.pppoeUser.findFirst({
    where: { AND: [where, { id: userId }] },
    select: {
      id: true, name: true, customerId: true, username: true, phone: true, email: true, address: true,
      area: { select: { name: true } }, status: true, expiredAt: true, discount: true, snapshotMonthlyPrice: true,
      subscriptionType: true, postpaidIsolirMode: true, billingDay: true,
      profile: { select: {
        id: true, name: true, description: true, downloadSpeed: true, uploadSpeed: true, isActive: true,
        ppnActive: true, ppnRate: true, validityUnit: true, validityValue: true,
      } },
    },
  });
  if (!user) return null;
  const invoice = await tx.invoice.findFirst({
    where: { userId, status: { in: ['PENDING', 'OVERDUE'] } },
    orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
    select: { id: true, invoiceNumber: true, dueDate: true, amount: true, paymentLink: true, status: true },
  });
  const unavailable = (reason: string) => ({
    user, status: { canRenew: false as const, reason, invoice, quote: null },
  });
  if (invoice) return unavailable('لديك فاتورة غير مدفوعة. راجعها قبل التجديد.');
  const { profile, expiredAt } = user;
  if (!expiredAt) return unavailable('تاريخ انتهاء الاشتراك غير محدد. راجع الإدارة.');
  if (!['active', 'expired', 'isolated'].includes(user.status.toLowerCase())) {
    return unavailable('حالة الاشتراك تتطلب مراجعة الإدارة.');
  }
  if (!profile?.isActive || profile.validityValue < 1) return unavailable('الباقة غير متاحة للتجديد.');
  const price = resolveSubscriptionMonthlyPrice({ snapshotMonthlyPrice: user.snapshotMonthlyPrice });
  if (price === null) return unavailable('سعر الاشتراك غير مثبت. راجع الإدارة.');
  const discount = user.discount ?? 0;
  const baseAmount = price - discount;
  const taxRate = profile.ppnActive ? profile.ppnRate : 0;
  const amount = Math.round(baseAmount + baseAmount * taxRate / 100);
  if (discount < 0 || taxRate < 0 || taxRate > 100 || amount <= 0 || amount > 2147483647) {
    return unavailable('تحتاج قيمة التجديد إلى مراجعة الإدارة.');
  }
  // As with wallet renewal, never issue an incomplete invoice omitting recurring add-ons.
  if (await tx.customerAddon.findFirst({ where: {
    pppoeUserId: userId, endDate: null, addonType: { isRecurring: true, isActive: true },
  }, select: { id: true } })) return unavailable('بانتظار إصدار فاتورة تشمل رسوم الخدمات الإضافية.');

  const now = new Date();
  const { year, month } = companyDate(now);
  if (user.subscriptionType === 'POSTPAID') {
    // Monthly billing has one period per due month, even when an early
    // payment leaves the existing cut-off date unchanged.
    const { start, end } = companyMonthRange(year, month);
    if (await tx.invoice.findFirst({ where: {
      userId, status: 'PAID', invoiceType: { in: ['MONTHLY', 'RENEWAL'] }, dueDate: { gte: start, lte: end },
    }, select: { id: true } })) return unavailable('تم سداد دورة الفوترة الحالية.');
  }
  const dueDate = user.subscriptionType === 'PREPAID'
    ? prepaidDueDate(expiredAt) : postpaidDueDate(year, month, user.billingDay);
  const newExpiredDate = expiryAfterPayment(user, profile, dueDate, now);
  if (!Number.isFinite(newExpiredDate.getTime()) || newExpiredDate.getUTCFullYear() > 9999) {
    return unavailable('مدة الباقة غير صالحة. راجع الإدارة.');
  }
  const terms = {
    profileId: profile.id, price, discount, baseAmount, taxRate, taxAmount: amount - baseAmount, amount,
    validityValue: profile.validityValue, validityUnit: profile.validityUnit,
    expiredAt, dueDate, subscriptionType: user.subscriptionType, postpaidIsolirMode: user.postpaidIsolirMode,
  };
  // Compare agreed terms, never the continuously moving projection for expired subscriptions.
  const quoteVersion = createHash('sha256').update(JSON.stringify([userId, terms])).digest('hex');
  const unit = profile.validityValue >= 3 && profile.validityValue <= 10
    ? { MINUTES: 'دقائق', HOURS: 'ساعات', DAYS: 'أيام', MONTHS: 'أشهر' }[profile.validityUnit]
    : { MINUTES: 'دقيقة', HOURS: 'ساعة', DAYS: 'يوم', MONTHS: 'شهر' }[profile.validityUnit];
  const validityLabel = user.subscriptionType === 'POSTPAID' && user.postpaidIsolirMode === 'DUE_DATE'
    ? 'حتى موعد الفوترة التالي' : `${profile.validityValue} ${unit}`;
  const quote = {
    ...terms, validityLabel, name: profile.name, downloadSpeed: profile.downloadSpeed, uploadSpeed: profile.uploadSpeed,
    newExpiredDate, quoteVersion,
  };
  return { user, status: { canRenew: true as const, reason: null, invoice: null, quote } };
}

export async function getRenewalStatus(userId: string, scope?: Prisma.pppoeUserWhereInput) {
  return prisma.$transaction(async tx => {
    const state = await prepare(tx, userId, scope);
    if (!state) return null;
    const { status } = state;
    const quote = status.quote;
    return { ...status, packages: quote ? [{
      id: quote.profileId, name: quote.name, downloadSpeed: quote.downloadSpeed, uploadSpeed: quote.uploadSpeed,
      price: quote.price, displayPrice: quote.amount, ppnRate: quote.taxRate, discount: quote.discount,
      validityUnit: quote.validityUnit, validityValue: quote.validityValue, description: state.user.profile?.description,
    }] : [] };
  }, { isolationLevel: 'RepeatableRead' });
}

export async function issueRenewal(userId: string, requester: Requester) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(async tx => {
        // Serialize all issuance for this subscriber *before* taking an MVCC snapshot.
        const [row] = await tx.$queryRaw<{ profileId: string | null }[]>
          `SELECT profileId FROM pppoe_users WHERE id = ${userId} FOR UPDATE`;
        if (row?.profileId) await tx.$queryRaw`SELECT id FROM pppoe_profiles WHERE id = ${row.profileId} LOCK IN SHARE MODE`;
        const state = row && await prepare(tx, userId, requester.kind === 'admin' ? requester.where : {});
        if (!state) return { ok: false as const, code: 404, error: 'المشترك غير متاح.' };
        const { status, user } = state;
        if (!status.canRenew) {
          return { ok: false as const, code: 409, error: status.reason, invoice: status.invoice };
        }
        const { quote } = status;
        if (requester.kind === 'customer' && (requester.quoteVersion !== quote.quoteVersion ||
            (requester.profileId !== undefined && requester.profileId !== quote.profileId))) {
          return { ok: false as const, code: 409, error: 'حدّث بيانات التجديد وراجع المبلغ والصلاحية قبل التأكيد.' };
        }
        const company = await tx.company.findFirst({ select: { name: true, baseUrl: true, phone: true,
          bankAccounts: true, email: true, address: true } });
        const baseUrl = company?.baseUrl || 'http://localhost:3000';
        const paymentToken = randomBytes(32).toString('hex');
        const paymentLink = `${baseUrl}/pay/${paymentToken}`;
        const invoice = await tx.invoice.create({ data: {
          issuedProfileId: quote.profileId,
          issuedProfileName: quote.name,
          issuedProfilePrice: quote.price,
          id: randomUUID(), invoiceNumber: generateInvoiceNumber(), userId, invoiceType: 'RENEWAL',
          customerName: user.name, customerPhone: user.phone, customerUsername: user.username, customerEmail: user.email,
          amount: quote.amount, baseAmount: quote.baseAmount, taxRate: quote.taxRate || null, dueDate: quote.dueDate,
          paymentToken, paymentLink,
          additionalFees: { items: [], renewal: { profileId: quote.profileId, validityValue: quote.validityValue,
            validityUnit: quote.validityUnit, price: quote.price, discount: quote.discount } },
        } });
        return { ok: true as const, invoice, user, company, baseUrl, paymentToken, paymentLink, quote };
      }, { isolationLevel: 'RepeatableRead' });
    } catch (error) {
      if (attempt >= 3 || !['P2002', 'P2034'].includes((error as {code: string}).code)) throw error;
    }
  }
}
