import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { checkAuth } from '@/server/middleware/api-auth';
import { notifyCollector, fmtRupiah } from '@/server/services/collector-notification.service';
import { reviewCollection } from '@/server/finance/collector-settlement';
import { conflictMessage } from '@/server/finance/invoice-policy';
import { afterCollection } from '@/server/services/billing/collector-effects';

/** Tell the collector who uploaded a transfer proof how admin ruled on it. */
async function notifyProofReview(proof: { collectorId: string | null; invoiceId: string; amount: number; username: string }, approved: boolean, reason?: string) {
  if (!proof.collectorId) return;
  const inv = await prisma.invoice.findUnique({ where: { id: proof.invoiceId }, select: { invoiceNumber: true, customerName: true } });
  const who = `${inv?.customerName || proof.username} (${inv?.invoiceNumber || 'invoice'}, ${fmtRupiah(proof.amount)})`;
  await notifyCollector(proof.collectorId, approved
    ? { type: 'proof_approved', title: 'تمت الموافقة على إيصال التحويل', message: `تمت مراجعة واعتماد إيصال ${who} من قِبل الإدارة.`, link: '/collector/proofs' }
    : { type: 'proof_rejected', title: 'تم رفض إيصال التحويل', message: `رُفض إثبات التحويل للفاتورة ${who}. السبب: ${reason}`, link: '/collector/billing' });
}

// PUT - approve or reject a payment proof
export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const authCheck = await checkAuth();
  if (!authCheck.authorized) return authCheck.response;

  const role = (authCheck.session.user as any).role;
  if (role !== 'SUPER_ADMIN' && role !== 'FINANCE') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  try {
    const { id } = await params;
    const { action, rejectReason } = await req.json();

    if (!id || !action || !['approve', 'reject'].includes(action)) {
      return NextResponse.json({ error: 'Invalid parameters' }, { status: 400 });
    }

    const proof = await prisma.paymentProof.findUnique({
      where: { id },
      select: { invoiceId: true, collectorId: true, status: true, amount: true, username: true },
    });

    if (!proof) {
      return NextResponse.json({ error: 'إثبات الدفع غير موجود' }, { status: 404 });
    }

    const reason = action === 'reject'
      ? (typeof rejectReason === 'string' && rejectReason.trim() || 'مرفوض من الإدارة').slice(0, 255)
      : null;
    const settlement = await prisma.$transaction(tx => reviewCollection(
      tx, id, proof.invoiceId, authCheck.userId, reason,
    ), { isolationLevel: 'ReadCommitted' });

    if (settlement) await afterCollection(settlement).catch(error => console.error('[Collection] Post-payment action failed', error));
    await notifyProofReview(proof, action === 'approve', reason ?? undefined)
      .catch(error => console.error('[Collection] Collector notification failed', error));
    return NextResponse.json({
      success: true,
      message: reason ? 'رُفض الإيصال دون تغيير الفاتورة أو الاشتراك.' : 'تم اعتماد التحويل. الفاتورة مسددة.',
    });
  } catch (error) {
    const conflict = conflictMessage(error);
    if (conflict) return NextResponse.json({ error: conflict }, { status: 409 });
    console.error('Verify proof error:', error);
    return NextResponse.json({ error: 'تعذر التحقق من الإيصال.' }, { status: 500 });
  }
}
