import { canAccessPppoeRecord } from '@/server/auth/tenant-scope';
import { registrationScope, sameReviewer } from '@/server/auth/registration-scope';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { genCustomerId } from '@/lib/utils';
import crypto from 'crypto';
import { generateUniqueReferralCode } from '@/server/services/referral.service';
import { nowWIB } from '@/lib/timezone';
import { requirePermission } from '@/server/middleware/api-auth';
import { defaultPostpaidIsolirMode } from '@/server/services/billing/postpaid-isolir.service';
import { generateInvoiceNumber } from '@/server/services/billing/invoice.service';
import { quoteFirstPeriod, formatYMD } from '@/server/services/billing/first-period-quote';

// Helper to generate username from name and phone
function generateUsername(name: string, phone: string): string {
  const namePart = name
    .split(' ')[0]
    .toLowerCase()
    .replace(/[^a-z]/g, '');
  return `${namePart}-${phone}`;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const authCheck = await requirePermission('registrations.approve');
    if (!authCheck.authorized) return authCheck.response;
    const scope = await resolveSessionOperatorScope(authCheck.session);
    if (scope.isDenied) return NextResponse.json({ error: 'غير مصرح.' }, { status: 403 });
    const visibility = registrationScope(scope);
    const { id } = await params;
    const body = await request.json();
    const {
      installationFee = 0,
      subscriptionType = 'POSTPAID',
      billingDay = 1,
      areaId,
      routerId,
      connectionType = 'PPPOE',
      ipAddress,
      macAddress,
      username: customUsername,
      password: customPassword,
      prorate: prorateInput,
    } = body;

    // Installation fee is optional, default to 0
    const fee = Number(installationFee);
    if (!Number.isSafeInteger(fee) || fee < 0 || fee > 2147483647 ||
        [areaId, routerId, customUsername, customPassword].some(value => value != null && typeof value !== 'string')) {
      return NextResponse.json({ error: 'بيانات التسجيل غير صالحة.' }, { status: 400 });
    }

    if (!['POSTPAID', 'PREPAID'].includes(subscriptionType)) {
      return NextResponse.json(
        { error: 'Invalid subscription type' },
        { status: 400 }
      );
    }

    if (!['PPPOE', 'STATIC_IP', 'HOTSPOT'].includes(connectionType)) {
      return NextResponse.json(
        { error: 'Invalid connection type' },
        { status: 400 }
      );
    }

    // Validate billingDay (1-31)
    const validBillingDay = Math.min(Math.max(parseInt(billingDay) || 1, 1), 31);

    const registration = await prisma.registrationRequest.findFirst({
      where: { id, AND: [visibility] },
      include: { profile: true, area: true },
    });

    if (!registration) {
      return NextResponse.json(
        { error: 'Registration not found' },
        { status: 404 }
      );
    }

    if (registration.status !== 'PENDING' || registration.pppoeUserId) {
      return NextResponse.json(
        { error: 'Registration is not pending' },
        { status: 400 }
      );
    }

    const target = { areaId: areaId || registration.areaId || null, routerId: routerId || null };
    if (!canAccessPppoeRecord(scope, target)) return NextResponse.json({ error: 'غير مصرح.' }, { status: 403 });

    // Generate username and password (allow admin override)
    const username = (customUsername && customUsername.trim())
      ? customUsername.trim()
      : generateUsername(registration.name, registration.phone);
    const password = (customPassword && customPassword.trim())
      ? customPassword.trim()
      : crypto.randomBytes(12).toString('hex');

    const existingUser = await prisma.pppoeUser.findUnique({
      where: { username },
      select: { id: true },
    });

    if (existingUser) {
      return NextResponse.json(
        { error: 'Username already exists. Please contact admin.' },
        { status: 400 }
      );
    }

    // Generate unique customerId (with company prefix if configured)
    async function generateUniqueCustomerId() {
      const co = await prisma.company.findFirst({ select: { customerIdPrefix: true } });
      const prefix = (co as any)?.customerIdPrefix?.trim() || '';
      for (let i = 0; i < 10; i++) {
        const candidate = prefix + genCustomerId();
        const exists = await prisma.pppoeUser.findFirst({ where: { customerId: candidate } as any });
        if (!exists) return candidate;
      }
      while (true) {
        const candidate = prefix + genCustomerId();
        const exists = await prisma.pppoeUser.findFirst({ where: { customerId: candidate } as any });
        if (!exists) return candidate;
      }
    }

    const customerId = await generateUniqueCustomerId();

    // The first invoice and the expiry come from one quote, so what is billed and how long the
    // service runs always match. Without `prorate` the old behaviour holds: postpaid is prorated,
    // prepaid pays a whole package.
    const now = new Date();
    const prorate = typeof prorateInput === 'boolean' ? prorateInput : subscriptionType === 'POSTPAID';
    const quote = quoteFirstPeriod({
      subscriptionType: subscriptionType as 'POSTPAID' | 'PREPAID',
      prorate,
      activation: now,
      billingDay: validBillingDay,
      price: registration.profile.price,
      validity: registration.profile,
      ppnRate: registration.profile.ppnActive ? registration.profile.ppnRate : null,
      installationFee: Math.round(Number(fee)),
      deferService: true,
    });
    const expiredAt = quote.expiredAt;

    // Resolve referral code to referrer ID
    let referredById: string | null = null;
    if (registration.referralCode) {
      const referrer = await prisma.pppoeUser.findUnique({
        where: { referralCode: registration.referralCode },
        select: { id: true },
      });
      if (referrer) {
        referredById = referrer.id;
      }
    }

    const postpaidIsolirMode = await defaultPostpaidIsolirMode();
    const referralCode = await generateUniqueReferralCode();
    const result = await prisma.$transaction(async tx => {
      if (!await sameReviewer(tx, scope)) return null;
      // Claim the exact scoped request before any account or ledger write.
      const decision = await tx.registrationRequest.updateMany({
        where: { AND: [visibility], id, status: 'PENDING', pppoeUserId: null, updatedAt: registration.updatedAt },
        data: { status: 'APPROVED' },
      });
      if (decision.count !== 1) return null;
      const pppoeUser = await tx.pppoeUser.create({
        select: { id: true, username: true, status: true },
        data: {
          id: crypto.randomUUID(),
          username,
          customerId,
          password,
          name: registration.name,
          phone: registration.phone,
          email: registration.email,
          address: registration.address,
          profileId: registration.profileId,
          snapshotMonthlyPrice: registration.profile?.price ?? null,
          ...target,
          status: 'active', // Create as active first
          syncedToRadius: false,
          subscriptionType: subscriptionType as 'POSTPAID' | 'PREPAID',
          billingDay: validBillingDay,
          postpaidIsolirMode,
          expiredAt: expiredAt,
          referredById: referredById,
          referralCode,
          connectionType: connectionType as 'PPPOE' | 'STATIC_IP' | 'HOTSPOT',
          ...(ipAddress && { ipAddress }),
          ...(macAddress && { macAddress }),
          idCardNumber: registration.idCardNumber,
          idCardPhoto: registration.idCardPhoto,
          latitude: registration.latitude,
          longitude: registration.longitude,
        } as any,
      });

      // Process referral bonus (REGISTRATION type)
      if (referredById) {
        const companyRef = await tx.company.findFirst({
          select: {
            referralEnabled: true,
            referralRewardAmount: true,
            referralRewardType: true,
          },
        });

        if (companyRef?.referralEnabled && companyRef.referralRewardType === 'REGISTRATION') {
          const rewardAmount = companyRef.referralRewardAmount ?? 10000;

          await tx.referralReward.create({
            data: {
              referrerId: referredById,
              referredId: pppoeUser.id,
              amount: rewardAmount,
              status: 'CREDITED',
              type: 'REGISTRATION',
              creditedAt: new Date(),
            },
          });
        } else if (companyRef?.referralEnabled && companyRef.referralRewardType === 'FIRST_PAYMENT') {
          await tx.referralReward.create({
            data: {
              referrerId: referredById,
              referredId: pppoeUser.id,
              amount: companyRef.referralRewardAmount ?? 10000,
              status: 'PENDING',
              type: 'FIRST_PAYMENT',
            },
          });
        }
      }

      // Sync to RADIUS (radcheck + radusergroup) — only for PPPOE connection type
      if (connectionType === 'PPPOE') {
        const nas_identifier = target.routerId;
        // A pre-existing credential can belong to a different service. Never
        // replace it as a side effect of approving a public application.
        const conflict = await tx.radcheck.findFirst({ where: { username, nas_identifier } }) ||
          await tx.radusergroup.findFirst({ where: { username, nas_identifier } });
        if (conflict) throw Object.assign(new Error('Credential exists'), { code: 'REGISTRATION_CONFLICT' });
        await tx.radcheck.create({
          data: { username, attribute: 'Cleartext-Password', op: ':=', value: password, nas_identifier },
        });
        await tx.radusergroup.create({
          data: { username, groupname: registration.profile.groupName, priority: 1, nas_identifier },
        });
        await tx.pppoeUser.update({
          where: { id: pppoeUser.id },
          data: { syncedToRadius: true, lastSyncAt: new Date() },
        });
      }

      const invoiceNumber = generateInvoiceNumber();

      const invoiceType = 'INSTALLATION';
      const baseAmount = quote.baseAmount;
      const invoiceAmount = quote.totalAmount;
      const taxRate = quote.taxRate;

      const company = await tx.company.findFirst();
      const baseUrl = company?.baseUrl || process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';

      // Generate payment token and link
      const paymentToken = crypto.randomBytes(32).toString('hex');
      const paymentLink = `${baseUrl}/pay/${paymentToken}`;

      // Postpaid with no installation fee has nothing to bill yet: the cron raises the first service bill.
      // The first bill is for the admin only; the customer is not sent it (no WhatsApp, email or reminder).
      const invoice = quote.totalAmount > 0
        ? await tx.invoice.create({
            data: {
              issuedProfileId: registration.profile.id,
              issuedProfileName: registration.profile.name,
              issuedProfilePrice: registration.profile.price,
              id: crypto.randomUUID(),
              invoiceNumber,
              userId: pppoeUser.id,
              amount: invoiceAmount,
              baseAmount: baseAmount,
              ...(taxRate !== null && { taxRate }),
              status: 'PENDING',
              dueDate: new Date(nowWIB().getTime() + 7 * 24 * 60 * 60 * 1000), // 7 days
              customerName: registration.name,
              customerPhone: registration.phone,
              customerUsername: pppoeUser.username,
              paymentToken,
              paymentLink,
              invoiceType,
              ...(quote.serviceDeferred && { notes: 'رسوم التركيب. ستُصدر فاتورة الخدمة الأولى تلقائياً في الشهر القادم.' }),
              ...(quote.prorated && !quote.serviceDeferred && {
                notes: `احتساب نسبي من ${formatYMD(quote.activationDate)} إلى ${formatYMD(quote.periodEndDate)}: ${quote.days} من ${quote.cycleDays} يوم`,
              }),
            },
          })
        : null;

      await tx.registrationRequest.update({
        where: { id },
        data: {
          installationFee: fee,
          pppoeUserId: pppoeUser.id,
          ...(invoice && { invoiceId: invoice.id }),
        },
      });

      return { pppoeUser, invoice, paymentLink };
    }, { isolationLevel: 'Serializable' });
    if (!result) return NextResponse.json({ error: 'سبق اتخاذ قرار أو تغيّر الطلب.' }, { status: 409 });
    const { pppoeUser, invoice, paymentLink } = result;

    // The customer hears from us once the service is on: with a bill that is when it is paid,
    // without one (postpaid, no installation fee) the account is on now.
    if (!invoice) {
      await import('@/server/services/notifications/first-activation.service')
        .then(({ sendAccountInfoToCustomer }) => sendAccountInfoToCustomer(pppoeUser.id))
        .catch(() => {});
    }

    return NextResponse.json({
      success: true,
      message: 'Registration approved and PPPoE user created',
      pppoeUser: {
        id: pppoeUser.id,
        username: pppoeUser.username,
        status: pppoeUser.status,
        subscriptionType: subscriptionType,
      },
      invoice: invoice
        ? { id: invoice.id, invoiceNumber: invoice.invoiceNumber, amount: invoice.amount, paymentLink }
        : null,
      prorata: {
        applied: quote.prorated,
        notice: quote.unavailableReason,
        days: quote.days,
        cycleDays: quote.cycleDays,
        bundledNextCycle: quote.bundledNextCycle,
        expiredAt: quote.expiredAt,
      },
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    if (['P2002', 'P2034', 'REGISTRATION_CONFLICT'].includes((error as { code?: string }).code ?? '')) {
      return NextResponse.json({ error: 'تعارض في بيانات الطلب أو حساب الاتصال.' }, { status: 409 });
    }
    // Provider and ORM errors can include raw account data.
    console.error('Approve registration failed');
    return NextResponse.json(
      { error: 'Failed to approve registration' },
      { status: 500 }
    );
  }
}
