import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { requirePermission } from '@/server/middleware/api-auth';
import { receiveQris } from '@/server/finance/qris-receipt';
import { settleOrder } from '@/server/services/payment/order-settlement.service';

export const dynamic = 'force-dynamic';

/**
 * POST /api/payment-gateway/qris-mandiri/unmatched/[id]
 * Body: { action: 'settle', pendingId } | { action: 'retry' } | { action: 'dismiss' }
 *
 *  - settle: the money arrived but no live QR matched (late, or ambiguous).
 *            The admin picks the QR order it belongs to; the nominal must
 *            equal that QR's unique amount.
 *  - retry:  the QR was matched but settling failed; run settlement again
 *            (invoice settlement skips an invoice that is already PAID).
 *  - dismiss: not a customer payment (or handled elsewhere); close it.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const authCheck = await requirePermission('settings.payment');
  if (!authCheck.authorized) return authCheck.response;
  try {
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const action = body?.action as string | undefined;

    const log = await prisma.webhookLog.findUnique({ where: { id } });
    if (!log || log.gateway !== 'qris_own' || !['unmatched', 'ambiguous', 'error'].includes(log.status)) {
      return NextResponse.json({ error: 'الإشعار غير موجود أو تمت معالجته مسبقاً' }, { status: 404 });
    }
    const by = `بواسطة المسؤول ${authCheck.userId}`;

    const close = (status: string, note: string) =>
      prisma.webhookLog.updateMany({
        where: { id, status: { in: status === 'resolved' ? ['unmatched', 'ambiguous', 'error', 'settlement'] : ['unmatched', 'ambiguous', 'error'] } },
        data: { status, success: status === 'resolved', errorMessage: `${note} ${by}` },
      });

    if (action === 'dismiss') {
      if (log.status === 'error' && await prisma.qrisPending.findFirst({
        where: { orderId: log.orderId, status: 'received' }, select: { id: true },
      })) {
        return NextResponse.json({ error: 'هذه دفعة مستلمة تنتظر التسوية. أعد المعالجة.' }, { status: 409 });
      }
      await close('dismissed', 'تم التجاهل');
      return NextResponse.json({ success: true });
    }

    if (action === 'retry') {
      if (log.status !== 'error') return NextResponse.json({ error: 'متاح فقط للدفعات التي فشلت معالجتها' }, { status: 400 });
      const pending = await prisma.qrisPending.findUnique({ where: { orderId: log.orderId } });
      if (!pending) return NextResponse.json({ error: 'طلب الدفع غير موجود' }, { status: 404 });
      await settleOrder(pending.orderId, 'settlement', 'qris_own', 'manual_retry', pending.paidAt ?? new Date(), pending.id, pending.baseAmount);
      await close('resolved', 'تمت إعادة المعالجة');
      return NextResponse.json({ success: true });
    }

    if (action === 'settle') {
      if (log.status === 'error') return NextResponse.json({ error: 'أعد معالجة الدفعة التي تعذّر إتمامها' }, { status: 400 });
      const pendingId = typeof body.pendingId === 'string' ? body.pendingId : '';
      const pending = pendingId ? await prisma.qrisPending.findUnique({ where: { id: pendingId } }) : null;
      if (!pending) return NextResponse.json({ error: 'طلب الدفع غير موجود' }, { status: 404 });
      if (pending.status !== 'pending') return NextResponse.json({ error: 'تم سداد طلب QRIS هذا مسبقًا' }, { status: 409 });
      if (log.amount !== pending.uniqueAmount) {
        return NextResponse.json({ error: 'مبلغ الإشعار لا يطابق مبلغ الطلب' }, { status: 400 });
      }

      // Claim first so two admins cannot settle the same QR twice.
      const now = new Date();
      const claimed = await receiveQris(prisma, pending, 'manual', now, id);
      if (!claimed) return NextResponse.json({ error: 'تم سداد طلب QRIS هذا مسبقًا' }, { status: 409 });

      try {
        await settleOrder(pending.orderId, 'settlement', 'qris_own', 'manual_reconcile', now, pending.id, pending.baseAmount);
      } catch (e) {
        // Settlement failed: keep the log open as an error so it can be retried.
        await prisma.webhookLog.updateMany({
          where: { id, status: { in: ['unmatched', 'ambiguous', 'error'] } },
          data: { status: 'error', orderId: pending.orderId, errorMessage: 'تعذرت التسوية. راجع العملية ثم أعد المحاولة.' },
        });
        return NextResponse.json({ error: 'تعذر معالجة الدفعة؛ يمكنك المحاولة مجدداً عبر إعادة المعالجة' }, { status: 500 });
      }
      await close('resolved', `تمت المطابقة اليدوية مع ${pending.orderId}`);
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ error: 'إجراء غير معروف' }, { status: 400 });
  } catch (error) {
    console.error('[QRIS unmatched] action error:', error);
    return NextResponse.json({ error: 'تعذّرت المعالجة' }, { status: 500 });
  }
}
