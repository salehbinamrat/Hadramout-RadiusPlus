import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { requirePermission } from '@/server/middleware/api-auth';
import { pushToCustomer } from '@/server/services/notifications/event-notices.service';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requirePermission('invoices.approve');
    if (!auth.authorized) return auth.response;
    const { id } = await params;

    // Get transaction (for display purposes — the actual status check is atomic below)
    const transaction = await prisma.transaction.findUnique({
      where: { id },
      include: { category: true }
    });

    if (!transaction) {
      return NextResponse.json({ error: 'المعاملة غير موجودة' }, { status: 404 });
    }

    // ─── ATOMIC CONDITIONAL UPDATE ─────────────────────────────────────────────
    // Atomically check status = PENDING and update to FAILED in a single SQL statement.
    // This prevents the TOCTOU race condition where two concurrent requests (e.g.,
    // approve + reject, or two rejects) both see PENDING and both proceed.
    const rejectedAtISO = new Date().toISOString();

    const atomicResult = await prisma.$executeRaw`
      UPDATE transactions
      SET notes = JSON_SET(
        notes,
        '$.status', 'FAILED',
        '$.rejectedAt', ${rejectedAtISO},
        '$.rejectedBy', 'admin'
      )
      WHERE id = ${id}
        AND JSON_UNQUOTE(JSON_EXTRACT(notes, '$.status')) = 'PENDING'
    `;

    if (atomicResult === 0) {
      const currentData = transaction.notes ? JSON.parse(transaction.notes) : {};
      const currentStatus = currentData.status || 'UNKNOWN';
      return NextResponse.json(
        { error: `تمت معالجة العملية مسبقًا (الحالة: ${currentStatus})` },
        { status: 409 }
      );
    }

    const rejected = transaction.notes ? JSON.parse(transaction.notes) : {};
    if (rejected.pppoeUserId) {
      await pushToCustomer(
        rejected.pppoeUserId,
        'تم رفض طلب شحن الرصيد',
        `تم رفض طلب الشحن بمبلغ ${Number(transaction.amount).toLocaleString('en-US')} ر.ي. يرجى التواصل مع الإدارة عند الحاجة.`,
      );
    }

    // No balance increment on reject — just status change (already done above)
    // No financial transaction record needed for rejected requests

    return NextResponse.json({
      success: true,
      message: 'تم رفض طلب الشحن',
      transaction: {
        id: transaction.id,
        amount: Number(transaction.amount),
        status: 'FAILED'
      }
    });

  } catch (error) {
    console.error('Reject top-up error:', error);
    return NextResponse.json(
      { error: 'تعذر رفض طلب الشحن' },
      { status: 500 }
    );
  }
}
