import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { requirePermission } from '@/server/middleware/api-auth';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requirePermission('invoices.approve');
    if (!auth.authorized) return auth.response;
    const { id } = await params;

    const order = await prisma.voucherOrder.findUnique({
      where: { id },
    });

    if (!order) {
      return NextResponse.json(
        { success: false, error: 'Order not found' },
        { status: 404 }
      );
    }

    if (order.status !== 'PENDING') {
      return NextResponse.json(
        { success: false, error: 'Only pending orders can be cancelled' },
        { status: 400 }
      );
    }

    // A simultaneous settlement must never be overwritten by a stale cancellation.
    const changed = await prisma.voucherOrder.updateMany({
      where: { id, status: 'PENDING', paidAt: null, updatedAt: order.updatedAt, vouchers: { none: {} } },
      data: {
        status: 'CANCELLED',
      },
    });

    if (!changed.count) {
      return NextResponse.json({ success: false, error: 'تغيّر الطلب. حدّث القائمة ثم أعد المحاولة.' }, { status: 409 });
    }

    return NextResponse.json({
      success: true,
      message: 'Order cancelled successfully',
    });
  } catch (error: any) {
    console.error('Cancel order error:', error);
    return NextResponse.json(
      { success: false, error: 'Internal server error' },
      { status: 500 }
    );
  }
}
