import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { supportsCustomerCheckout } from '@/server/finance/customer-gateways';
import { canOpenGatewayCheckout } from '@/server/finance/gateway-invoice';
import { createMidtransPayment } from '@/server/services/payment/midtrans.service';
import { createXenditInvoice } from '@/server/services/payment/xendit.service';
import { createDuitkuClient } from '@/server/services/payment/duitku.service';
import { createTripayClient } from '@/server/services/payment/tripay.service';
import { rateLimit, RateLimitPresets } from '@/server/middleware/rate-limit';
import { reserveInvoicePayment } from '@/server/finance/payment-reservation';
import { createQrisPayment, type QrisPayment } from '@/server/services/payment/qris-own.service';
import { voucherOrderExpiresAt } from '@/server/services/notifications/voucher-order-notify.service';
import nodeCrypto from 'crypto';
import { z } from '@/lib/parse-body';

// Zod schema for payment creation — validates and prevents mass assignment
const paymentCreateSchema = z.object({
  invoiceId: z.string().min(1).optional(),
  orderNumber: z.string().max(64).optional(),
  amount: z.number().int().positive().optional(),
  gateway: z.enum(['midtrans', 'xendit', 'duitku', 'tripay', 'manual', 'cash', 'transfer', 'qris_own']),
  type: z.enum(['invoice', 'voucher']).optional(),
  paymentMethod: z.string().max(64).optional(),
  paymentToken: z.string().max(128).optional(),
}).refine(
  (data) => data.invoiceId || (data.orderNumber && data.amount),
  { message: 'Either invoiceId or (orderNumber + amount) is required' }
);

export const dynamic = 'force-dynamic';

/** Response shape the pay pages already understand for QRIS Mandiri. */
function qrisResponse(q: QrisPayment) {
  return {
    success: true,
    orderId: q.orderId,
    paymentUrl: q.paymentUrl,
    snapToken: '',
    qrString: q.qrString,
    gateway: 'qris_own',
    isQrisOwn: true,
    amount: q.baseAmount,
    uniqueAmount: q.uniqueAmount,
    expiresAt: q.expiresAt,
    note: `ادفع المبلغ المحدد ${q.uniqueAmount.toLocaleString('en-US')} (دون تقريب)`,
  };
}

/**
 * GET handler to prevent 500 errors from browser prefetch
 */
export async function GET() {
  return NextResponse.json(
    { error: 'Method not allowed. Use POST to create payment.' },
    { status: 405 }
  );
}

/**
 * Create Payment Transaction
 * POST /api/payment/create
 * Body: { invoiceId, gateway }
 */
export async function POST(request: NextRequest) {
  try {
    const limited = await rateLimit(request, RateLimitPresets.strict);
    if (limited) {
      return NextResponse.json(
        { error: 'Too many requests. Please try again later.' },
        { status: 429 }
      );
    }

    let body;
    try {
      const raw = await request.json();
      const result = paymentCreateSchema.safeParse(raw);
      if (!result.success) {
        const errors = result.error.flatten().fieldErrors as Record<string, string[]>;
        return NextResponse.json(
          { error: 'Validation failed', details: errors },
          { status: 400 }
        );
      }
      body = result.data;
    } catch (parseError) {
      console.error('[Payment Create] Failed to parse request body:');
      return NextResponse.json(
        { error: 'Invalid request body' },
        { status: 400 }
      );
    }

    const { invoiceId, orderNumber, amount, gateway, type, paymentMethod, paymentToken } = body;

    // The voucher payment page supplies its order-specific token.
    if (type === 'voucher') {
      if (!orderNumber || !amount || !gateway || !paymentToken) {
        return NextResponse.json(
          { error: 'يلزم رقم الطلب ورابط دفع صالح والمبلغ والبوابة.' },
          { status: 400 }
        );
      }

      const order = await prisma.voucherOrder.findFirst({
        where: { orderNumber, paymentToken, totalAmount:amount },
        include: { profile: true }
      });

      if (!order) {
        return NextResponse.json({ error: 'Voucher order not found' }, { status: 404 });
      }

      if (order.status === 'PAID') {
        return NextResponse.json({ error: 'Order already paid' }, { status: 400 });
      }
      if (order.status !== 'PENDING' || voucherOrderExpiresAt(order.createdAt) < new Date()) {
        return NextResponse.json({ error: 'انتهت صلاحية هذا الطلب أو تم إلغاؤه. يرجى إنشاء طلب جديد.' }, { status: 400 });
      }

      if (gateway === 'qris_own') {
        try {
          const qris = await createQrisPayment({
            orderId: `${order.orderNumber}-${Date.now()}`,
            baseAmount: order.totalAmount,
            returnPath: order.paymentToken ? `/evoucher/pay/${order.paymentToken}` : undefined,
          });
          return NextResponse.json(qrisResponse(qris));
        } catch (e) {
          return NextResponse.json({ error: 'تعذر إنشاء طلب الدفع' }, { status: 400 });
        }
      }
      return await createVoucherPayment(order, gateway);
    }

    // For invoices (PPPoE)
    if (!paymentToken) return NextResponse.json({error:'يلزم رابط دفع صالح.'},{status:403});
    if (!invoiceId || !gateway) {
      return NextResponse.json(
        { error: 'Invoice ID and gateway are required' },
        { status: 400 }
      );
    }

    const invoice = await prisma.invoice.findUnique({
      where: { id: invoiceId },
      include: {
        user: {
          include: {
            profile: true
          }
        }
      }
    });

    if (!invoice) {
      return NextResponse.json(
        { error: 'Invoice not found' },
        { status: 404 }
      );
    }

    if (invoice.status === 'PAID') {
      return NextResponse.json(
        { error: 'Invoice already paid' },
        { status: 400 }
      );
    }

    if (!invoice.paymentToken) {
      return NextResponse.json(
        { error: 'Invoice payment token not found' },
        { status: 400 }
      );
    }

    if (invoice.paymentToken !== paymentToken) return NextResponse.json({error:'رابط الدفع غير صالح.'},{status:403});
    if (!['PENDING','OVERDUE'].includes(invoice.status)) return NextResponse.json({error:'الفاتورة غير قابلة للسداد.'},{status:409});

    if (!canOpenGatewayCheckout(invoice, invoice.user)) {
      return NextResponse.json({ error: 'تحتاج الفاتورة إلى مراجعة الإدارة قبل السداد.' }, { status: 409 });
    }

    if (!['manual', 'cash', 'transfer'].includes(gateway) && !supportsCustomerCheckout(gateway)) {
      return NextResponse.json({ success: false, error: 'بوابة الدفع غير متاحة حاليًا.' }, { status: 400 });
    }

    // Generate orderId early — used by qris_own and gateway flows
    const orderId = `${invoice.invoiceNumber}-${Date.now()}-${nodeCrypto.randomBytes(4).toString('hex')}`;

    // ── QRIS Mandiri (qris_own) — no third-party gateway needed ──────────────
    if (gateway === 'qris_own') {
      try {
        const qris = await createQrisPayment({
          orderId,
          baseAmount: invoice.amount,
          invoiceId: invoice.id,
          userId: invoice.userId,
          returnPath: invoice.paymentToken ? `/pay/${invoice.paymentToken}` : undefined,
        });
        return NextResponse.json(qrisResponse(qris));
      } catch (e) {
        return NextResponse.json({ error: 'تعذر إنشاء طلب الدفع' }, { status: 400 });
      }
    }

    // ── Offline payment methods (manual, cash, transfer) — no gateway needed ──
    if (gateway === 'manual' || gateway === 'cash' || gateway === 'transfer') {
      try {
        await prisma.payment.create({
          data: {
            id: crypto.randomUUID(),
            invoiceId: invoice.id,
            amount: invoice.amount,
            method: gateway,
            gatewayId: null,
            status: 'pending',
          }
        });
      } catch (paymentError: any) {
        if (paymentError?.code !== 'P2002') throw paymentError;
        return NextResponse.json({error:'يوجد طلب سداد سابق لهذه الفاتورة.'},{status:409});
      }

      // Log to webhook log
      try {
        await prisma.webhookLog.create({
          data: {
            id: crypto.randomUUID(),
            gateway,
            orderId,
            status: 'pending',
            transactionId: null,
            amount: invoice.amount,
            payload: JSON.stringify({ type: 'invoice', invoiceId: invoice.id, method: gateway, createdAt: new Date() }),
            response: JSON.stringify({ method: gateway, note: 'Offline payment — awaiting confirmation' }),
            success: true,
          }
        });
      } catch (logError) {
        console.error('Failed to create webhook log:');
      }

      return NextResponse.json({
        success: true,
        orderId,
        paymentUrl: '',
        snapToken: '',
        gateway,
        isOffline: true,
        note: gateway === 'cash' ? 'دفع نقدي — بانتظار تأكيد الإدارة' :
              gateway === 'transfer' ? 'تحويل بنكي يدوي — بانتظار تأكيد إيصال التحويل من الإدارة' :
              'دفع يدوي — بانتظار تأكيد الإدارة',
      });
    }

    const gatewayConfig = await prisma.paymentGateway.findUnique({
      where: { provider: gateway }
    });

    if (!gatewayConfig || !gatewayConfig.isActive) {
      return NextResponse.json(
        { error: 'Payment gateway not available' },
        { status: 400 }
      );
    }

    // Get customer info (use snapshot if user deleted)
    const customerName = invoice.user?.name || invoice.customerName || 'Customer';
    const customerPhone = invoice.user?.phone || invoice.customerPhone;
    if(!customerPhone) return NextResponse.json({error:'يلزم رقم هاتف المشترك للدفع.'},{status:422});
    const customerEmail = invoice.user?.email || `invoice-${invoice.invoiceNumber}@example.com`;

    // Compute base URL for callbacks/return URLs
    // Use the configured callback origin.
    const companyForBase = await prisma.company.findFirst({ select: { baseUrl: true } });
    const appBaseUrl = companyForBase?.baseUrl || process.env.NEXT_PUBLIC_APP_URL || process.env.NEXTAUTH_URL;
    if (!appBaseUrl || !/^https:\/\//.test(appBaseUrl)) {
      return NextResponse.json({error:'اضبط الرابط الآمن للشبكة قبل الدفع الإلكتروني.'},{status:503});
    }
    const reservation=await reserveInvoicePayment(prisma,{invoiceId:invoice.id,orderId,gateway,amount:invoice.amount,paymentToken});
    if(reservation.state==='resume') return NextResponse.json({success:true,paymentId:reservation.id,orderId:reservation.orderId,paymentUrl:reservation.paymentUrl});
    if(reservation.state!=='reserved') return NextResponse.json({error:'توجد محاولة دفع قيد المعالجة أو تغيرت الفاتورة.'},{status:409});

    let paymentUrl = '';
    let snapToken = '';
    let transactionId = '';
    let qrString = ''; // For Duitku QRIS

    // ============================================
    // CREATE PAYMENT VIA GATEWAY
    // ============================================

    if (gateway === 'midtrans') {
      try {
        const result = await createMidtransPayment({
          orderId,
          amount: invoice.amount,
          customerName,
          customerEmail,
          customerPhone,
          invoiceToken: invoice.paymentToken,
          baseUrl: appBaseUrl,
          items: [
            {
              id: invoice.id,
              name: `Invoice ${invoice.invoiceNumber}`,
              price: invoice.amount,
              quantity: 1
            }
          ]
        });

        snapToken = result.token;
        paymentUrl = result.redirect_url || '';
      } catch (error) {
        console.error('[Midtrans] Payment creation error:');
        return NextResponse.json(
          { error: 'Failed to create Midtrans payment' },
          { status: 500 }
        );
      }
    } else if (gateway === 'xendit') {
      try {
        const result = await createXenditInvoice({
          externalId: orderId,
          amount: invoice.amount,
          payerEmail: customerEmail,
          description: `Payment for Invoice ${invoice.invoiceNumber}`,
          customerName,
          customerPhone,
          invoiceToken: invoice.paymentToken,
          baseUrl: appBaseUrl,
        });

        
        transactionId = result.id || '';
        paymentUrl = (result as any).invoice_url || result.invoiceUrl || '';
        
        if (!paymentUrl) {
          console.error('[Xendit] No payment URL in response:');
        }
      } catch (error) {
        console.error('[Xendit] Payment creation error:');
        return NextResponse.json(
          { error: 'Failed to create Xendit payment' },
          { status: 500 }
        );
      }
    } else if (gateway === 'duitku') {
      try {
        const duitku = createDuitkuClient(
          gatewayConfig.duitkuMerchantCode || '',
          gatewayConfig.duitkuApiKey || '',
          `${appBaseUrl}/api/payment/webhook`,
          `${appBaseUrl}/pay/${invoice.paymentToken}`,
          gatewayConfig.duitkuEnvironment === 'sandbox'
        );

        const result = await duitku.createInvoice({
          invoiceId: orderId,
          amount: invoice.amount,
          customerName,
          customerEmail,
          customerPhone,
          description: `Payment for Invoice ${invoice.invoiceNumber}`,
          expiryMinutes: 1440, // 24 hours
          paymentMethod: paymentMethod || 'SP', // Use selected method or default to ShopeePay QRIS
        });

        transactionId = result.reference;
        paymentUrl = result.paymentUrl;
        qrString = result.qrString || ''; // Store QR string for frontend

      } catch (error) {
        console.error('[Duitku] Payment creation error:');
        const errMsg = error instanceof Error ? error.message : 'Unknown error';
        // Return 400 for Duitku business errors (min amount, channel unavailable)
        const isBusinessError = errMsg.includes('Minimum Payment') || errMsg.includes('not available');
        return NextResponse.json(
          { error: 'تعذر إنشاء دفعة Duitku' },
          { status: isBusinessError ? 400 : 500 }
        );
      }
    } else if (gateway === 'tripay') {
      try {
        const tripay = createTripayClient(
          gatewayConfig.tripayMerchantCode || '',
          gatewayConfig.tripayApiKey || '',
          gatewayConfig.tripayPrivateKey || '',
          gatewayConfig.tripayEnvironment === 'sandbox'
        );

        const result = await tripay.createTransaction({
          method: paymentMethod || 'QRIS', // the channel the customer picked
          merchantRef: orderId,
          amount: invoice.amount,
          customerName,
          customerEmail,
          customerPhone,
          orderItems: [
            {
              name: `Invoice ${invoice.invoiceNumber}`,
              price: invoice.amount,
              quantity: 1,
            },
          ],
          callbackUrl: `${appBaseUrl}/api/payment/webhook`,
          returnUrl: `${appBaseUrl}/pay/${invoice.paymentToken}`,
          expiredTime: 86400, // 24 hours
        });

        if (result.success && result.data) {
          transactionId = result.data.reference;
          paymentUrl = result.data.checkout_url || result.data.pay_url || '';
          qrString = result.data.qr_code || '';


        }
      } catch (error) {
        console.error('[Tripay] Payment creation error:');
        return NextResponse.json(
          { error: 'Failed to create Tripay payment' },
          { status: 500 }
        );
      }
    } else {
      return NextResponse.json(
        { error: 'Unsupported payment gateway' },
        { status: 400 }
      );
    }

    // ============================================
    // A callback may have already completed the attempt while the provider was responding.
    if (!paymentUrl && !snapToken && !qrString) return NextResponse.json({error:'لم تُرجع البوابة رابط دفع صالحًا.'},{status:502});
    const ready=await prisma.paymentAttempt.updateMany({
      where:{id:reservation.id,orderId,status:'CREATED'},
      data:{status:'PENDING',paymentUrl:paymentUrl || null,snapToken:snapToken || null,qrString:qrString || null},
    });
    if(!ready.count) return NextResponse.json({error:'تغيرت حالة الدفع. حدّث تفاصيل الفاتورة.'},{status:409});

    // Also create legacy payment record for backward compatibility
    try {
      await prisma.payment.create({
        data: {
          id: crypto.randomUUID(),
          invoiceId: invoice.id,
          amount: invoice.amount,
          method: `${gateway}_${gateway === 'midtrans' ? 'snap' : 'invoice'}`,
          gatewayId: gatewayConfig.id,
          status: 'pending'
        }
      });
    } catch (paymentError: any) {
      // P2002 = unique constraint on invoiceId — payment record already exists
      // This is OK, the PaymentAttempt is the real idempotency guard
      if (paymentError?.code !== 'P2002') {
        console.error('[Payment Create] Failed to create payment record:');
      }
    }


    try {
      await prisma.webhookLog.create({
        data: {
          id: crypto.randomUUID(),
          gateway,
          orderId,
          status: 'pending',
          transactionId: transactionId || null,
          amount: invoice.amount,
          payload: JSON.stringify({ type: 'invoice', invoiceId: invoice.id, createdAt: new Date() }),
          response: JSON.stringify({ initiated:true }),
          success: true
        }
      });
    } catch (logError) {
      console.error('Failed to create webhook log:');
    }

    return NextResponse.json({
      success: true,
      paymentId: reservation.id,
      orderId,
      paymentUrl,
      snapToken,
      qrString: qrString || undefined // Include QR string if available (Duitku QRIS)
    });

  } catch (error) {
    console.error('❌ Payment creation error:');
    return NextResponse.json(
      { 
        error: 'Failed to create payment'
      },
      { status: 500 }
    );
  }
}

async function createVoucherPayment(order: any, gateway: string) {
  const gatewayConfig = await prisma.paymentGateway.findUnique({
    where: { provider: gateway }
  });

  if (!gatewayConfig || !gatewayConfig.isActive) {
    return NextResponse.json(
      { error: 'Payment gateway not available' },
      { status: 400 }
    );
  }

  const customerName = order.customerName;
  const customerPhone = order.customerPhone;
  const customerEmail = order.customerEmail || `order-${order.orderNumber}@example.com`;
  const orderId = `${order.orderNumber}-${Date.now()}`;

  let paymentUrl = '';
  let snapToken = '';
  let qrString = ''; // For Duitku QRIS

  const company = await prisma.company.findFirst();
  const baseUrl = company?.baseUrl || process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';
  
  if (gateway === 'midtrans') {
    try {
      const snap = new (await import('midtrans-client')).default.Snap({
        isProduction: gatewayConfig.midtransEnvironment === 'production',
        serverKey: gatewayConfig.midtransServerKey!,
        clientKey: gatewayConfig.midtransClientKey!
      });

      const parameter = {
        transaction_details: {
          order_id: orderId,
          gross_amount: order.totalAmount
        },
        customer_details: {
          first_name: customerName,
          email: customerEmail,
          phone: customerPhone
        },
        item_details: [
          {
            id: order.id,
            name: `Voucher ${order.profile.name} (${order.quantity}x)`,
            price: order.totalAmount,
            quantity: 1
          }
        ],
        callbacks: {
          finish: `${baseUrl}/evoucher/pay/${order.paymentToken}?status=success`,
          error: `${baseUrl}/evoucher/pay/${order.paymentToken}?status=failed`,
          pending: `${baseUrl}/evoucher/pay/${order.paymentToken}?status=pending`
        },
        notification_url: `${baseUrl}/api/payment/webhook`
      };

      const transaction = await snap.createTransaction(parameter);
      snapToken = transaction.token;
      paymentUrl = transaction.redirect_url;
    } catch (error) {
      console.error('[Midtrans] Payment creation error:');
      return NextResponse.json(
        { error: 'Failed to create Midtrans payment' },
        { status: 500 }
      );
    }
  } else if (gateway === 'xendit') {
    try {
      const { Xendit } = await import('xendit-node');
      const xendit = new Xendit({ secretKey: gatewayConfig.xenditApiKey! });
      const { Invoice } = xendit;
      
      const invoice = await Invoice.createInvoice({
        data: {
          externalId: orderId,
          amount: order.totalAmount,
          payerEmail: customerEmail,
          description: `Payment for Voucher Order ${order.orderNumber}`,
          customer: {
            givenNames: customerName,
            mobileNumber: customerPhone
          },
          invoiceDuration: 86400,
          currency: 'YER',
          reminderTime: 1,
          successRedirectUrl: `${baseUrl}/evoucher/pay/${order.paymentToken}?status=success`,
          failureRedirectUrl: `${baseUrl}/evoucher/pay/${order.paymentToken}?status=failed`,
          // xendit-node v7's CreateInvoiceRequest has no per-invoice callback/webhook
          // URL field — Xendit only supports a single account-level webhook URL,
          // configured in the Xendit Dashboard → Settings → Webhooks, pointed at
          // /api/payment/webhook (which already verifies x-callback-token).
        }
      });

      paymentUrl = (invoice as any).invoice_url || (invoice as any).invoiceUrl || '';
    } catch (error) {
      console.error('[Xendit] Payment creation error:');
      return NextResponse.json(
        { error: 'Failed to create Xendit payment' },
        { status: 500 }
      );
    }
  } else if (gateway === 'duitku') {
    try {
      const duitku = createDuitkuClient(
        gatewayConfig.duitkuMerchantCode || '',
        gatewayConfig.duitkuApiKey || '',
        `${baseUrl}/api/payment/webhook`,
        `${baseUrl}/evoucher/pay/${order.paymentToken}`,
        gatewayConfig.duitkuEnvironment === 'sandbox'
      );

      const result = await duitku.createInvoice({
        invoiceId: orderId,
        amount: order.totalAmount,
        customerName,
        customerEmail,
        customerPhone,
        description: `Payment for Voucher Order ${order.orderNumber}`,
        expiryMinutes: 1440, // 24 hours
        paymentMethod: 'SP', // Default QRIS
      });

      paymentUrl = result.paymentUrl;
      qrString = result.qrString || '';

    } catch (error) {
      console.error('[Duitku] Payment creation error:');
      return NextResponse.json(
        { error: 'Failed to create Duitku payment' },
        { status: 500 }
      );
    }
  } else if (gateway === 'tripay') {
    try {
      const tripay = createTripayClient(
        gatewayConfig.tripayMerchantCode || '',
        gatewayConfig.tripayApiKey || '',
        gatewayConfig.tripayPrivateKey || '',
        gatewayConfig.tripayEnvironment === 'sandbox'
      );

      const result = await tripay.createTransaction({
        method: 'QRIS', // Default QRIS, bisa dikustomisasi
        merchantRef: orderId,
        amount: order.totalAmount,
        customerName,
        customerEmail,
        customerPhone,
        orderItems: [
          {
            name: `Voucher ${order.profile.name}`,
            price: order.totalAmount,
            quantity: 1,
          },
        ],
        callbackUrl: `${baseUrl}/api/payment/webhook`,
        returnUrl: `${baseUrl}/evoucher/pay/${order.paymentToken}`,
        expiredTime: 86400, // 24 hours
      });

      if (result.success && result.data) {
        paymentUrl = result.data.checkout_url || result.data.pay_url || '';
        qrString = result.data.qr_code || '';


      }
    } catch (error) {
      console.error('[Tripay] Payment creation error:');
      return NextResponse.json(
        { error: 'Failed to create Tripay payment' },
        { status: 500 }
      );
    }
  } else {
    return NextResponse.json(
      { error: 'Unsupported payment gateway' },
      { status: 400 }
    );
  }

  
  try {
    await prisma.webhookLog.create({
      data: {
        id: crypto.randomUUID(),
        gateway,
        orderId,
        status: 'pending',
        transactionId: null,
        amount: order.totalAmount,
        payload: JSON.stringify({ type: 'voucher', orderId: order.id, orderNumber: order.orderNumber, createdAt: new Date() }),
        response: JSON.stringify({ initiated:true }),
        success: true
      }
    });

  } catch (logError) {
    console.error('Failed to create webhook log:');
  }

  return NextResponse.json({
    success: true,
    orderId,
    paymentUrl,
    snapToken,
    qrString: qrString || undefined // Include QR string if available (Duitku QRIS)
  });
}
