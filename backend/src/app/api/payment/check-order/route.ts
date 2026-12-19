import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';

import { gatewayInvoiceId } from '@/server/finance/gateway-invoice';

function mapInvoiceStatus(status: string): 'settlement' | 'pending' | 'cancel' {
  if (status === 'PAID') return 'settlement';
  if (status === 'CANCELLED' || status === 'OVERDUE') return 'cancel';
  return 'pending';
}

export async function GET(request: NextRequest) {
  try {
    const orderId = request.nextUrl.searchParams.get('orderId');

    if (!orderId) {
      return NextResponse.json({ error: 'orderId is required' }, { status: 400 });
    }

    // Agent deposit (UUID based order id)
    const deposit = await prisma.agentDeposit.findUnique({
      where: { id: orderId },
      include: { agent: true },
    });

    if (deposit) {
      return NextResponse.json({
        success: true,
        type: 'agent_deposit',
        status: deposit.status === 'PAID' ? 'settlement' : deposit.status === 'FAILED' ? 'cancel' : 'pending',
        deposit: {
          id: deposit.id,
          amount: deposit.amount,
          status: deposit.status,
          paidAt: deposit.paidAt,
          agentName: deposit.agent.name,
          newBalance: deposit.agent.balance,
        },
      });
    }

    const invoiceId = await gatewayInvoiceId(prisma, orderId);
    const invoice = invoiceId ? await prisma.invoice.findUnique({
      where: { id: invoiceId },
      include: {
        user: { select: { name: true, phone: true, username: true, expiredAt: true } },
      },
    }) : null;

    if (invoice) {
      return NextResponse.json({
        success: true,
        type: invoice.invoiceType === 'TOPUP' ? 'topup' : 'invoice',
        status: mapInvoiceStatus(invoice.status),
        invoice: {
          id: invoice.id,
          invoiceNumber: invoice.invoiceNumber,
          amount: invoice.amount,
          status: invoice.status,
          paidAt: invoice.paidAt,
          dueDate: invoice.dueDate,
          paymentToken: invoice.paymentToken,
          paymentLink: invoice.paymentLink,
          customerName: invoice.user?.name || invoice.customerName,
          customerPhone: invoice.user?.phone || invoice.customerPhone,
          customerUsername: invoice.user?.username || invoice.customerUsername,
          user: invoice.user ? {
            name: invoice.user.name,
            phone: invoice.user.phone,
            username: invoice.user.username,
            expiredAt: invoice.user.expiredAt,
          } : null,
        },
      });
    }

    // Last fallback: inspect webhook logs for raw status only
    const webhook = await prisma.webhookLog.findFirst({
      where: { orderId, success: true },
      orderBy: { createdAt: 'desc' },
    });

    if (webhook) {
      return NextResponse.json({
        success: true,
        type: 'unknown',
        status: webhook.status,
        orderId,
      });
    }

    return NextResponse.json({ error: 'Order not found' }, { status: 404 });
  } catch (error) {
    console.error('Check order status error:', error);
    return NextResponse.json({ error: 'Failed to check order status' }, { status: 500 });
  }
}
