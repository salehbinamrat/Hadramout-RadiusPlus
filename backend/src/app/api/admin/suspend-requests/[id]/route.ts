import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { requirePermission } from '@/server/middleware/api-auth';
import { pushToCustomer } from '@/server/services/notifications/event-notices.service';

/**
 * PUT /api/admin/suspend-requests/[id]
 * Approve or reject a suspend request
 * Body: { action: 'APPROVE' | 'REJECT', adminNotes?: string }
 */
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const authCheck = await requirePermission('customers.isolate');
  if (!authCheck.authorized) return authCheck.response;

  const { id } = await params;
  const body = await request.json();
  const { action, adminNotes } = body;

  if (!['APPROVE', 'REJECT'].includes(action)) {
    return NextResponse.json({ error: 'يجب أن يكون الإجراء APPROVE أو REJECT' }, { status: 400 });
  }

  const req = await prisma.suspendRequest.findUnique({
    where: { id },
    include: { user: true },
  });
  if (!req) {
    return NextResponse.json({ error: 'الطلب غير موجود' }, { status: 404 });
  }
  if (req.status !== 'PENDING') {
    return NextResponse.json(
      { error: `تمت معالجة الطلب مسبقًا (${req.status})` },
      { status: 409 }
    );
  }

  const newStatus = action === 'APPROVE' ? 'APPROVED' : 'REJECTED';
  const now = new Date();

  const updated = await prisma.suspendRequest.update({
    where: { id },
    data: {
      status: newStatus,
      adminNotes: adminNotes?.trim() || null,
      approvedAt: now,
      approvedBy: authCheck.session.user?.name || authCheck.session.user?.email || 'admin',
    },
    include: {
      user: {
        select: { id: true, name: true, username: true, customerId: true, phone: true, status: true },
      },
    },
  });

  // If APPROVE and the suspend has already started, apply it now through
  // the suspend check (DB status 'isolated' + RADIUS + MikroTik). This used
  // to write status 'stopped', which is not a status the rest of the app
  // knows; the hourly job then turned it into 'isolated' and the request
  // was never ended. Ending + restore is handled by runSuspendCheck too.
  if (action === 'APPROVE' && req.startDate <= now) {
    // Runs in the background: the pass also touches other customers' routers,
    // and the approval itself is already saved. The hourly job retries a miss.
    void import('@/server/cron/invoice-jobs')
      .then(({ runSuspendCheck }) => runSuspendCheck())
      .catch((e: any) => console.error('[SuspendRequest] Immediate suspend apply failed (cron will retry):', e?.message || e));
  }

  await pushToCustomer(
    req.userId,
    action === 'APPROVE' ? 'تمت الموافقة على طلب الإيقاف المؤقت' : 'تم رفض طلب الإيقاف المؤقت',
    action === 'APPROVE'
      ? 'تمت الموافقة على طلب إيقاف اشتراكك مؤقتاً.'
      : `تم رفض طلب إيقاف اشتراكك مؤقتاً${adminNotes?.trim() ? `: ${adminNotes.trim().slice(0, 100)}` : '.'}`,
  );

  return NextResponse.json({ success: true, data: updated });
}
