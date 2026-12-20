import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { packagePrice } from '@/server/finance/package-price';
import { nanoid } from 'nanoid';
import crypto from 'crypto';
import { sendPushToUser } from '@/server/services/notifications/push-templates.service';
import { rateLimit } from '@/server/middleware/rate-limit';
import { nowWIB } from '@/lib/timezone';
import { generateInvoiceNumber } from '@/server/services/billing/invoice.service';
import { createAdminNotification } from '@/server/services/notifications/admin-notification.service';

// Helper to verify customer token using CustomerSession
async function verifyCustomerToken(request: NextRequest) {
  try {
    const token = request.headers.get('authorization')?.replace('Bearer ', '');

    if (!token) {
      return null;
    }

    const session = await prisma.customerSession.findFirst({
      where: {
        token,
        verified: true,
        expiresAt: { gte: new Date() },
      },
    });

    if (!session) {
      return null;
    }

    const user = await prisma.pppoeUser.findUnique({
      where: { id: session.userId },
      include: { profile: true }
    });

    return user;
  } catch (error) {
    console.error('Token verification error:', error);
    return null;
  }
}

// POST - Create invoice for package upgrade
export async function POST(request: NextRequest) {
  const rateLimitResult = await rateLimit(request, { max: 5, windowMs: 60 * 1000 });
  if (rateLimitResult) return NextResponse.json({ error: 'Too many requests' }, { status: 429 });

  try {
    const user = await verifyCustomerToken(request);

    if (!user) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 401 }
      );
    }

    const body = await request.json();
    const { packageId, expectedAmount } = body;

    if (typeof packageId !== 'string' || !packageId.trim()) {
      return NextResponse.json(
        { success: false, error: 'Package ID is required' },
        { status: 400 }
      );
    }

    const package_data = await prisma.pppoeProfile.findUnique({
      where: { id: packageId }
    });

    if (!package_data || package_data.hiddenFromPublic || !package_data.isActive) {
      return NextResponse.json(
        { success: false, error: 'Package not found' },
        { status: 404 }
      );
    }

    if (user.status.toLowerCase() !== 'active') {
      return NextResponse.json({ success: false, error: 'لا يمكن تغيير الباقة قبل استعادة الاشتراك.' }, { status: 409 });
    }
    const quote = packagePrice(package_data);
    // Older clients omit expectedAmount. The server always determines the price.
    if (!quote || (expectedAmount !== undefined && expectedAmount !== quote.amount)) {
      return NextResponse.json({ success: false, error: 'حدّث الباقات وراجع المبلغ قبل إنشاء الفاتورة.' }, { status: 409 });
    }

    if (user.profileId === packageId) {
      return NextResponse.json(
        { success: false, error: 'أنت مشترك بالفعل في هذه الباقة' },
        { status: 400 }
      );
    }

    const isUpgrade = package_data.price > (user.profile?.price || 0);
    const actionLabel = isUpgrade ? 'ترقية الباقة' : 'تغيير الباقة';

    const company = await prisma.company.findFirst();

    // Generate invoice number
    const invoiceNumber = generateInvoiceNumber();

    // Calculate due date (7 days from now)
    const dueDate = nowWIB();
    dueDate.setUTCDate(dueDate.getUTCDate() + 7);

    const paymentToken = crypto.randomBytes(32).toString('hex');
    const baseUrl = (company?.baseUrl || process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
    const paymentLink = `${baseUrl}/pay/${paymentToken}`;

    const invoice = await prisma.$transaction(async tx => {
      const invoice = await tx.invoice.create({
        data: {
          issuedProfileId: package_data.id,
          issuedProfileName: package_data.name,
          issuedProfilePrice: package_data.price,
          id: nanoid(),
          invoiceNumber,
          userId: user.id,
          amount: quote.amount,
          status: 'PENDING',
          dueDate,
          customerName: user.name,
          customerPhone: user.phone,
          customerEmail: user.email,
          customerUsername: user.username,
          invoiceType: 'ADDON',
          baseAmount: quote.baseAmount,
          taxRate: quote.taxRate || null,
          paymentToken, paymentLink,
          additionalFees: {
            items: [
              {
                description: `${actionLabel} إلى ${package_data.name}`,
                quantity: 1,
                unitPrice: quote.amount,
                amount: quote.amount,
                metadata: {
                  type: 'package_change',
                  newPackageId: packageId,
                  newPackageName: package_data.name,
                  oldPackageId: user.profileId,
                  oldPackageName: user.profile?.name
                }
              }
            ]
          }
        }
      });

      // Log activity
      await tx.activityLog.create({
        data: {
          userId: user.id,
          username: user.username,
          module: 'customer_upgrade',
          action: 'package_upgrade_request',
          description: `Customer requested package change to ${package_data.name}`,
          metadata: JSON.stringify({
            invoiceId: invoice.id,
            packageId,
            packageName: package_data.name,
            amount: invoice.amount
          }),
          ipAddress: request.headers.get('x-forwarded-for') || request.headers.get('x-real-ip') || 'unknown'
        }
      });
      return invoice;
    });

    // ============================================
    // CREATE ADMIN NOTIFICATION
    // ============================================
    try {
      const oldPackageName = user.profile?.name || 'الباقة السابقة';
      await createAdminNotification({
        data: {
          type: 'package_change_request',
          title: 'طلب تغيير باقة',
          message: `طلب ${user.name || user.username} تغيير الباقة: ${oldPackageName} ← ${package_data.name} (${invoice.amount.toLocaleString('en-US')} ر.ي)`,
          link: `/admin/invoices`,
          createdAt: nowWIB(),
        },
      });
    } catch (notifErr) {
      console.error('[Upgrade Package] Admin notification error:', notifErr);
    }

    // ============================================
    // FCM PUSH TO CUSTOMER: invoice created
    // ============================================
    try {
      await sendPushToUser(user.id, 'package-change-invoice', {
        customerName: user.name,
        username: user.username,
        invoiceNumber: invoice.invoiceNumber,
        amount: invoice.amount,
        profileName: package_data.name,
        companyName: company?.name || '',
        companyPhone: company?.phone || '',
      });
    } catch (pushErr) {
      console.error('[Upgrade Package] FCM push error:', pushErr);
    }

    return NextResponse.json({
      success: true,
      invoice: {
        id: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        ...quote,
        amount: invoice.amount,
        dueDate: invoice.dueDate,
        paymentLink
      },
      paymentLink
    });

  } catch (error: any) {
    console.error('Package upgrade error:', error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500 }
    );
  }
}
