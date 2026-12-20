import { registrationScope, sameReviewer } from '@/server/auth/registration-scope';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { requirePermission } from '@/server/middleware/api-auth';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requirePermission('registrations.approve');
    if (!auth.authorized) return auth.response;
    const scope = await resolveSessionOperatorScope(auth.session);
    if (scope.isDenied) return NextResponse.json({ error: 'غير مصرح.' }, { status: 403 });
    const visibility = registrationScope(scope);
    const { id } = await params;

    const registration = await prisma.registrationRequest.findFirst({
      where: { id, AND: [visibility] },
      include: {
        profile: true,
        pppoeUser: { select: { id: true } },
        invoice: true,
      },
    });

    if (!registration) {
      return NextResponse.json(
        { error: 'Registration not found' },
        { status: 404 }
      );
    }

    if (registration.status !== 'APPROVED') {
      return NextResponse.json(
        { error: 'Registration must be approved first' },
        { status: 400 }
      );
    }

    if (!registration.pppoeUser) {
      return NextResponse.json(
        { error: 'PPPoE user not created yet' },
        { status: 400 }
      );
    }

    // Update registration status to INSTALLED
    // Invoice already created during approve — no need to create new one
    const decision = await prisma.$transaction(async tx => {
      if (!await sameReviewer(tx, scope)) return { count: 0 };
      return tx.registrationRequest.updateMany({
        where: { id, AND: [visibility], updatedAt: registration.updatedAt, status: 'APPROVED' },
        data: {
          status: 'INSTALLED',
        },
      });
    }, { isolationLevel: 'Serializable' });
    if (decision.count !== 1) return NextResponse.json({ error: 'تغيّر الطلب.' }, { status: 409 });

    return NextResponse.json({
      success: true,
      message: 'Installation marked as done',
      invoice: registration.invoice ? {
        id: registration.invoice.id,
        invoiceNumber: registration.invoice.invoiceNumber,
        amount: registration.invoice.amount,
        status: registration.invoice.status,
        dueDate: registration.invoice.dueDate,
        paymentLink: registration.invoice.paymentLink,
      } : null,
    });
  } catch {
    console.error('Mark installed failed');
    return NextResponse.json(
      { error: 'Failed to mark installation done' },
      { status: 500 }
    );
  }
}
