import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { sendVoucherOrderMessage } from '@/server/services/notifications/voucher-order-notify.service';
import { createVoucherOrder, VoucherOrderError } from '@/server/services/evoucher-order';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { profileId, notificationMethod = 'both' } = body;
    const customerName = String(body.customerName ?? '').trim();
    const quantity = Number(body.quantity ?? 1);
    // Keep only the contacts for the channels the buyer chose: the voucher
    // codes later go to every contact stored on the order.
    const wantsWa = notificationMethod === 'whatsapp' || notificationMethod === 'both';
    const wantsEmail = notificationMethod === 'email' || notificationMethod === 'both';
    const customerPhone = wantsWa ? String(body.customerPhone ?? '').trim() : '';
    const customerEmail = wantsEmail ? String(body.customerEmail ?? '').trim() : '';

    if (typeof profileId !== 'string' || !profileId || !customerName || !['whatsapp', 'email', 'both'].includes(notificationMethod)) {
      return NextResponse.json({ error: 'الاسم والباقة مطلوبان' }, { status: 400 });
    }
    if (wantsWa && !/^\+?\d[\d\s-]{7,16}$/.test(customerPhone)) {
      return NextResponse.json({ error: 'رقم الواتساب غير صالح' }, { status: 400 });
    }
    if (wantsEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) {
      return NextResponse.json({ error: 'عنوان البريد الإلكتروني غير صالح' }, { status: 400 });
    }
    const company = await prisma.company.findFirst({select: {baseUrl: true}});
    const baseUrl = company?.baseUrl || process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';
    const { order, replayed } = await createVoucherOrder(prisma, {
      profileId, quantity, customerName, customerPhone, customerEmail: customerEmail || null,
      requestKey: body.requestKey, expectedSellingPrice: body.expectedSellingPrice,
    }, baseUrl);
    if (!replayed) {
      try { await sendVoucherOrderMessage('payment-link', order); }
      catch { console.warn('Voucher order created, notification unavailable.'); }
    }

    return NextResponse.json({
      success: true, replayed,
      order: {
        id: order.id,
        orderNumber: order.orderNumber,
        paymentToken: order.paymentToken,
        paymentLink: order.paymentLink,
        totalAmount: order.totalAmount,
        profile: order.profile,
      },
      message: 'الطلب جاهز للدفع.',
    }, { status: replayed ? 200 : 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof VoucherOrderError) {
      return NextResponse.json({error: error.message}, {status: error.status});
    }
    console.error('Voucher purchase failed', (error as {code?: string})?.code);
    return NextResponse.json({ error: 'تعذر إنشاء الطلب' }, { status: 500 });
  }
}
