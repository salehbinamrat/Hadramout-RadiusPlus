import { registrationScope, sameReviewer } from '@/server/auth/registration-scope';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { requirePermission } from '@/server/middleware/api-auth';

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const authCheck = await requirePermission('registrations.reject');
  if (!authCheck.authorized) return authCheck.response;

  try {
    const scope = await resolveSessionOperatorScope(authCheck.session);
    if (scope.isDenied) return NextResponse.json({ error: 'غير مصرح.' }, { status: 403 });
    const visibility = registrationScope(scope);
    const { id } = await params;

    return await prisma.$transaction(async tx => {
      if (!await sameReviewer(tx, scope)) return NextResponse.json({ error: 'تغيّر النطاق.' }, { status: 409 });
      const registration = await tx.registrationRequest.findFirst({
        where: { id, AND: [visibility] },
        select: { id: true, invoiceId: true, pppoeUserId: true, status: true },
      });

      if (!registration) {
        return NextResponse.json(
          { error: 'Registration not found' },
          { status: 404 }
        );
      }

      // Registration cleanup must never cascade into a live service,
      // RADIUS credentials or issued bills. Use the subscriber workflow.
      if (registration.invoiceId || registration.pppoeUserId || !['PENDING', 'REJECTED'].includes(registration.status)) {
        return NextResponse.json({ error: 'احتُفظ بالتسجيل لارتباطه بخدمة أو فاتورة.' }, { status: 409 });
      }

      await tx.registrationRequest.delete({
        where: { id },
      });

      return NextResponse.json({
        success: true,
        message: 'Registration deleted successfully',
      });
    }, { isolationLevel: 'Serializable' });
  } catch {
    console.error('Delete registration failed');
    return NextResponse.json(
      { error: 'Failed to delete registration' },
      { status: 500 }
    );
  }
}
