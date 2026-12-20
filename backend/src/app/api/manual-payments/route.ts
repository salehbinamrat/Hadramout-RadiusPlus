import { validUploadClaim } from '@/server/services/upload-claim';
import { SettlementConflict } from '@/server/finance/settle-invoice';
import { submitManualReceipt } from '@/server/finance/manual-receipt';
import { buildOperatorScope, buildPppoeScopeWhere } from '@/server/auth/tenant-scope';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { parsePaymentAmount } from '@/server/finance/payment-amount';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { requirePermission } from '@/server/middleware/api-auth';
import { startOfDayWIBtoUTC, endOfDayWIBtoUTC, nowWIB } from '@/lib/timezone';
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
    
    const scope = buildPppoeScopeWhere(await resolveSessionOperatorScope(authCheck.session), searchParams.get('routerId'));
    if (!scope.allowed) return NextResponse.json({error:'لا توجد صلاحية لعرض الدفعات'}, {status:403});
    const where: any = { user: scope.where };
    const page = Math.min(100000,Math.max(1,parseInt(searchParams.get('page')||'1',10)||1));
    const limit = Math.min(500,Math.max(1,parseInt(searchParams.get('limit')||'500',10)||500));
    
    if (userId) {
      where.userId = userId;
    }
    
    if (status && status !== 'ALL') {
      where.status = status;
    }

    // Month filter on createdAt
    if (monthParam && /^\d{4}-\d{2}$/.test(monthParam)) {
      const [y, m] = monthParam.split('-').map(Number);
      where.createdAt = {
        gte: startOfDayWIBtoUTC(new Date(Date.UTC(y, m - 1, 1))),
        lte: endOfDayWIBtoUTC(new Date(Date.UTC(y, m, 0))),
      };
    }
    
    const manualPayments = await prisma.manualPayment.findMany({
      where,
      include: {
        invoice: {
          select: {
            invoiceNumber: true,
            amount: true,
            dueDate: true,
            status: true,
          },
        },
        user: {
          select: {
            id: true,
            customerId: true,
            username: true,
            name: true,
            phone: true,
            email: true,
          },
        },
      },
      orderBy: [{createdAt:'desc'},{id:'desc'}], skip: (page-1)*limit, take: limit,
    });
    
    return NextResponse.json({
      success: true,
      data: manualPayments, pagination: {page,limit,total:await prisma.manualPayment.count({where})},
    }, { headers: { 'Cache-Control': 'private, no-store' } });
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
      await tx.$queryRaw`SELECT id FROM admin_users WHERE id = ${authCheck.userId} FOR UPDATE`;
      const row = await tx.adminUser.findUnique({
        where: { id: authCheck.userId },
        select: { id: true, role: true, isActive: true, areaId: true, collectorRouterIds: true },
      });
      if (!row || row.role !== actor.role) throw new SettlementConflict('تغيرت الصلاحيات.', 403);
      const scope = buildPppoeScopeWhere(buildOperatorScope(row));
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
        message: `أرسل ${manualPayment.user.name} (${manualPayment.user.username}) إثبات دفع للفاتورة ${manualPayment.invoice.invoiceNumber}`,
        link: `/admin/manual-payments`,
        createdAt: nowWIB(),
      },
    }).catch(() => console.error('Manual submission notification failed'));

    // Notify all admins via WhatsApp (fire-and-forget)
    const approvalUrl = (await prisma.company.findFirst({ select: { baseUrl: true } }).catch(() => null))?.baseUrl || '';
    const waMessage =
      `💳 *طلب دفع يدوي جديد!*\n\n` +
      `👤 المشترك: *${manualPayment.user.name}*\n` +
      `🔐 Username: *${manualPayment.user.username}*\n` +
      `🧾 Invoice: *${manualPayment.invoice.invoiceNumber}*\n` +
      `💰 المبلغ: *${Number(manualPayment.amount).toLocaleString('en-US')} ر.ي*\n` +
      `🏦 Bank: *${bankName}*${accountNumber ? ` (${accountNumber})` : ''}\n` +
      `👤 A/N: *${accountName}*\n\n` +
      `يرجى المراجعة والاعتماد عبر:\n${approvalUrl}/admin/manual-payments`;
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
