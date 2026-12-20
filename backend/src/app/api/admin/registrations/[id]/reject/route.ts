import { registrationScope, sameReviewer } from '@/server/auth/registration-scope';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { requirePermission } from '@/server/middleware/api-auth';
import { sendRegistrationRejection } from '@/server/services/notifications/whatsapp-templates.service';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requirePermission('registrations.reject');
    if (!auth.authorized) return auth.response;
    const scope = await resolveSessionOperatorScope(auth.session);
    if (scope.isDenied) return NextResponse.json({ error: 'غير مصرح.' }, { status: 403 });
    const visibility = registrationScope(scope);
    const { id } = await params;
    const body = await request.json();
    const { reason } = body;

    if (!reason) {
      return NextResponse.json(
        { error: 'Rejection reason is required' },
        { status: 400 }
      );
    }

    const registration = await prisma.registrationRequest.findFirst({
      where: { id, AND: [visibility] },
    });

    if (!registration) {
      return NextResponse.json(
        { error: 'Registration not found' },
        { status: 404 }
      );
    }

    if (registration.status !== 'PENDING') {
      return NextResponse.json(
        { error: 'Only pending registrations can be rejected' },
        { status: 400 }
      );
    }

    const decision = await prisma.$transaction(async tx => {
      if (!await sameReviewer(tx, scope)) return { count: 0 };
      return tx.registrationRequest.updateMany({
        where: { id, AND: [visibility], updatedAt: registration.updatedAt, status: 'PENDING' },
        data: {
          status: 'REJECTED',
          rejectionReason: reason,
        },
      });
    }, { isolationLevel: 'Serializable' });
    if (decision.count !== 1) return NextResponse.json({ error: 'تغيّر الطلب.' }, { status: 409 });

    // Fire-and-forget: a failed WhatsApp must not undo the rejection.
    sendRegistrationRejection({
      customerName: registration.name,
      customerPhone: registration.phone,
      reason,
    }).catch(() => {});

    return NextResponse.json({
      success: true,
      message: 'Registration rejected',
    });
  } catch {
    console.error('Reject registration failed');
    return NextResponse.json(
      { error: 'Failed to reject registration' },
      { status: 500 }
    );
  }
}
