import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { issuedPackageName } from '@/server/finance/invoice-profile';
import { customerGateways } from '@/server/finance/customer-gateways';

// GET - Get invoice by payment token
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await params;

    if (!token) {
      return NextResponse.json(
        { error: 'Payment token is required' },
        { status: 400 }
      );
    }

    const invoice = await prisma.invoice.findUnique({
      where: {
        paymentToken: token,
      },
      include: {
        user: {
          select: {
            name: true,
            phone: true,
            email: true,
            username: true,
            address: true,
            customerId: true,
            subscriptionType: true,
            status: true,
            profile: {
              select: {
                name: true,
                price: true,
                downloadSpeed: true,
                uploadSpeed: true,
              },
            },
            area: {
              select: {
                name: true,
              },
            },
            router: {
              select: {
                shortname: true,
              },
            },
          },
        },
      },
    });

    if (!invoice) {
      return NextResponse.json(
        { error: 'Invoice not found or invalid payment link' },
        { status: 404 }
      );
    }

    if (invoice.status === 'CANCELLED' || (invoice.status !== 'PAID' && invoice.amount <= 0)) {
      return NextResponse.json({ success: false, error: 'الفاتورة ملغاة أو غير متاحة للدفع.' }, { status: 409 });
    }

    const paymentGateways = await customerGateways(prisma);

    const company = await prisma.company.findFirst({
      select: {
        name: true,
        address: true,
        phone: true,
        email: true,
      },
    });

    return NextResponse.json({
      invoice: {
        ...invoice,
        profileName: issuedPackageName(invoice),
        // Use snapshot if user is deleted
        customerName: invoice.user?.name || invoice.customerName,
        customerPhone: invoice.user?.phone || invoice.customerPhone,
      },
      paymentGateways,
      company: company && { ...company, qrisEnabled: false },
    });
  } catch (error) {
    console.error('Get invoice by token error:', error);
    return NextResponse.json(
      { error: 'Failed to fetch invoice' },
      { status: 500 }
    );
  }
}
