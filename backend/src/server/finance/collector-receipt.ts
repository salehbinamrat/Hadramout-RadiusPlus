import type { Prisma } from '@prisma/client';
import type { classifyInvoice, settleInvoice } from './settle-invoice';
import { hasOpenGatewayPayment } from './payment-reservation.ts';

type Tx = Prisma.TransactionClient;
type Receipt = {
  kind: 'collect';
  invoiceId: string;
  collectorId: string;
  method: 'cash' | 'transfer';
  proofImage: string | null;
  expectedAmount?: number;
  expectedKind?: string;
  expectedUserId?: string;
  expectedInvoiceNumber?: string;
  expectedDueDate?: string;
} | {
  kind: 'review';
  invoiceId: string;
  proofId: string;
  reviewerId: string;
  action: 'approve' | 'reject';
  reason: string;
};

type Operations = {
  canAccess: (user: { routerId: string | null; areaId: string | null }) => boolean;
  classify: typeof classifyInvoice;
  settle: typeof settleInvoice;
};

export const submissionId = (proofId: string) => 'collector-proof:' + proofId;
export const submissionAction = 'COLLECTOR_TRANSFER_SUBMITTED';

async function checkCompetingClaims(tx: Tx, invoiceId: string) {
  if (await tx.manualPayment.findFirst({ where: { invoiceId, status: 'PENDING' }, select: { id: true } }) ||
      await hasOpenGatewayPayment(tx, invoiceId)) {
    throw new ReceiptConflict('للفاتورة طلب سداد قيد المعالجة عبر قناة أخرى. لا تُحصّلها مجددًا.');
  }
}

export class ReceiptConflict extends Error {
  readonly status: number;
  constructor(message: string, status = 409) {
    super(message);
    this.status = status;
  }
}

export function parseCollection(body: Record<string, unknown>, collectorId: string): Receipt {
  const { invoiceId, paymentMethod: method, collectorProof, expectedAmount, expectedKind, expectedUserId, expectedInvoiceNumber, expectedDueDate } = body;
  if (typeof invoiceId !== 'string' || !invoiceId.trim() || !collectorId ||
      (method !== 'cash' && method !== 'transfer')) {
    throw new ReceiptConflict('رقم الفاتورة أو طريقة الدفع غير صالحة.', 400);
  }
  if ((expectedAmount !== undefined && (typeof expectedAmount !== 'number' || !Number.isSafeInteger(expectedAmount) || expectedAmount <= 0)) ||
      (expectedInvoiceNumber !== undefined && typeof expectedInvoiceNumber !== 'string') ||
      (expectedDueDate !== undefined && typeof expectedDueDate !== 'string') ||
      (expectedKind !== undefined && typeof expectedKind !== 'string') ||
      (expectedUserId !== undefined && typeof expectedUserId !== 'string')) {
    throw new ReceiptConflict('بيانات الفاتورة غير صالحة.', 400);
  }
  const target = { invoiceId, collectorId, expectedAmount, expectedKind, expectedUserId, expectedInvoiceNumber, expectedDueDate };
  if (method === 'transfer') {
    // Both the portal and collector app submit the image as a data URL.
    if (typeof collectorProof !== 'string' || collectorProof.length > 7 * 1024 * 1024 ||
        !/^data:image\/(?:jpe?g|png|webp);base64,[a-zA-Z0-9+/]+={0,2}$/.test(collectorProof)) {
      throw new ReceiptConflict('أرفق صورة إيصال التحويل بصيغة JPG أو PNG أو WebP.', 400);
    }
    return { kind: 'collect', ...target, method, proofImage: collectorProof };
  }
  if (collectorProof) throw new ReceiptConflict('لا يمكن تسجيل الإيصال كدفعة نقدية.', 400);
  return { kind: 'collect', ...target, method, proofImage: null };
}

/** Invoice first, then subscriber, before any snapshot read. All decisions,
 * payment effects and outbox entries use the very same Prisma transaction.
 * No notification or network dispatch while holding the locks. */
export async function applyCollectorReceipt(tx: Tx, request: Receipt, ops: Operations) {
  const { invoiceId } = request;
  const [locked] = await tx.$queryRaw<Array<{ userId: string | null }>>`
    SELECT userId FROM invoices WHERE id = ${invoiceId} FOR UPDATE`;
  if (!locked) throw new ReceiptConflict('الفاتورة غير موجودة.', 404);
  if (!locked.userId) throw new ReceiptConflict('الفاتورة غير مرتبطة بمشترك.');
  await tx.$queryRaw`SELECT id FROM pppoe_users WHERE id = ${locked.userId} FOR UPDATE`;

  const invoice = await tx.invoice.findUnique({
    where: { id: invoiceId },
    select: {
      id: true, invoiceNumber: true, amount: true, invoiceType: true, additionalFees: true,
      dueDate: true, status: true, paymentMethod: true,
      user: { select: { id: true, username: true, profileId: true, areaId: true, routerId: true } },
    },
  });
  const user = invoice?.user;
  if (!invoice || !user || user.id !== locked.userId) throw new ReceiptConflict('تغيّر مشترك الفاتورة.');
  if (!ops.canAccess(user)) throw new ReceiptConflict('الفاتورة خارج نطاق عملك.', 403);

  const snapshot = JSON.stringify({
    invoiceId, amount: invoice.amount,
    invoiceNumber: invoice.invoiceNumber, userId: user.id, invoiceType: invoice.invoiceType,
    additionalFees: invoice.additionalFees, dueDate: invoice.dueDate.toISOString(),
    profileId: invoice.invoiceType === 'TOPUP' ? null : user.profileId,
  });
  const readSnapshot = async (proofId: string) => {
    const log = await tx.activityLog.findUnique({
      where: { id: submissionId(proofId) }, select: { metadata: true, userId: true },
    });
    return log;
  };
  const paidAt = new Date();
  const open = invoice.status === 'PENDING' || invoice.status === 'OVERDUE';
  let collectorId: string;
  let method: 'cash' | 'transfer';
  let proofImage: string | null = null;

  if (request.kind === 'collect') {
    collectorId = request.collectorId;
    method = request.method;
    const kind = ops.classify(invoice);
    if (invoice.id !== invoiceId ||
        (request.expectedInvoiceNumber !== undefined && request.expectedInvoiceNumber !== invoice.invoiceNumber) ||
        (request.expectedDueDate !== undefined && request.expectedDueDate !== invoice.dueDate.toISOString()) ||
        (request.expectedAmount !== undefined && request.expectedAmount !== invoice.amount) ||
        (request.expectedUserId !== undefined && request.expectedUserId !== user.id) ||
        (request.expectedKind !== undefined && request.expectedKind !== kind)) {
      throw new ReceiptConflict('تغيّرت بيانات الفاتورة. حدّث القائمة أولاً.');
    }
    if (!open) throw new ReceiptConflict('الفاتورة مدفوعة أو ملغاة. حدّث القائمة.');
    if (invoice.amount <= 0) throw new ReceiptConflict('مبلغ الفاتورة غير صالح للتحصيل.');
    const pending = await tx.paymentProof.findFirst({ where: { invoiceId, status: 'pending' } });
    if (pending) {
      const submitted = await readSnapshot(pending.id);
      if (method === 'transfer' && pending.collectorId === collectorId &&
          pending.proofImage === request.proofImage && pending.amount === invoice.amount &&
          pending.username === user.username && submitted?.userId === collectorId && submitted.metadata === snapshot) {
        return { state: 'pending', replay: true } as const;
      }
      throw new ReceiptConflict('لهذه الفاتورة إيصال قيد المراجعة. لا تُحصّلها مرة أخرى.');
    }
    await checkCompetingClaims(tx, invoiceId);
    if (method === 'transfer') {
      if (!request.proofImage) throw new ReceiptConflict('صورة الإيصال مطلوبة.', 400);
      const rejected = await tx.paymentProof.findFirst({
        where: { invoiceId, status: 'rejected', proofImage: request.proofImage }, select: { id: true },
      });
      if (rejected) throw new ReceiptConflict('سبق رفض هذه الصورة. أرفق الإيصال المصحح.');
      const proof = await tx.paymentProof.create({
        data: {
          invoiceId, username: user.username, amount: invoice.amount, proofImage: request.proofImage,
          status: 'pending', collectorId,
        },
        select: { id: true },
      });
      await tx.activityLog.create({
        data: {
          id: submissionId(proof.id), action: submissionAction, module: 'payment',
          userId: collectorId, username: collectorId, userRole: 'COLLECTOR',
          description: 'إرفاق تحويل للفاتورة ' + invoice.invoiceNumber, metadata: snapshot,
        },
      });
      return { state: 'pending', replay: false } as const;
    }
  } else {
    const proof = await tx.paymentProof.findUnique({ where: { id: request.proofId } });
    if (!proof || proof.invoiceId !== invoiceId) throw new ReceiptConflict('إثبات الدفع غير موجود.', 404);
    if (!request.reviewerId || request.reviewerId === proof.collectorId) {
      throw new ReceiptConflict('تستلزم المراجعة موظفًا آخر.', 403);
    }
    const status = request.action === 'approve' ? 'approved' : 'rejected';
    if (proof.status === status) return { state: status, replay: true } as const;
    if (proof.status !== 'pending') throw new ReceiptConflict('سبق تسجيل قرار آخر لهذا الإيصال.');

    // Older builds charged and renewed before review, even for TOPUP. Matching
    // money alone cannot prove the service effect. Never post or reverse it here.
    const submitted = await readSnapshot(proof.id);
    if (!submitted || (invoice.status === 'PAID' && invoice.paymentMethod === 'transfer')) {
      throw new ReceiptConflict('تحويل قديم يستلزم مطابقة الدفعة والقيد وأثر الخدمة يدويًا قبل اتخاذ القرار.');
    }
    const reason = request.reason.trim();
    if (status === 'rejected' && (!reason || reason.length > 255)) throw new ReceiptConflict('سبب الرفض مطلوب.', 400);
    const decision = await tx.paymentProof.updateMany({
      where: { id: proof.id, invoiceId, status: 'pending' },
      data: {
        status, reviewedById: request.reviewerId, reviewedAt: paidAt,
        rejectReason: status === 'rejected' ? reason : null,
      },
    });
    if (decision.count !== 1) throw new ReceiptConflict('تغيّرت حالة الإيصال. حدّث القائمة.');
    if (status === 'rejected') return { state: 'rejected', replay: false } as const;

    if (!open) throw new ReceiptConflict('الفاتورة ملغاة أو سُدّدت مسبقًا. راجع حركة السداد.');
    if (!proof.collectorId || !proof.proofImage || proof.amount !== invoice.amount || proof.username !== user.username ||
        submitted.metadata !== snapshot || submitted.userId !== proof.collectorId) {
      throw new ReceiptConflict('تغيّرت بيانات الفاتورة أو أن الإيصال ناقص. راجع المبلغ والمشترك ونوع الخدمة.');
    }
    await checkCompetingClaims(tx, invoiceId);
    collectorId = proof.collectorId;
    proofImage = proof.proofImage;
    method = 'transfer';
  }

  const result = await ops.settle(tx, {
    invoiceId, paidAt, paidById: collectorId, expectedUserId: user.id, expectedAmount: invoice.amount,
    actorId: request.kind === 'collect' ? collectorId : request.reviewerId, paymentMethod: method, method: 'collector_' + method,
    collectorProof: proofImage,
    notes: method === 'cash' ? 'سداد نقدي عبر المحصّل' : 'تحويل عبر المحصّل معتمد من الإدارة',
  });
  if (result.state !== 'settled') throw new ReceiptConflict('تغيّرت حالة السداد. راجع حركة الفاتورة.');
  return {
    state: 'settled', kind: result.kind, replay: false, username: user.username,
    invoiceId, amount: invoice.amount, method,
  } as const;
}
