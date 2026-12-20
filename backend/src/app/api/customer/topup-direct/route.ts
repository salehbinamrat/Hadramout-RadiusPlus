import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { supportsCustomerCheckout } from '@/server/finance/customer-gateways';
import { saveGatewayLink } from '@/server/finance/payment-reservation';
import { createMidtransPayment } from '@/server/services/payment/midtrans.service';
import { createXenditInvoice } from '@/server/services/payment/xendit.service';
import { createDuitkuClient } from '@/server/services/payment/duitku.service';
import { createTripayClient } from '@/server/services/payment/tripay.service';
import { nowWIB } from '@/lib/timezone';
import { z, parseBody } from '@/lib/parse-body';
import crypto from 'crypto';
import { createQrisPayment, qrisOwnAvailable } from '@/server/services/payment/qris-own.service';

const topupDirectSchema = z.object({
  amount: z.number().int().min(10000, 'الحد الأدنى للشحن هو 10,000 ر.ي').max(2147483647),
  gateway: z.enum(['midtrans', 'xendit', 'duitku', 'tripay', 'qris_own']),
  paymentChannel: z.string().max(100).optional(),
});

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
        name: true,
        email: true,
        phone: true,
        balance: true
      }
    });
  } catch (error) {
    console.error('Token verification error:', error);
    return null;
  }
}

export async function POST(request: NextRequest) {
  try {
    // Verify customer token
    const pppoeUser = await verifyCustomerToken(request);
    if (!pppoeUser) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { data, error } = await parseBody(request, topupDirectSchema);
    if (error) return error;
    const { amount, gateway, paymentChannel } = data;

    if (!supportsCustomerCheckout(gateway)) {
      return NextResponse.json({ success: false, error: 'بوابة الدفع غير متاحة حاليًا.' }, { status: 400 });
    }

    if (pppoeUser.balance + amount > 2147483647) {
      return NextResponse.json({ error: 'يتجاوز الشحن الحد الأقصى لرصيد المحفظة.' }, { status: 409 });
    }

    // Verify payment gateway is active
    const gatewayConfig = await prisma.paymentGateway.findFirst({
      where: {
        provider: gateway,
        isActive: true
      }
    });

    // QRIS Mandiri is not a paymentGateway row; it is enabled in company settings.
    const useQris = gateway === 'qris_own' && (await qrisOwnAvailable());
    if (!gatewayConfig && !useQris) {
      return NextResponse.json(
        { error: 'بوابة الدفع غير متاحة حاليًا' },
        { status: 400 }
      );
    }

    // Create invoice first so every gateway callback/redirect has stable token + orderId
    let paymentUrl: string | null = null;
    const customerEmail = pppoeUser.email || `${pppoeUser.username}@customer.com`;

    const invoiceNumber = `TOPUP-${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
    const paymentToken = `pay-${Date.now()}-${crypto.randomBytes(16).toString('hex')}`;
    const dueDate = nowWIB();
    dueDate.setUTCDate(dueDate.getUTCDate() + 1);

    const invoice = await prisma.invoice.create({
      data: {
        id: `inv-topup-${crypto.randomUUID()}`,
        userId: pppoeUser.id,
        invoiceNumber,
        amount,
        dueDate,
        status: 'PENDING',
        paymentToken,
        paymentLink: null,
        customerName: pppoeUser.name,
        customerPhone: pppoeUser.phone,
        customerEmail,
        customerUsername: pppoeUser.username,
        invoiceType: 'TOPUP',
        baseAmount: amount,
        // Create a stable binding before exposing an order to a provider.
        paymentAttempts: useQris ? undefined : { create: { orderId: invoiceNumber, gateway, amount } },
      }
    });

    // Keep orderId aligned with invoiceNumber so webhook can resolve deterministically
    const orderId = invoice.invoiceNumber;

    // Compute base URL for callbacks/return URLs
    const companyForBase = await prisma.company.findFirst({ select: { baseUrl: true } });
    const _proto = request.headers.get('x-forwarded-proto') || 'http';
    const _host = request.headers.get('x-forwarded-host') || request.headers.get('host') || '';
    const _inferred = _host ? `${_proto}://${_host}` : '';
    const appBaseUrl = (companyForBase?.baseUrl && !companyForBase.baseUrl.includes('localhost'))
      ? companyForBase.baseUrl
      : (_inferred && !_inferred.includes('localhost'))
        ? _inferred
        : companyForBase?.baseUrl || process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';

    try {
      if (useQris) {
        const qris = await createQrisPayment({
          orderId,
          baseAmount: amount,
          invoiceId: invoice.id,
          userId: pppoeUser.id,
          returnPath: '/customer',
        });
        paymentUrl = qris.paymentUrl;
      } else if (gateway === 'midtrans') {
        const midtransResult = await createMidtransPayment({
          orderId,
          amount: amount,
          customerName: pppoeUser.name,
          customerEmail: customerEmail,
          customerPhone: pppoeUser.phone,
          invoiceToken: paymentToken,
          baseUrl: appBaseUrl,
          items: [{
            id: 'topup',
            name: `شحن رصيد`,
            price: amount,
            quantity: 1
          }]
        });
        paymentUrl = midtransResult.redirect_url;
        
      } else if (gateway === 'xendit') {
        const xenditResult = await createXenditInvoice({
          externalId: orderId,
          amount: amount,
          payerEmail: customerEmail,
          description: `شحن رصيد`,
          customerName: pppoeUser.name,
          customerPhone: pppoeUser.phone,
          invoiceToken: paymentToken,
          baseUrl: appBaseUrl,
        });
        paymentUrl = xenditResult.invoiceUrl;
        
      } else if (gateway === 'duitku') {

        const duitku = createDuitkuClient(
          gatewayConfig!.duitkuMerchantCode || '',
          gatewayConfig!.duitkuApiKey || '',
          `${appBaseUrl}/api/payment/webhook`,
          `${appBaseUrl}/payment/pending?token=${paymentToken}`,
          gatewayConfig!.duitkuEnvironment === 'sandbox'
        );

        const result = await duitku.createInvoice({
          invoiceId: orderId,
          amount: amount,
          customerName: pppoeUser.name,
          customerEmail: customerEmail,
          customerPhone: pppoeUser.phone,
          description: `شحن رصيد`,
          expiryMinutes: 1440, // 24 hours
          paymentMethod: paymentChannel || 'VC', // Use selected channel, fallback VA BCA
        });

        paymentUrl = result.paymentUrl;
        
      } else if (gateway === 'tripay') {

        const tripay = createTripayClient(
          gatewayConfig!.tripayMerchantCode || '',
          gatewayConfig!.tripayApiKey || '',
          gatewayConfig!.tripayPrivateKey || '',
          gatewayConfig!.tripayEnvironment === 'sandbox'
        );

        const result = await tripay.createTransaction({
          method: 'QRIS',
          merchantRef: orderId,
          amount: amount,
          customerName: pppoeUser.name,
          customerEmail: customerEmail,
          customerPhone: pppoeUser.phone,
          orderItems: [
            {
              name: `شحن رصيد`,
              price: amount,
              quantity: 1,
            },
          ],
          callbackUrl: `${appBaseUrl}/api/payment/webhook`,
          returnUrl: `${appBaseUrl}/payment/pending?token=${paymentToken}`,
          expiredTime: 86400, // 24 hours
        });

        if (result.success && result.data) {
          paymentUrl = result.data.checkout_url || result.data.pay_url || '';
        } else {
          console.error('[Top-Up Direct] Tripay failed:', result);
          throw new Error(result.message || 'Failed to create Tripay payment');
        }
      }

      if (!paymentUrl) {
        throw new Error('لم تُرجع بوابة الدفع رابط الدفع');
      }

    } catch {
      // A timeout is ambiguous. Keep the invoice and its attempt for a late
      // callback or review, including when it was already paid concurrently.
      await prisma.paymentAttempt.updateMany({
        where: { invoiceId: invoice.id, orderId, status: 'CREATED' },
        data: { status: 'PROCESSING', errorMessage: 'CHECKOUT_UNCONFIRMED' },
      });
      return NextResponse.json({
        success: false, invoiceNumber, gateway,
        error: 'تعذر تأكيد رابط الشحن. راجع الفاتورة قبل تكرار الطلب.',
      }, { status: 502 });
    }

    const updatedInvoice = await saveGatewayLink(prisma, invoice.id, orderId, gateway, paymentUrl);
    if (!updatedInvoice) {
      return NextResponse.json({ invoiceNumber, error: 'تغيّرت حالة الشحن. راجع الفاتورة.' }, { status: 409 });
    }

    return NextResponse.json({
      success: true,
      message: 'تم إنشاء فاتورة الشحن بنجاح',
      invoiceNumber: updatedInvoice.invoiceNumber,
      amount: updatedInvoice.amount,
      paymentUrl: paymentUrl,
      invoice: {
        id: updatedInvoice.id,
        invoiceNumber: updatedInvoice.invoiceNumber,
        amount: updatedInvoice.amount,
        status: updatedInvoice.status,
        dueDate: updatedInvoice.dueDate,
        paymentToken: updatedInvoice.paymentToken,
        paymentLink: paymentUrl
      }
    });

  } catch (error: any) {
    console.error('Top-up direct error:', error);
    return NextResponse.json(
      { error: error.message || 'تعذر إنشاء invoice top-up' },
      { status: 500 }
    );
  }
}
