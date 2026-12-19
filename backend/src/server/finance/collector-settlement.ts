import type { Prisma } from '@prisma/client';
import { inScope, type CollectorScope } from '@/server/auth/collector-scope';
import { expiryForInvoicePayment } from '@/server/services/billing/first-period';
import { bookInvoiceReceipt } from './invoice-receipt';
import { InvoiceConflict, packageChangeId, requireNoOpenProof } from './invoice-policy';

type Tx = Prisma.TransactionClient;
type Collection = { collectorId: string; scope: CollectorScope | null; proofImage?: string };
const profileFields = { name: true, groupName: true, validityUnit: true, validityValue: true } as const;

async function lockedInvoice(tx: Tx, id: string) {
  // Lock in invoice → user order for both submission and review. The proof table
  // has no unique pending key, so lock the parent even for a read-only submission.
  const [row] = await tx.$queryRaw<{ userId: string | null }[]>`SELECT userId FROM invoices WHERE id = ${id} FOR UPDATE`;
  if (row?.userId) await tx.$queryRaw`SELECT id FROM pppoe_users WHERE id = ${row.userId} FOR UPDATE`;
  return tx.invoice.findUnique({
    where: { id },
    select: {
      id: true, invoiceNumber: true, status: true, amount: true, dueDate: true, customerUsername: true,
      baseAmount: true, additionalFees: true, paidById: true, paymentMethod: true, collectorProof: true,
      user: { select: {
        id: true, username: true, password: true, status: true, createdAt: true, expiredAt: true,
        subscriptionType: true, postpaidIsolirMode: true, billingDay: true, ipAddress: true,
        connectionType: true, areaId: true, routerId: true, name: true, phone: true, email: true,
        customerId: true, address: true, profileId: true, profile: { select: profileFields },
        area: { select: { name: true } }, router: { select: { id: true, authMode: true } },
      } },
    },
  });
}

type Bill = NonNullable<Awaited<ReturnType<typeof lockedInvoice>>>;

function requireOpen(invoice: Bill) {
  if (invoice.status !== 'PENDING' && invoice.status !== 'OVERDUE') {
    throw new InvoiceConflict('لا يمكن سداد فاتورة مدفوعة أو ملغاة.');
  }
}

async function settle(tx: Tx, invoice: Bill, collectorId: string, proofImage: string | null) {
  requireOpen(invoice);
  const user = invoice.user;
  if (!user) throw new InvoiceConflict('الفاتورة غير مرتبطة بمشترك.');
  const method = proofImage ? 'transfer' : 'cash';
  const paidAt = new Date();
  const changed = await tx.invoice.updateMany({
    where: { id: invoice.id, status: { in: ['PENDING', 'OVERDUE'] }, amount: invoice.amount, userId: user.id },
    data: { status: 'PAID', paidAt, paidById: collectorId, paymentMethod: method, collectorProof: proofImage },
  });
  if (changed.count !== 1) throw new InvoiceConflict('تغيّرت الفاتورة. أعد تحميلها.');
  await bookInvoiceReceipt(tx, invoice, 'collector_' + method, paidAt, collectorId);

  const targetId = packageChangeId(invoice.additionalFees);
  const profile = targetId
    ? await tx.pppoeProfile.findUnique({ where: { id: targetId }, select: profileFields })
    : user.profile;
  if (targetId && !profile) throw new InvoiceConflict('باقة الترقية غير موجودة. راجع الفاتورة.');
  const newExpiredAt = targetId || !profile ? user.expiredAt
    : await expiryForInvoicePayment(tx, user, invoice.id, invoice.dueDate, profile, paidAt);
  const wasDisabled = ['isolated', 'suspended', 'expired', 'blocked', 'stop'].includes(user.status.toLowerCase());
  await tx.pppoeUser.update({
    where: { id: user.id },
    data: {
      expiredAt: newExpiredAt,
      ...(wasDisabled && { status: 'active' }),
      ...(targetId && { profileId: targetId, snapshotMonthlyPrice: invoice.baseAmount }),
    },
  });
  return {
    invoice, method, newExpiredAt, user: { ...user, profile },
    restoreNetwork: wasDisabled || (!!targetId && targetId !== user.profileId),
  };
}

export type CollectorSettlement = Awaited<ReturnType<typeof settle>>;

export async function submitCollection(tx: Tx, id: string, input: Collection) {
  const invoice = await lockedInvoice(tx, id);
  if (!invoice) return { kind: 'missing' } as const;
  if (!invoice.user || !inScope(input.scope, invoice.user)) return { kind: 'forbidden' } as const;
  requireOpen(invoice);
  await requireNoOpenProof(tx, [id]);
  if (input.proofImage !== undefined) {
    if (!input.proofImage.trim()) throw new InvoiceConflict('إيصال التحويل مطلوب.');
    await tx.paymentProof.create({ data: {
      invoiceId: id, username: invoice.user.username, amount: invoice.amount,
      proofImage: input.proofImage, status: 'pending', collectorId: input.collectorId,
    } });
    return { kind: 'pending' } as const;
  }
  return { kind: 'paid', settlement: await settle(tx, invoice, input.collectorId, null) } as const;
}

export async function reviewCollection(tx: Tx, proofId: string, invoiceId: string, reviewerId: string, rejectReason: string | null) {
  const invoice = await lockedInvoice(tx, invoiceId);
  const proof = await tx.paymentProof.findUnique({ where: { id: proofId } });
  if (!proof || proof.invoiceId !== invoiceId || proof.status !== 'pending') {
    throw new InvoiceConflict('سبق اتخاذ قرار بشأن هذا الإيصال.');
  }
  // Older versions already applied the transfer before review. Never guess the
  // original expiry or reverse a later payment. Send such reversals to finance.
  const legacy = invoice?.status === 'PAID' && invoice.paymentMethod === 'transfer'
    && !!proof.collectorId && invoice.paidById === proof.collectorId
    && !!invoice.collectorProof && invoice.collectorProof === proof.proofImage;
  if (legacy && rejectReason) {
    throw new InvoiceConflict('سُجّل سداد هذا التحويل بالإصدار السابق. يلزم تدقيق القيد ومدة الاشتراك قبل عكسه.');
  }
  const reviewed = await tx.paymentProof.updateMany({
    where: { id: proofId, invoiceId, status: 'pending' },
    data: { status: rejectReason ? 'rejected' : 'approved', reviewedById: reviewerId, reviewedAt: new Date(), rejectReason },
  });
  if (reviewed.count !== 1) throw new InvoiceConflict('سبق اتخاذ قرار بشأن هذا الإيصال.');
  if (rejectReason) return null;
  if (!invoice || !proof.proofImage || !proof.collectorId || invoice.amount !== proof.amount ||
      (!legacy && invoice.user?.username !== proof.username)) {
    throw new InvoiceConflict('بيانات الإيصال لا تطابق الفاتورة الحالية. راجع المبلغ والمشترك والمحصّل.');
  }
  if (legacy) return null;
  return settle(tx, invoice, proof.collectorId, proof.proofImage);
}
