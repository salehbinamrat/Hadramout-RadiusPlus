import { customerInvoicePage } from '@/server/finance/customer-invoice-page';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';

export async function GET(request: NextRequest) {
  try {
    const token = request.headers.get('authorization')?.replace('Bearer ', '');

    if (!token) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 401 }
      );
    }

    const session = await prisma.customerSession.findFirst({
      where: {
        token,
        verified: true,
        expiresAt: { gte: new Date() },
      },
    });

    if (!session) {
      return NextResponse.json(
        { success: false, error: 'Invalid or expired token' },
        { status: 401 }
      );
    }

    const { searchParams } = new URL(request.url);
    const page = Number(searchParams.get('page') ?? 1);
    const limit = Number(searchParams.get('limit') ?? 10);
    const filter = searchParams.get('status')?.toUpperCase();
    const invoiceId = searchParams.get('invoiceId')?.trim();
    if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100
      || (page - 1) * limit > 2147483647 || invoiceId === '' || (invoiceId && invoiceId.length > 191)) {
      return NextResponse.json({ success: false, error: 'تحقق من رقم الفاتورة والصفحة وحجمها.' }, { status: 400 });
    }
    if (filter && !['ALL', 'PENDING', 'UNPAID', 'PAID', 'OVERDUE', 'CANCELLED'].includes(filter)) {
      return NextResponse.json({ success: false, error: 'حالة الفاتورة غير معروفة.' }, { status: 400 });
    }
    const data = await prisma.$transaction(tx => customerInvoicePage(tx, {
      userId: session.userId, page, limit, invoiceId,
      status: filter === 'PAID' || filter === 'OVERDUE' || filter === 'CANCELLED' ? filter
        : filter === 'PENDING' || filter === 'UNPAID' ? { in: ['PENDING', 'OVERDUE'] } : undefined,
    }), { isolationLevel: 'RepeatableRead' });
    return NextResponse.json({ success: true, data });
  } catch (error) {
    console.error('Get invoices error:', error);
    return NextResponse.json({ success: false, error: 'تعذر تحميل الفواتير.' }, { status: 500 });
  }
}
