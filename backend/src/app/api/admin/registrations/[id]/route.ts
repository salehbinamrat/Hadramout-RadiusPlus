import { NextRequest, NextResponse } from 'next/server';
import { hasFinancialHistory } from '@/server/finance/invoice-policy';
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

    const registration = await prisma.registrationRequest.findUnique({
      where: { id },
      include: {
        pppoeUser: true,
        invoice: true,
      },
    });

    if (!registration) {
      return NextResponse.json(
        { error: 'Registration not found' },
        { status: 404 }
      );
    }

    if (registration.invoiceId) {
      const invoiceId = registration.invoiceId;
      const deleted = await prisma.$transaction(async tx => {
        const invoice = await tx.invoice.findUnique({ where: { id: invoiceId } });
        if (!invoice || await hasFinancialHistory(tx, [invoice])) return false;
        await tx.invoice.delete({ where: { id: invoiceId } });
        return true;
      }, { isolationLevel: 'Serializable' });
      if (!deleted) return NextResponse.json({ error: 'التسجيل مرتبط بفاتورة محمية. راجع الحسابات.' }, { status: 409 });
    }

    if (registration.pppoeUserId && registration.pppoeUser) {
      await prisma.radcheck.deleteMany({
        where: { username: registration.pppoeUser.username },
      });

      await prisma.radusergroup.deleteMany({
        where: { username: registration.pppoeUser.username },
      });

      await prisma.radreply.deleteMany({
        where: { username: registration.pppoeUser.username },
      });

      await prisma.pppoeUser.delete({
        where: { id: registration.pppoeUserId },
      });
    }

    await prisma.registrationRequest.delete({
      where: { id },
    });

    return NextResponse.json({
      success: true,
      message: 'Registration deleted successfully',
    });
  } catch (error: any) {
    console.error('Delete registration error:', error);
    return NextResponse.json(
      { error: 'Failed to delete registration' },
      { status: 500 }
    );
  }
}
