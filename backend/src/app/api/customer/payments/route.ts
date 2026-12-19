import { invoicePaymentSource } from '@/server/finance/payment-source';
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

// Helper to verify customer token
async function verifyCustomerToken(request: NextRequest) {
  try {
    const token = request.headers.get('authorization')?.replace('Bearer ', '');
    if (!token) return null;

    const session = await prisma.customerSession.findFirst({
      where: {
        token,
        verified: true,
        expiresAt: { gte: new Date() },
      },
    });

    if (!session) return null;

    return await prisma.pppoeUser.findUnique({
      where: { id: session.userId },
    });
  } catch (error) {
    console.error('Token verification error:', error);
    return null;
  }
}

// GET - Get customer payment history
export async function GET(request: NextRequest) {
  try {
    const user = await verifyCustomerToken(request);
    if (!user) {
      return NextResponse.json(
        { success: false, message: 'Unauthorized' },
        { status: 401 }
      );
    }

    const { searchParams } = new URL(request.url);
    const page = parseInt(searchParams.get('page') || '1');
    const limit = parseInt(searchParams.get('limit') || '10');
    const skip = (page - 1) * limit;

    // Fetch from invoice table (covers ALL payment methods: gateway, admin mark-paid, manual transfer)
    // Show: PAID invoices + any invoice that has a manualPayment (pending/rejected transfers)
    const [invoices, total] = await Promise.all([
      prisma.invoice.findMany({
        where: {
          userId: user.id,
          OR: [
            { status: 'PAID' },
            { manualPayments: { some: {} } },
          ],
        },
        orderBy: { createdAt: 'desc' },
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
          user: {
            select: {
              profile: { select: { name: true, price: true } },
            },
          },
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
            orderBy: { createdAt: 'desc' },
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
            { manualPayments: { some: {} } },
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
        packageName: inv.user?.profile?.name || null,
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
    });
  } catch (error: any) {
    console.error('Get payments error:', error);
    return NextResponse.json(
      { success: false, message: 'حدث خطأ', error: error.message },
      { status: 500 }
    );
  }
}

// POST - Create payment
export async function POST(request: NextRequest) {
  try {
    const user = await verifyCustomerToken(request);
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

    const payment = await prisma.$transaction(tx => submitManualReceipt(tx, {
      userId: user.id, invoiceId, amount: paid, bankName: method,
      accountNumber: accountNumber || null, accountName, paymentDate: new Date(), notes: notes || null,
    }, { id: user.id }));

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
  } catch (error: any) {
    if (error instanceof SettlementConflict) return NextResponse.json({ success: false, message: error.message }, { status: error.status });
    console.error('Create payment error:', error);
    return NextResponse.json(
      { success: false, message: 'حدث خطأ', error: error.message },
      { status: 500 }
    );
  }
}
