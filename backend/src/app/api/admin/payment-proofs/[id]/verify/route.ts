import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { checkAuth } from '@/server/middleware/api-auth';
import { notifyCollector, fmtRupiah } from '@/server/services/collector-notification.service';
import { ReceiptConflict } from '@/server/finance/collector-receipt';
import { SettlementConflict } from '@/server/finance/settle-invoice';
import { processCollectorReceipt } from '@/server/services/payment/collector-payment.service';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { canAccessPppoeRecord } from '@/server/auth/tenant-scope';

/** Tell the collector who uploaded a transfer proof how admin ruled on it. */
async function notifyProofReview(proof: { collectorId: string | null; invoiceId: string; amount: number; username: string }, approved: boolean, reason?: string) {
  if (!proof.collectorId) return;
  const inv = await prisma.invoice.findUnique({ where: { id: proof.invoiceId }, select: { invoiceNumber: true, customerName: true } });
  const who = `${inv?.customerName || proof.username} (${inv?.invoiceNumber || 'invoice'}, ${fmtRupiah(proof.amount)})`;
  await notifyCollector(proof.collectorId, approved
    ? { type: 'proof_approved', title: 'تمت الموافقة على إيصال التحويل', message: `تمت مراجعة واعتماد إيصال ${who} من قِبل الإدارة.`, link: '/collector/proofs' }
    : { type: 'proof_rejected', title: 'تم رفض إيصال التحويل', message: `رُفض إثبات التحويل لفاتورة ${who}. سبب الرفض ${reason}`, link: '/collector/billing' });
}

// PUT - approve or reject a payment proof
export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const authCheck = await checkAuth();
  if (!authCheck.authorized) return authCheck.response;

  const scope = await resolveSessionOperatorScope(authCheck.session);
  if (scope.isDenied || !['SUPER_ADMIN', 'FINANCE'].includes(scope.role)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  try {
    const { id } = await params;
    const { action, rejectReason } = (await req.json().catch(() => null)) ?? {};
    if (!id || (action !== 'approve' && action !== 'reject')) {
      return NextResponse.json({ error: 'قرار المراجعة غير صالح.' }, { status: 400 });
    }
    const reason = typeof rejectReason === 'string' ? rejectReason.trim() : '';
    if (action === 'reject' && (!reason || reason.length > 255)) {
      return NextResponse.json({ error: 'أدخل سبب الرفض في 255 حرفًا كحد أقصى.' }, { status: 400 });
    }
    // The transaction re-reads the proof under the invoice lock.
    const proof = await prisma.paymentProof.findUnique({
      where: { id },
      select: { invoiceId: true, amount: true, username: true, collectorId: true },
    });
    if (!proof) return NextResponse.json({ error: 'إثبات الدفع غير موجود.' }, { status: 404 });
    const result = await processCollectorReceipt({
      kind: 'review', invoiceId: proof.invoiceId, proofId: id, action, reviewerId: authCheck.userId, reason,
    }, user => canAccessPppoeRecord(scope, user));

    const replay = result.replay;
    if (!replay) {
      await notifyProofReview(proof, action === 'approve', reason)
        .catch(() => console.error('[ProofReview] Collector notification failed'));
    }
    return NextResponse.json({
      success: true, replay,
      message: action === 'approve' ? 'اعتُمد التحويل والفاتورة مسددة.' : 'رُفض الإيصال دون تغيير الفاتورة أو الاشتراك.',
    });
  } catch (error) {
    if (error instanceof ReceiptConflict || error instanceof SettlementConflict) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('[ProofReview] Could not complete review');
    return NextResponse.json({ error: 'تعذر تأكيد المراجعة. حدّث القائمة قبل إعادة المحاولة.' }, { status: 500 });
  }
}
