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
    const { id } = await params;

    return await prisma.$transaction(async tx => {
      const registration = await tx.registrationRequest.findUnique({
        where: { id },
        include: {
          pppoeUser: {select: {username: true, _count: {select: {invoices: true}}}},
        },
      });

      if (!registration) {
        return NextResponse.json(
          { error: 'Registration not found' },
          { status: 404 }
        );
      }

      if (registration.invoiceId || registration.pppoeUser?._count.invoices) {
        return NextResponse.json(
          { error: 'يرتبط التسجيل أو المشترك بفواتير صادرة. تم الاحتفاظ بالتسجيل والخدمة والفواتير.' },
          { status: 409 }
        );
      }

      if (registration.pppoeUserId && registration.pppoeUser) {
        await tx.radcheck.deleteMany({
          where: { username: registration.pppoeUser.username },
        });

        await tx.radusergroup.deleteMany({
          where: { username: registration.pppoeUser.username },
        });

        await tx.radreply.deleteMany({
          where: { username: registration.pppoeUser.username },
        });

        await tx.pppoeUser.delete({
          where: { id: registration.pppoeUserId },
        });
      }

      await tx.registrationRequest.delete({
        where: { id },
      });

      return NextResponse.json({
        success: true,
        message: 'Registration deleted successfully',
      });
    }, { isolationLevel: 'Serializable' });
  } catch (error: any) {
    console.error('Delete registration error:', error);
    return NextResponse.json(
      { error: 'Failed to delete registration' },
      { status: 500 }
    );
  }
}
