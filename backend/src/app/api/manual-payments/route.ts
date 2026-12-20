import { validUploadClaim } from '@/server/services/upload-claim';
import { SettlementConflict } from '@/server/finance/settle-invoice';
import { submitManualReceipt } from '@/server/finance/manual-receipt';
import { paymentWriteScope } from '@/server/finance/payment-review-scope';
import { listManualReceipts } from '@/server/finance/manual-receipt-list';
import { parseAdenMonthRange } from '@/server/finance/aden-period';
import { buildPppoeScopeWhere } from '@/server/auth/tenant-scope';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { parsePaymentAmount } from '@/server/finance/payment-amount';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { requirePermission } from '@/server/middleware/api-auth';
import { nowWIB } from '@/lib/timezone';
import { notifyAdminsViaWhatsApp } from '@/server/services/notifications/whatsapp-templates.service';
import { createAdminNotification } from '@/server/services/notifications/admin-notification.service';
import { normalizePaymentReference, validateYemenPaymentReference } from '@/server/finance/yemen-payments';

// GET - Get all manual payment submissions
export async function GET(request: NextRequest) {
  const authCheck = await requirePermission('invoices.view');
  if (!authCheck.authorized) return authCheck.response;
  try {
    const { searchParams } = new URL(request.url);
    const userId = searchParams.get('userId');
    const status = searchParams.get('status');
    const monthParam = searchParams.get('month'); // YYYY-MM
    
    const operator = await resolveSessionOperatorScope(authCheck.session);
    const month = monthParam ? parseAdenMonthRange(monthParam) : null;
    if (month && !month.valid) return NextResponse.json({ error: month.error }, { status: 400 });
    const page = Math.min(100000, Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1));
    const limit = Math.min(500, Math.max(1, parseInt(searchParams.get('limit') || '500', 10) || 500));
    const result = await prisma.$transaction(tx => listManualReceipts(tx, {
      operator, routerId: searchParams.get('routerId'), userId, status, month, page, limit,
    }), { isolationLevel: 'RepeatableRead' });
    if (!result) return NextResponse.json({ error: 'لا توجد صلاحية لعرض الدفعات' }, { status: 403 });
    return NextResponse.json({ success: true, ...result }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    console.error('Get manual payments error:');
    return NextResponse.json(
      { success: false, error: 'Failed to fetch manual payments' },
      { status: 500 }
    );
  }
}

// POST - Submit new manual payment
export async function POST(request: NextRequest) {
  const authCheck = await requirePermission('invoices.create');
  if (!authCheck.authorized) return authCheck.response;
  try {
    const body = await request.json();
    const {
      invoiceId,
      userId,
      amount,
      bankName,
      accountNumber,
      accountName,
      paymentDate,
      receiptImage,
      notes,
    } = body;
    
    if (!invoiceId || !userId || !amount || !bankName || !accountName || !paymentDate ||
        !validUploadClaim(receiptImage, 'admin:' + authCheck.userId, 'payment-proofs')) {
      return NextResponse.json(
        { success: false, error: 'يرجى استكمال جميع الحقول المطلوبة لإثبات الدفع' },
        { status: 400 }
      );
    }

    const rawReference = typeof body.transferReference === 'string' ? body.transferReference : '';
    if (rawReference) {
      const refCheck = validateYemenPaymentReference(rawReference, typeof body.providerCode === 'string' ? body.providerCode : undefined);
      if (!refCheck.valid) {
        return NextResponse.json(
          { success: false, error: refCheck.error || 'رقم مرجع الحوالة غير صالح' },
          { status: 400 }
        );
      }
    }
    const normalizedAccountNumber = accountNumber ? normalizePaymentReference(String(accountNumber)) : undefined;
    
    const paid = parsePaymentAmount(amount);
    if (!paid || !Number.isFinite(Date.parse(paymentDate)) || typeof invoiceId !== 'string' || typeof userId !== 'string') {
      return NextResponse.json({error:'المبلغ أو التاريخ أو المعرّف غير صالح'}, {status:400});
    }
    const actor = await resolveSessionOperatorScope(authCheck.session);
    if (actor.isDenied) return NextResponse.json({ error: 'الدفعة خارج النطاق' }, { status: 403 });
    const manualPayment = await prisma.$transaction(async tx => {
      // The signed claim belongs to this submitting operator. Serialize all
      // uses of that claim even when the target invoices are different.
      const current = await paymentWriteScope(tx, actor, ['invoices.create']);
      if (!current || current.userId !== authCheck.userId) throw new SettlementConflict('تغيرت الصلاحيات.', 403);
      const scope = buildPppoeScopeWhere(current);
      if (!scope.allowed) throw new SettlementConflict('الدفعة خارج النطاق.', 403);
      const duplicate = await tx.manualPayment.findFirst({ where: { receiptImage }, select: { id: true } });
      if (duplicate) throw new SettlementConflict('سبق إرفاق هذا الإثبات.');
      return submitManualReceipt(tx, {
        userId, invoiceId, amount: paid, bankName, accountName,
        accountNumber: normalizedAccountNumber || null, paymentDate: new Date(paymentDate),
        receiptImage, notes,
      }, scope.where);
    }, { isolationLevel: 'ReadCommitted' });

    await createAdminNotification({
      data: {
        type: 'manual_payment_submitted',
        title: 'دفعة يدوية جديدة',
        message: 'ورد إثبات دفع يدوي. راجع الطلبات المتاحة لحسابك.',
        link: `/admin/manual-payments`,
        createdAt: nowWIB(),
      },
    }).catch(() => console.error('Manual submission notification failed'));

    // Notify all admins via WhatsApp (fire-and-forget)
    const approvalUrl = (await prisma.company.findFirst({ select: { baseUrl: true } }).catch(() => null))?.baseUrl || '';
    const waMessage = 'ورد إثبات دفع يدوي. راجع الطلبات المتاحة لحسابك.\n' + approvalUrl + '/admin/manual-payments';
    notifyAdminsViaWhatsApp(waMessage).catch(() => {});
    
    return NextResponse.json({
      success: true,
      message: 'Manual payment submitted successfully',
      data: manualPayment,
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    if (error instanceof SettlementConflict) return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    console.error('Submit manual payment error:');
    return NextResponse.json(
      { success: false, error: 'Failed to submit manual payment' },
      { status: 500 }
    );
  }
}
