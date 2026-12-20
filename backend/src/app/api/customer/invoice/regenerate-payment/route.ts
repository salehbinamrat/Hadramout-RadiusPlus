import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { supportsCustomerCheckout } from '@/server/finance/customer-gateways';
import { canOpenGatewayCheckout } from '@/server/finance/gateway-invoice';
import { reserveInvoicePayment, saveGatewayLink } from '@/server/finance/payment-reservation';
import { createMidtransPayment } from '@/server/services/payment/midtrans.service';
import { createXenditInvoice } from '@/server/services/payment/xendit.service';
import { createDuitkuClient } from '@/server/services/payment/duitku.service';
import { createTripayClient } from '@/server/services/payment/tripay.service';

// Helper to verify customer token
async function verifyCustomerToken(request: NextRequest) {
  try {
    const token = request.headers.get('authorization')?.replace('Bearer ', '');
    if (!token) return null;

    const session = await prisma.customerSession.findFirst({
      where: {
        token,
        verified: true,
        expiresAt: { gte: new Date() },
      },
    });

    if (!session) return null;

    return await prisma.pppoeUser.findUnique({
      where: { id: session.userId },
      select: {
        id: true,
        username: true,
        status: true,
        profileId: true,
        balance: true,
        name: true,
        email: true,
        phone: true,
      }
    });
  } catch (error) {
    console.error('Token verification error:', error);
    return null;
  }
}

export async function POST(request: NextRequest) {
  try {
    const pppoeUser = await verifyCustomerToken(request);
    if (!pppoeUser) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json();
    const { invoiceId, gateway } = body;

    if (!invoiceId || !['midtrans', 'xendit', 'duitku', 'tripay'].includes(gateway)) {
      return NextResponse.json(
        { error: 'يجب تحديد رقم الفاتورة وبوابة الدفع' },
        { status: 400 }
      );
    }

    if (!supportsCustomerCheckout(gateway)) {
      return NextResponse.json({ success: false, error: 'بوابة الدفع غير متاحة حاليًا.' }, { status: 400 });
    }

    const invoice = await prisma.invoice.findFirst({
      where: {
        id: invoiceId,
        userId: pppoeUser.id,
        status: { in: ['PENDING', 'OVERDUE'] }
      }
    });

    if (!invoice) {
      return NextResponse.json(
        { error: 'Invoice غير موجود أو مدفوع مسبقاً' },
        { status: 404 }
      );
    }

    if (!canOpenGatewayCheckout(invoice, pppoeUser)) {
      return NextResponse.json({ error: 'تحتاج الفاتورة إلى مراجعة الإدارة قبل السداد.' }, { status: 409 });
    }

    const gatewayConfig = await prisma.paymentGateway.findFirst({
      where: {
        provider: gateway,
        isActive: true
      }
    });

    if (!gatewayConfig) {
      return NextResponse.json(
        { error: 'بوابة الدفع غير متاحة حاليًا' },
        { status: 400 }
      );
    }

    let paymentUrl: string | null = null;
    const orderId = `${invoice.invoiceNumber}-${Date.now()}`;
    const reservation = await reserveInvoicePayment(prisma, {
      invoiceId: invoice.id, orderId, gateway, amount: invoice.amount, paymentToken: invoice.paymentToken || '',
    });
    if (reservation.state === 'resume') {
      return NextResponse.json({ success: true, paymentUrl: reservation.paymentUrl, orderId: reservation.orderId });
    }
    if (reservation.state !== 'reserved') {
      return NextResponse.json({ error: 'يوجد طلب دفع قيد المراجعة أو تغيّرت بيانات الفاتورة.' }, { status: 409 });
    }
    const customerEmail = pppoeUser.email || `${pppoeUser.username}@customer.com`;

    // Compute base URL with localhost check + request header fallback
    const companyForBase = await prisma.company.findFirst({ select: { baseUrl: true } });
    const _proto = request.headers.get('x-forwarded-proto') || 'http';
    const _host = request.headers.get('x-forwarded-host') || request.headers.get('host') || '';
    const _inferred = _host ? `${_proto}://${_host}` : '';
    const appBaseUrl = (companyForBase?.baseUrl && !companyForBase.baseUrl.includes('localhost'))
      ? companyForBase.baseUrl
      : (_inferred && !_inferred.includes('localhost'))
        ? _inferred
        : companyForBase?.baseUrl || process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';

    console.log('[Regenerate Payment] Creating payment for invoice:', invoice.invoiceNumber);
    console.log('[Regenerate Payment] Gateway:', gateway);

    try {
      if (gateway === 'midtrans') {
        const result = await createMidtransPayment({
          orderId,
          amount: invoice.amount,
          customerName: pppoeUser.name,
          customerEmail: customerEmail,
          customerPhone: pppoeUser.phone,
          invoiceToken: invoice.paymentToken || '',
          baseUrl: appBaseUrl,
          items: [{
            id: invoice.invoiceType || 'topup',
            name: invoice.invoiceType === 'TOPUP' ? 'شحن رصيد' : 'سداد فاتورة',
            price: invoice.amount,
            quantity: 1
          }]
        });
        paymentUrl = result.redirect_url;
      } else if (gateway === 'xendit') {
        const result = await createXenditInvoice({
          externalId: orderId,
          amount: invoice.amount,
          payerEmail: customerEmail,
          description: invoice.invoiceType === 'TOPUP' ? 'شحن الرصيد' : 'سداد فاتورة',
          customerName: pppoeUser.name,
          customerPhone: pppoeUser.phone,
          invoiceToken: invoice.paymentToken || '',
          baseUrl: appBaseUrl,
        });
        paymentUrl = result.invoiceUrl;
      } else if (gateway === 'duitku') {
        const duitku = createDuitkuClient(
          gatewayConfig.duitkuMerchantCode || '',
          gatewayConfig.duitkuApiKey || '',
          `${appBaseUrl}/api/payment/webhook`,
          `${appBaseUrl}/customer`,
          gatewayConfig.duitkuEnvironment === 'sandbox'
        );

        const result = await duitku.createInvoice({
          invoiceId: orderId,
          amount: invoice.amount,
          customerName: pppoeUser.name,
          customerEmail: customerEmail,
          customerPhone: pppoeUser.phone,
          description: invoice.invoiceType === 'TOPUP' ? 'شحن الرصيد' : 'سداد فاتورة',
          expiryMinutes: 1440,
          paymentMethod: 'SP', // Default QRIS
        });

        paymentUrl = result.paymentUrl;
      } else if (gateway === 'tripay') {
        const tripay = createTripayClient(
          gatewayConfig.tripayMerchantCode || '',
          gatewayConfig.tripayApiKey || '',
          gatewayConfig.tripayPrivateKey || '',
          gatewayConfig.tripayEnvironment === 'sandbox'
        );

        const result = await tripay.createTransaction({
          method: 'QRIS',
          merchantRef: orderId,
          amount: invoice.amount,
          customerName: pppoeUser.name,
          customerEmail: customerEmail,
          customerPhone: pppoeUser.phone,
          orderItems: [{
            name: invoice.invoiceType === 'TOPUP' ? 'شحن رصيد' : 'سداد فاتورة',
            price: invoice.amount,
            quantity: 1,
          }],
          callbackUrl: `${appBaseUrl}/api/payment/webhook`,
          returnUrl: `${appBaseUrl}/customer`,
          expiredTime: 86400,
        });

        if (result.success && result.data) {
          paymentUrl = result.data.checkout_url || result.data.pay_url || '';
        } else {
          throw new Error(result.message || 'Failed to create Tripay payment');
        }
      }

      if (!paymentUrl) {
        throw new Error('لم تُرجع بوابة الدفع رابط الدفع');
      }

      const linked = await saveGatewayLink(prisma, invoice.id, orderId, gateway, paymentUrl);
      if (!linked) {
        return NextResponse.json({ error: 'تغيّرت حالة الدفع. راجع الفاتورة.' }, { status: 409 });
      }

      return NextResponse.json({
        success: true,
        paymentUrl: paymentUrl,
        message: 'تم إنشاء رابط الدفع بنجاح'
      });

    } catch (error: any) {
      console.error('[Regenerate Payment] Error:', error);
      return NextResponse.json(
        { 
          success: false,
          error: `فشل إنشاء عملية الدفع: ${error.message}`,
        },
        { status: 500 }
      );
    }

  } catch (error: any) {
    console.error('[Regenerate Payment] Error:', error);
    return NextResponse.json(
      { error: error.message || 'حدث خطأ' },
      { status: 500 }
    );
  }
}
