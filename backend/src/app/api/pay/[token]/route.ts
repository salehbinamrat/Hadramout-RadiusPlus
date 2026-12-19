import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  try {
    const { token: rawToken } = await context.params;
    const token = decodeURIComponent(rawToken).trim();

    // Try by payment token first
    let invoice = await prisma.invoice.findFirst({
      where: { paymentToken: token },
      include: {
        user: {
          select: { id: true, username: true, name: true, phone: true, email: true },
        },
      },
    });

    // Fallback: try by invoiceNumber (in case link shared with invoice number)
    if (!invoice) {
      invoice = await prisma.invoice.findFirst({
        where: { invoiceNumber: token },
        include: {
          user: {
            select: { id: true, username: true, name: true, phone: true, email: true },
          },
        },
      });
    }

    if (!invoice) {
      return NextResponse.json(
        { success: false, error: 'Invoice غير موجود أو token غير صالح' },
        { status: 404 }
      );
    }
    
    console.log('[DEBUG] Invoice found:', invoice.invoiceNumber, 'Status:', invoice.status);

    // If already paid, block manual confirmation
    if (invoice.status === 'PAID') {
      return NextResponse.json(
        { success: false, error: 'هذه الفاتورة مدفوعة مسبقاً' },
        { status: 400 }
      );
    }

    if (invoice.status === 'CANCELLED' || invoice.amount <= 0) {
      return NextResponse.json({ success: false, error: 'الفاتورة ملغاة أو غير متاحة للدفع.' }, { status: 409 });
    }

    // Check if there's already a pending or approved manual payment for this invoice
    const existingPayment = await prisma.manualPayment.findFirst({
      where: {
        invoiceId: invoice.id,
        status: { in: ['PENDING', 'APPROVED'] },
      },
    });

    if (existingPayment) {
      if (existingPayment.status === 'PENDING') {
        return NextResponse.json(
          { 
            success: false, 
            error: 'تأكيد سداد هذه الفاتورة قيد المراجعة حالياً. يرجى انتظار تحقق الإدارة.' 
          },
          { status: 400 }
        );
      }
      if (existingPayment.status === 'APPROVED') {
        return NextResponse.json(
          { 
            success: false, 
            error: 'تمت الموافقة على سداد هذه الفاتورة مسبقاً.' 
          },
          { status: 400 }
        );
      }
    }

    // Success response
    return NextResponse.json({
      success: true,
      invoice: {
        id: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        amount: invoice.amount,
        status: invoice.status,
        dueDate: invoice.dueDate,
        paidAt: invoice.paidAt,
        customerName: invoice.customerName || invoice.user?.name || 'Customer',
        customerUsername: invoice.customerUsername || invoice.user?.username || '',
        customerPhone: invoice.customerPhone || invoice.user?.phone || '',
        userId: invoice.userId,
      },
    });
  } catch (error: any) {
    console.error('Get invoice by token error:', error);
    return NextResponse.json(
      { success: false, error: 'تعذر تحميل invoice' },
      { status: 500 }
    );
  }
}
