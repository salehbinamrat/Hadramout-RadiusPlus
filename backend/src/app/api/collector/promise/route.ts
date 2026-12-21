import { NextRequest, NextResponse } from 'next/server';
import { ReceiptConflict } from '@/server/finance/collector-receipt';
import { SettlementConflict } from '@/server/finance/settle-invoice';
import { lockCollectorBill } from '@/server/finance/collector-selection';
import { prisma } from '@/server/db/client';
import { verifyCollector } from '@/server/auth/collector-auth';
import { getCollectorScope, inScope } from '@/server/auth/collector-scope';
import { recordAccessTransition, deliverAccessTransition } from '@/server/services/subscriber-access-transition';
import { notifyAdmins, pushToCustomer } from '@/server/services/notifications/event-notices.service';

export const dynamic = 'force-dynamic';

/**
 * POST /api/collector/promise
 * Create a payment promise (janji bayar) from the field — GPS is mandatory
 * here (unlike the admin endpoint) since the whole point is proving the
 * collector actually visited the customer's location.
 * Body: { userId, promiseDate, notes?, invoiceId, latitude, longitude }
 */
export async function POST(req: NextRequest) {
  const collector = await verifyCollector(req);
  if (!collector) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = await req.json().catch(() => null) ?? {};
    const { userId, promiseDate, notes, invoiceId, latitude, longitude } = body as {
      userId?: string;
      promiseDate?: string;
      notes?: string;
      invoiceId?: string;
      latitude?: number;
      longitude?: number;
    };

    if (typeof userId !== 'string' || !userId || typeof invoiceId !== 'string' || !invoiceId) {
      return NextResponse.json({ error: 'اختر المشترك والفاتورة.' }, { status: 400 });
    }
    if (typeof promiseDate !== 'string' || !promiseDate || (notes != null && typeof notes !== 'string')) {
      return NextResponse.json({ error: 'promiseDate is required' }, { status: 400 });
    }
    if (typeof latitude !== 'number' || !Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
        typeof longitude !== 'number' || !Number.isFinite(longitude) || Math.abs(longitude) > 180) {
      return NextResponse.json({ error: 'موقع GPS مطلوب — يرجى تفعيل صلاحية الموقع في جهازك' }, { status: 400 });
    }

    const promiseDateObj = new Date(promiseDate);
    if (isNaN(promiseDateObj.getTime())) {
      return NextResponse.json({ error: 'Invalid promiseDate' }, { status: 400 });
    }
    if (promiseDateObj <= new Date()) {
      return NextResponse.json({ error: 'يجب أن يكون تاريخ الوعد بالسداد في المستقبل' }, { status: 400 });
    }

    const scope = await getCollectorScope(collector.id);
    const { user, promise, invoiceNumber, transition } = await prisma.$transaction(async tx => {
      const { bill, kind } = await lockCollectorBill(tx, body, u => inScope(scope, u));
      const user = await tx.pppoeUser.findUniqueOrThrow({
        where: { id: userId },
        select: { id: true, username: true, status: true, approvalStatus: true, updatedAt: true },
      });
      // Preserve the existing one-active-promise policy even on parallel submissions.
      if (await tx.paymentPromise.findFirst({
        where: { pppoeUserId: userId, status: 'active' }, select: { id: true },
      })) throw new ReceiptConflict('لدى المشترك وعد سداد نشط بالفعل. راجع الوعد السابق.');
      const promise = await tx.paymentPromise.create({
        data: {
          pppoeUserId: userId, invoiceId: bill.id, promiseDate: promiseDateObj,
          notes: notes?.trim() || null, status: 'active', createdByAdminId: collector.id,
          createdByRole: 'collector', latitude, longitude,
        },
      });
      // A top-up or package change does not restore an isolated subscription.
      const now = new Date();
      const restore = user.status === 'isolated' && (user.approvalStatus === null || user.approvalStatus === 'approved') &&
        (kind === 'RENEWAL' || kind === 'INSTALLATION') && !await tx.suspendRequest.findFirst({
          where: { userId, status: 'APPROVED', startDate: { lte: now }, endDate: { gt: now } }, select: { id: true },
        });
      if (restore) {
        await tx.pppoeUser.update({
          where: { id: userId, status: user.status, updatedAt: user.updatedAt }, data: { status: 'active' },
        });
      }
      const transition = restore ? await recordAccessTransition(tx, userId, 'active') : null;
      return { user, promise, invoiceNumber: bill.invoiceNumber, transition };
    }, { isolationLevel: 'ReadCommitted' });

    if (transition) await deliverAccessTransition(transition);

    const when = promiseDateObj.toLocaleDateString('ar-u-nu-latn', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Aden' });
    await Promise.allSettled([
      notifyAdmins({
        type: 'payment_promise',
        title: 'وعد بالسداد عبر المحصّل',
        message: `${collector.name} سجّل وعدًا بالسداد للفاتورة ${invoiceNumber} للمشترك ${user.username} حتى ${when}.`,
        link: '/admin/isolated-users',
      }),
      pushToCustomer(user.id, 'تم تسجيل وعد بالسداد', `تم تسجيل وعدك بسداد الفاتورة ${invoiceNumber} حتى ${when}.`),
    ]);

    return NextResponse.json(
      { success: true, invoiceId, message: `تم تسجيل وعد سداد الفاتورة ${invoiceNumber} حتى ${when}.`, promise },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof ReceiptConflict || error instanceof SettlementConflict) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error('[CollectorPromise POST] Could not save promise');
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
