import { getCustomerUserFromRequest } from '@/server/auth/customer-session';
import { invoicePaymentSource } from '@/server/finance/payment-source';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';

// GET - Get customer payment history (all invoices)
export async function GET(request: NextRequest) {
  try {
    const user = await getCustomerUserFromRequest(request);
    if (!user) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 401 }
      );
    }

    const invoices = await prisma.invoice.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        invoiceNumber: true,
        amount: true,
        status: true,
        dueDate: true,
        paidAt: true,
        paymentToken: true,
        paymentLink: true,
        createdAt: true,
        invoiceType: true, paymentMethod: true, paidById: true,
        additionalFees: true,
        payments: {
          orderBy: { paidAt: 'desc' },
          take: 1,
          select: { id: true, method: true, status: true },
        },
        manualPayments: {
          where: { userId: user.id },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 1,
          select: {
            id: true,
            bankName: true,
            accountName: true,
            status: true,
            rejectionReason: true,
          },
        },
      }
    });

    return NextResponse.json({
      success: true,
      payments: invoices.map(inv => {
        const paymentSource = invoicePaymentSource(inv);
        const manual = !paymentSource || paymentSource === 'manual' ? inv.manualPayments[0] : null;

        // Detect package change from additionalFees metadata
        let isPackageChange = false;
        let packageChangeDescription: string | null = null;
        try {
          const fees = inv.additionalFees as any;
          const item = fees?.items?.[0];
          if (['package_change', 'package_upgrade'].includes(item?.metadata?.type)) {
            isPackageChange = true;
            packageChangeDescription = item.description || `تغيير الباقة إلى ${item.metadata?.newPackageName || ''}`;
          }
        } catch { /* ignore */ }

        return {
          id: inv.id,
          invoiceNumber: inv.invoiceNumber,
          amount: inv.amount,
          status: inv.status,
          dueDate: inv.dueDate.toISOString(),
          paidAt: inv.paidAt?.toISOString() || null,
          paymentToken: inv.paymentToken,
          paymentLink: inv.paymentLink,
          createdAt: inv.createdAt.toISOString(),
          invoiceType: inv.invoiceType,
          isPackageChange,
          packageChangeDescription,
          manualPaymentId: manual?.id || null,
          manualPaymentStatus: manual?.status?.toLowerCase() || null,
          manualPaymentBank: manual?.bankName || null,
          manualPaymentAccountName: manual?.accountName || null,
          manualPaymentRejectionReason: manual?.rejectionReason || null,
          paymentSource,
        };
      })
    }, { headers: { 'Cache-Control': 'private, no-store' } });

  } catch {
    return NextResponse.json(
      { success: false, error: 'تعذّر تحميل سجل الدفعات.' },
      { status: 500 }
    );
  }
}
