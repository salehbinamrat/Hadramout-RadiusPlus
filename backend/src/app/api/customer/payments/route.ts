import { getCustomerUserFromRequest, lockCustomerSession } from '@/server/auth/customer-session';
import { invoicePaymentSource } from '@/server/finance/payment-source';
import { issuedPackageName } from '@/server/finance/invoice-profile';
import { SettlementConflict } from '@/server/finance/settle-invoice';
import { submitManualReceipt } from '@/server/finance/manual-receipt';
import { parsePaymentAmount } from '@/server/finance/payment-amount';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';

/**
 * Customer Payments API
 * GET /api/customer/payments - Get payment history
 * POST /api/customer/payments - Create payment
 */

// GET - Get customer payment history
export async function GET(request: NextRequest) {
  try {
    const user = await getCustomerUserFromRequest(request);
    if (!user) {
      return NextResponse.json(
        { success: false, message: 'Unauthorized' },
        { status: 401 }
      );
    }

    const { searchParams } = new URL(request.url);
    const page = Number(searchParams.get('page') || 1);
    const limit = Number(searchParams.get('limit') || 10);
    const skip = (page - 1) * limit;
    if (!Number.isSafeInteger(page) || !Number.isSafeInteger(limit) || page < 1 || limit < 1 || limit > 500 || skip > 2147483647) {
      return NextResponse.json({ success: false, message: 'تحقق من الصفحة وحجمها.' }, { status: 400 });
    }

    // Fetch from invoice table (covers ALL payment methods: gateway, admin mark-paid, manual transfer)
    // Show: PAID invoices + any invoice that has a manualPayment (pending/rejected transfers)
    const [invoices, total] = await Promise.all([
      prisma.invoice.findMany({
        where: {
          userId: user.id,
          OR: [
            { status: 'PAID' },
            { manualPayments: { some: { userId: user.id } } },
          ],
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: limit,
        select: {
          id: true,
          invoiceNumber: true,
          amount: true,
          status: true,
          dueDate: true,
          paidAt: true,
          createdAt: true,
          invoiceType: true, paymentMethod: true, paidById: true,
          issuedProfileName: true, additionalFees: true,
          // Gateway payments
          payments: {
            orderBy: { paidAt: 'desc' },
            take: 1,
            select: {
              id: true,
              method: true,
              status: true,
              paidAt: true,
            },
          },
          manualPayments: {
            where: { userId: user.id },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: 1,
            select: {
              id: true,
              bankName: true,
              accountNumber: true,
              accountName: true,
              status: true,
              notes: true,
              receiptImage: true,
              createdAt: true,
              approvedAt: true,
              rejectionReason: true,
            },
          },
        },
      }),
      prisma.invoice.count({
        where: {
          userId: user.id,
          OR: [
            { status: 'PAID' },
            { manualPayments: { some: { userId: user.id } } },
          ],
        },
      }),
    ]);

    const mapped = invoices.map(inv => {
      const channel = invoicePaymentSource(inv);
      const manual = !channel || channel === 'manual' ? inv.manualPayments[0] : null;
      const paymentSource = channel ?? 'manual';
      const bankNameDisplay = manual?.bankName ?? null;
      const methods = {
        manual: bankNameDisplay || 'تحويل مصرفي', admin: 'اعتمدته الإدارة', cash: 'سداد نقدي',
        collector_cash: 'نقدًا عبر المحصّل', collector_transfer: 'تحويل عبر المحصّل',
        wallet: 'رصيد المحفظة', gateway: inv.payments[0]?.method || 'بوابة الدفع',
      };
      const methodLabel = methods[paymentSource];
      const status = channel ? (channel === 'manual' ? 'approved' : 'paid') : manual?.status.toLowerCase() ?? 'pending';

      return {
        id: manual?.id || inv.id,
        invoiceId: inv.id,
        invoiceNumber: inv.invoiceNumber,
        amount: Number(inv.amount),
        method: methodLabel,
        paymentSource,
        bankName: bankNameDisplay,
        accountNumber: manual?.accountNumber || null,
        accountName: manual?.accountName || null,
        status,
        invoiceStatus: inv.status,
        invoicePaidAt: inv.paidAt?.toISOString() || null,
        invoiceDueDate: inv.dueDate?.toISOString() || null,
        invoiceType: inv.invoiceType || null,
        packageName: issuedPackageName(inv),
        notes: manual?.notes || null,
        proofUrl: manual?.receiptImage || null,
        createdAt: (manual?.createdAt || inv.createdAt).toISOString(),
        confirmedAt: manual?.approvedAt?.toISOString() || inv.paidAt?.toISOString() || null,
        rejectedAt: (manual?.status === 'REJECTED' && manual?.approvedAt)
          ? manual.approvedAt.toISOString()
          : null,
        rejectionReason: manual?.rejectionReason || null,
      };
    });

    return NextResponse.json({
      success: true,
      data: {
        payments: mapped,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      },
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json(
      { success: false, message: 'حدث خطأ' },
      { status: 500 }
    );
  }
}

// POST - Create payment
export async function POST(request: NextRequest) {
  try {
    const user = await getCustomerUserFromRequest(request);
    if (!user) {
      return NextResponse.json(
        { success: false, message: 'Unauthorized' },
        { status: 401 }
      );
    }

    const { invoiceId, amount, method, accountNumber, accountName, notes } = await request.json();

    const paid = parsePaymentAmount(amount);
    if (typeof invoiceId !== 'string' || !invoiceId || !paid || !method) {
      return NextResponse.json(
        { success: false, message: 'رقم الفاتورة والمبلغ وطريقة الدفع مطلوبة' },
        { status: 400 }
      );
    }

    if (!accountName) {
      return NextResponse.json(
        { success: false, message: 'الاسم الكامل للمرسِل مطلوب' },
        { status: 400 }
      );
    }

    const payment = await prisma.$transaction(async tx => {
      if (!await lockCustomerSession(tx, request, user.id)) throw new SettlementConflict('أعد تسجيل الدخول.', 401);
      return submitManualReceipt(tx, {
        userId: user.id, invoiceId, amount: paid, bankName: method,
        accountNumber: accountNumber || null, accountName, paymentDate: new Date(), notes: notes || null,
      }, { id: user.id });
    });

    return NextResponse.json({
      success: true,
      message: 'تم تسجيل الدفعة بنجاح وهي بانتظار تأكيد الإدارة.',
      data: {
        id: payment.id,
        invoiceId: payment.invoiceId,
        invoiceNumber: payment.invoice?.invoiceNumber || 'N/A',
        amount: Number(payment.amount),
        method: payment.bankName,
        status: payment.status.toLowerCase(),
        notes: payment.notes,
        createdAt: payment.createdAt.toISOString(),
      },
    });
  } catch (error: unknown) {
    if (error instanceof SettlementConflict) return NextResponse.json({ success: false, message: error.message }, { status: error.status });
    return NextResponse.json(
      { success: false, message: 'حدث خطأ' },
      { status: 500 }
    );
  }
}
