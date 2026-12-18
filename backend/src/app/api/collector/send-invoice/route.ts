import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { verifyCollector } from '@/server/auth/collector-auth';
import { getCollectorScope, inScope } from '@/server/auth/collector-scope';
import { WhatsAppService } from '@/server/services/notifications/whatsapp.service';
import { getCurrentTimezone } from '@/lib/timezone';

/**
 * POST /api/collector/send-invoice
 * Send paid invoice confirmation to customer via WhatsApp
 *
 * Body: { invoiceId: string }
 */
export async function POST(req: NextRequest) {
  const collector = await verifyCollector(req);
  if (!collector) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { invoiceId } = await req.json();
    if (!invoiceId) {
      return NextResponse.json({ error: 'Invoice ID is required' }, { status: 400 });
    }

    const invoice = await prisma.invoice.findUnique({
      where: { id: invoiceId },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            phone: true,
            username: true,
            customerId: true,
            areaId: true,
            routerId: true,
            area: { select: { name: true } },
            profile: { select: { name: true } },
          },
        },
      },
    });

    if (!invoice) {
      return NextResponse.json({ error: 'Invoice غير موجود' }, { status: 404 });
    }

    if (!inScope(await getCollectorScope(collector.id), invoice.user)) {
      return NextResponse.json({ error: 'هذا المشترك ليس ضمن منطقتك أو الراوتر المسند إليك' }, { status: 403 });
    }

    if (invoice.status !== 'PAID') {
      return NextResponse.json({ error: 'الفاتورة غير مسددة بعد' }, { status: 400 });
    }

    const customerPhone = invoice.user?.phone || invoice.customerPhone;
    if (!customerPhone) {
      return NextResponse.json({ error: 'رقم الهاتف مشترك غير موجود' }, { status: 400 });
    }

    const company = await prisma.company.findFirst();
    const companyName = company?.name || 'حضرموت رايدوس';
    const companyPhone = company?.phone || '';

    const paidDate = invoice.paidAt
      ? new Date(invoice.paidAt).toLocaleDateString('ar-u-nu-latn', {
          day: '2-digit',
          month: 'long',
          year: 'numeric',
          timeZone: getCurrentTimezone(),
        })
      : '-';

    const amount = `${invoice.amount.toLocaleString('en-US')}`;

    const message = `*إيصال سداد فاتورة*

*Nama:* ${invoice.user?.name || invoice.customerName || '-'}
*رقم المشترك:* ${invoice.user?.customerId || '-'}
*No Invoice:* ${invoice.invoiceNumber}
*Tanggal Bayar:* ${paidDate}
*Jumlah:* ${amount}
*Metode:* ${invoice.paymentMethod || 'Tunai'}
*Dikumpulkan oleh:* ${collector.name}

شكراً لسدادكم.
${companyName}
الهاتف: ${companyPhone}`;

    const activeProviders = await prisma.whatsapp_providers.findMany({
      where: { isActive: true },
    });

    if (activeProviders.length === 0) {
      return NextResponse.json({
        success: false,
        error: 'خدمة الواتساب غير مهيأة بعد. يرجى التواصل مع الإدارة.',
      }, { status: 400 });
    }

    await WhatsAppService.sendMessage({
      phone: customerPhone,
      message,
    });

    return NextResponse.json({
      success: true,
      message: `تم إرسال إيصال السداد إلى ${customerPhone} عبر واتساب`,
    });
  } catch (error: any) {
    console.error('Collector send-invoice error:', error);
    return NextResponse.json({
      success: false,
      error: error.message || 'تعذر إرسال invoice',
    }, { status: 500 });
  }
}
