import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { checkPermission, requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { canAccessPppoeRecord } from '@/server/auth/tenant-scope';
import { prisma } from '@/server/db/client';
import { settleInvoice, SettlementConflict } from '@/server/finance/settle-invoice';
import { generateInvoiceNumber } from '@/server/services/billing/invoice.service';

const inputSchema = z.object({
  profileId: z.string().trim().min(1).max(191),
  idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{12,100}$/).optional(),
  expectedExpiredAt: z.string().datetime({ offset: true }).nullable().optional(),
  expectedAmount: z.number().int().positive().optional(),
  expectedProfileUpdatedAt: z.string().datetime({ offset: true }).optional(),
});

const receiptSchema = z.object({
  v: z.literal(1), kind: z.literal('RENEWAL'), userId: z.string(), actorId: z.string(),
  oldProfileId: z.string().nullable(), profileId: z.string(),
  oldExpiredAt: z.string().nullable(), newExpiredAt: z.string().datetime(),
});

const DAY = 86_400_000;

// One key per confirmation, including every retry after a lost HTTP response.
// The existing invoice primary key persists the request identity without a second ledger.
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requirePermission('customers.edit');
    if (!auth.authorized) return auth.response;
    const finance = await checkPermission(auth.userId, 'invoices.edit');
    if (!finance.authorized) return finance.response;
    const scope = await resolveSessionOperatorScope(auth.session);
    const { id } = await context.params;
    const parsed = inputSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new SettlementConflict('راجع الباقة وبيانات التجديد.', 400);
    const { profileId, idempotencyKey, expectedExpiredAt, expectedAmount, expectedProfileUpdatedAt } = parsed.data;
    const invoiceId = 'ext-' + (idempotencyKey
      ? createHash('sha256').update(JSON.stringify([auth.userId, idempotencyKey])).digest('hex')
      : randomUUID());

    const result = await prisma.$transaction(async tx => {
      // Match the settlement lock order. READ COMMITTED lets a waiter see the
      // first confirmation after it obtains the subscriber lock.
      await tx.$queryRaw`SELECT id FROM invoices WHERE id = ${invoiceId} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM pppoe_users WHERE id = ${id} FOR UPDATE`;
      const user = await tx.pppoeUser.findUnique({
        where: { id },
        select: { id: true, username: true, name: true, phone: true, email: true, status: true,
          routerId: true, areaId: true, discount: true, expiredAt: true, profileId: true },
      });
      if (!user || user.id !== id || !canAccessPppoeRecord(scope, user)) {
        throw new SettlementConflict('المشترك غير متاح.', 403);
      }

      const previous = await tx.invoice.findUnique({ where: { id: invoiceId },
        select: { userId: true, status: true, invoiceType: true, amount: true } });
      const paidAt = new Date();
      const priorExpiry = expectedExpiredAt ? new Date(expectedExpiredAt).toISOString() : expectedExpiredAt;
      if (previous) {
        if (previous.userId !== id || previous.status !== 'PAID' || previous.invoiceType !== 'RENEWAL') {
          throw new SettlementConflict('رقم العملية مرتبط بفاتورة أخرى. راجع السجل.');
        }
      } else {
        if (!['active', 'expired', 'isolated', 'suspended', 'blocked', 'stop'].includes(user.status.toLowerCase())) {
          throw new SettlementConflict('حالة المشترك لا تسمح بالتجديد.');
        }
        if (priorExpiry !== undefined && priorExpiry !== (user.expiredAt?.toISOString() ?? null)) {
          throw new SettlementConflict('تغيرت صلاحية الاشتراك. حدّث بيانات المشترك قبل التجديد.');
        }
        const open = await tx.invoice.findFirst({
          where: { userId: id, status: { in: ['PENDING', 'OVERDUE'] },
            invoiceType: { in: ['MONTHLY', 'RENEWAL', 'INSTALLATION'] } },
          select: { id: true },
        });
        if (open) throw new SettlementConflict('توجد فاتورة اشتراك مفتوحة. سدّدها من الفواتير أولًا.');
        // Legacy clients have no stable key or version. Refuse an ambiguous
        // repeat while a recent manual extension is active, even across midnight.
        if ((!idempotencyKey || priorExpiry === undefined) && user.expiredAt && user.expiredAt > paidAt &&
            await tx.invoice.findFirst({ where: { userId: id, invoiceType: 'RENEWAL', status: 'PAID',
              id: { startsWith: 'ext-' }, paidAt: { gt: new Date(paidAt.getTime() - DAY) } }, select: { id: true } })) {
          throw new SettlementConflict('سُجّل تجديد حديث. راجع الفاتورة أو حدّث التطبيق قبل تجديد آخر.');
        }
        await tx.$queryRaw`SELECT id FROM pppoe_profiles WHERE id = ${profileId} LOCK IN SHARE MODE`;
        const profile = await tx.pppoeProfile.findUnique({ where: { id: profileId },
          select: { id: true, name: true, isActive: true, price: true, ppnActive: true, ppnRate: true, validityValue: true, updatedAt: true } });
        if (!profile?.isActive || profile.id !== profileId || profile.validityValue < 1) {
          throw new SettlementConflict('الباقة غير متاحة للتجديد.');
        }
        const baseAmount = Math.max(0, profile.price - (user.discount ?? 0));
        const taxRate = profile.ppnActive && profile.ppnRate > 0 ? profile.ppnRate : null;
        const amount = Math.round(baseAmount + baseAmount * (taxRate ?? 0) / 100);
        if (amount <= 0 || amount > 2147483647 || (user.discount ?? 0) < 0 ||
            (expectedAmount !== undefined && expectedAmount !== amount) ||
            (expectedProfileUpdatedAt && new Date(expectedProfileUpdatedAt).getTime() !== profile.updatedAt.getTime())) {
          throw new SettlementConflict('راجع سعر الباقة والخصم والضريبة قبل تسجيل السداد.');
        }
        const company = await tx.company.findFirst({ select: { baseUrl: true } });
        const baseUrl = company?.baseUrl || process.env.NEXT_PUBLIC_APP_URL || new URL(request.url).origin;
        const paymentToken = randomBytes(32).toString('hex');
        await tx.invoice.create({ data: {
          issuedProfileId: profile.id,
          issuedProfileName: profile.name,
          issuedProfilePrice: profile.price,
          id: invoiceId, invoiceNumber: generateInvoiceNumber(), invoiceType: 'RENEWAL', userId: id,
          status: 'PENDING', amount, baseAmount, taxRate, dueDate: paidAt, paymentToken,
          paymentLink: baseUrl.replace(/\/$/, '') + '/pay/' + paymentToken,
          customerName: user.name, customerPhone: user.phone, customerUsername: user.username, customerEmail: user.email,
        } });
      }

      const receipt = await settleInvoice(tx, {
        invoiceId, actorId: auth.userId, expectedUserId: id, expectedAmount,
        manualRenewalProfileId: profileId, method: 'cash', paymentMethod: 'cash', paidAt,
        notes: 'تجديد يدوي مدفوع نقدًا', canAccess: target => canAccessPppoeRecord(scope, target),
      });
      const payment = await tx.payment.findUniqueOrThrow({ where: { invoiceId }, select: { notes: true } });
      const snapshot = receiptSchema.safeParse(JSON.parse(payment.notes || 'null'));
      if (!snapshot.success || snapshot.data.userId !== id || snapshot.data.actorId !== auth.userId ||
          snapshot.data.profileId !== profileId || (priorExpiry !== undefined && priorExpiry !== snapshot.data.oldExpiredAt)) {
        throw new SettlementConflict('لا تتطابق بيانات الطلب مع الإيصال. راجع الفاتورة قبل المتابعة.');
      }
      const { oldProfileId, oldExpiredAt, newExpiredAt } = snapshot.data;
      const end = new Date(newExpiredAt);
      const start = Math.max(receipt.invoice.paidAt!.getTime(), oldExpiredAt ? new Date(oldExpiredAt).getTime() : 0);
      if (end.getTime() <= start) throw new SettlementConflict('لن يضيف التجديد فترة جديدة. راجع تاريخ الفوترة.');
      if (receipt.state === 'settled') {
        await tx.invoice.update({ where: { id: invoiceId }, data: { dueDate: end } });
      }
      const activation = await tx.externalTask.findUnique({
        where: { entityType_entityId_operation: { entityType: 'invoice', entityId: invoiceId, operation: 'payment_activate' } },
        select: { status: true },
      });
      return {
        success: true, replay: receipt.state === 'replay', invoiceId, invoiceNumber: receipt.invoice.invoiceNumber,
        user: { id: user.id, profileId: receipt.user.profileId, status: receipt.user.status, expiredAt: receipt.user.expiredAt },
        extended: `${Math.ceil((end.getTime() - start) / DAY)} يومًا`,
        amount: receipt.invoice.amount, profileChanged: profileId !== oldProfileId, newExpiredAt,
        activationPending: !!activation && activation.status !== 'SUCCESS',
        notificationQueued: { whatsapp: !!user.phone, email: !!user.email },
      };
    }, { isolationLevel: 'ReadCommitted', timeout: 20000 });
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof SettlementConflict) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: 'تعذّر تأكيد التجديد. راجع الفاتورة ثم أعد نفس الطلب.' }, { status: 500 });
  }
}
