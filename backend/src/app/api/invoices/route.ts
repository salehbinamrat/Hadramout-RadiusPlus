import { hasFinancialHistory, conflictMessage, InvoiceConflict, packageChangeId, pendingTransferIds, requireNoOpenProof } from '@/server/finance/invoice-policy';
import { bookInvoiceReceipt } from '@/server/finance/invoice-receipt';
import { NextRequest, NextResponse } from 'next/server';
import { installerInvoiceWhere, parseInstallerFilter, summarizeInvoicesByInstaller } from '@/server/services/installer.service';
import { buildInvoiceListWhere } from '@/server/services/billing/invoice-filter.service';
import { prisma } from '@/server/db/client';
import { disconnectPPPoEUser } from '@/server/services/radius/coa-handler.service';
import { managePppSecret, kickPppoeSession, shouldManagePppSecretForSuspend } from '@/server/services/mikrotik/ppp-secret.service';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { buildPppoeScopeWhere, canAccessPppoeRecord, type OperatorScope } from '@/server/auth/tenant-scope';
import { sendPaymentSuccess } from '@/server/services/notifications/whatsapp-templates.service';
import { sendPushToUser, pushInvoiceCreated } from '@/server/services/notifications/push-templates.service';
import { EmailService } from '@/server/services/notifications/email.service';
import { randomBytes } from 'crypto';
import { generateInvoiceNumber } from '@/server/services/billing/invoice.service';
import { nowWIB } from '@/lib/timezone';
import { ok, created, badRequest, notFound, serverError } from '@/lib/api-response';
import { notifyCollector, fmtRupiah } from '@/server/services/collector-notification.service';
import { expiryForInvoicePayment } from '@/server/services/billing/first-period';
function canAccessInvoiceUser(
  scope: OperatorScope,
  user: { routerId?: string | null; areaId?: string | null } | null | undefined,
): boolean {
  return canAccessPppoeRecord(scope, user);
}

// Generate secure random token for payment link
function generatePaymentToken(): string {
  return randomBytes(32).toString('hex');
}

// DELETE - Delete invoice(s)
export async function DELETE(request: NextRequest) {
  const authCheck = await requirePermission('invoices.delete');
  if (!authCheck.authorized) return authCheck.response;
  const operatorScope = await resolveSessionOperatorScope(authCheck.session);
  if (operatorScope.isDenied) return NextResponse.json({ error: 'ليس لديك صلاحية حذف الفواتير.' }, { status: 403 });
  const pppoeScope = buildPppoeScopeWhere(operatorScope);
  if (!pppoeScope.allowed) return NextResponse.json({ error: 'ليس لديك صلاحية حذف فواتير هذه الشبكة.' }, { status: 403 });
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    const ids = searchParams.get('ids'); // comma-separated IDs for bulk delete

    if (!id && !ids) return badRequest('Invoice ID or IDs are required');

    const requestedIdList = [...new Set((ids || id || '').split(',').map(s=>s.trim()).filter(Boolean))];
    if (!requestedIdList.length || requestedIdList.length>500) return badRequest('الحد الأقصى 500 فاتورة.');
    return await prisma.$transaction(async tx=>{
      const where = { id: {in:requestedIdList}, ...(operatorScope.isGlobal ? {} : {user:pppoeScope.where}) };
      const rows = await tx.invoice.findMany({ where, select: { id: true, invoiceNumber: true, status: true, paidAt: true } });
      if (rows.length!==requestedIdList.length) return NextResponse.json({error:'تعذر مطابقة جميع الفواتير ضمن صلاحياتك.'},{status:403});
      const idList=rows.map(r=>r.id);
      if (await hasFinancialHistory(tx, rows)) {
        return NextResponse.json({ error: 'لم تُحذف أي فاتورة. تتضمن المجموعة فاتورة مسددة أو مرتبطة بإيصال أو حركة مالية.' }, { status: 409 });
      }
      await tx.invoiceAddon.deleteMany({ where: { invoiceId: { in: idList } } });
      await tx.registrationRequest.updateMany({ where: { invoiceId: { in: idList } }, data: { invoiceId: null } });
      const result = await tx.invoice.deleteMany({ where: { ...where, status: { not: 'PAID' }, paidAt: null } });

      if (result.count!==idList.length) throw Error('Invoice selection changed');
      return ok({success:true,deletedCount:result.count,message:'تم حذف الفواتير المحددة.'});
    },{isolationLevel:'Serializable'});
  } catch {
    console.error('تعذر حذف الفواتير');
    return serverError('Failed to delete invoice');
  }
}

// GET - List invoices with filters
export async function GET(request: NextRequest) {
  const authCheck = await requirePermission('invoices.view');
  if (!authCheck.authorized) return authCheck.response;
  const operatorScope = await resolveSessionOperatorScope(authCheck.session);
  if (operatorScope.isDenied) return NextResponse.json({ error: 'ليس لديك صلاحية عرض الفواتير.' }, { status: 403 });
  try {
    const { searchParams } = new URL(request.url);
    const pppoeScope = buildPppoeScopeWhere(operatorScope, searchParams.get('routerId'));
    if (!pppoeScope.allowed) return NextResponse.json({ error: 'ليس لديك صلاحية عرض فواتير هذه الشبكة.' }, { status: 403 });
    const scopeConstraint = Object.keys(pppoeScope.where).length > 0 ? { user: pppoeScope.where as any } : {};

    const page = parseInt(searchParams.get('page') || '1');
    const limit = parseInt(searchParams.get('limit') || '50');
    // groupBy=installer: sort by the customer's installer and return a
    // per-installer summary computed with the same filters as the list.
    const groupByInstaller = searchParams.get('groupBy') === 'installer';

    // Same filters as the export (status, month, search, customer, installer) + strict OperatorScope
    const baseWhere = buildInvoiceListWhere(searchParams);
    const where = Object.keys(scopeConstraint).length > 0 ? { AND: [baseWhere, scopeConstraint] } : baseWhere;
    const installerWhere = installerInvoiceWhere(parseInstallerFilter(searchParams.get('installerId')));

    const skip = (page - 1) * limit;

    const [invoices, total] = await Promise.all([
      prisma.invoice.findMany({
        where,
        omit: { collectorProof: true },
        include: {
          user: {
            select: {
              customerId: true,  // ID Pelanggan
              name: true,
              phone: true,
              email: true,
              username: true,
              profile: {
                select: {
                  name: true,
                },
              },
              area: {  // Area pelanggan
                select: {
                  id: true,
                  name: true,
                },
              },
              installer: { select: { id: true, name: true } },
            },
          },
        },
        orderBy: groupByInstaller
          ? [{ user: { installer: { name: 'asc' } } }, { createdAt: 'desc' }, { id: 'asc' }]
          : [{ createdAt: 'desc' }, { id: 'asc' }],
        skip,
        take: limit,
      }),
      prisma.invoice.count({ where }),
    ]);
    const installerSummary = groupByInstaller ? await summarizeInvoicesByInstaller(where) : undefined;

    const totalPages = Math.ceil(total / limit) || 1;

    // Calculate stats — run all 7 queries in parallel
    // Tab counters follow the installer filter (not status/month: they are
    // the tabs themselves), so the numbers match what the list can show.
    const sw = (extra: Record<string, unknown> = {}) => ({ AND: [installerWhere, scopeConstraint, extra] });
    const [totalAll, unpaid, paid, pending, overdue, totalUnpaidAgg, totalPaidAgg] = await Promise.all([
      prisma.invoice.count({ where: sw() }),
      prisma.invoice.count({ where: sw({ status: { in: ['PENDING', 'OVERDUE'] } }) }),
      prisma.invoice.count({ where: sw({ status: 'PAID' }) }),
      prisma.invoice.count({ where: sw({ status: 'PENDING' }) }),
      prisma.invoice.count({ where: sw({ status: 'OVERDUE' }) }),
      prisma.invoice.aggregate({ where: sw({ status: { in: ['PENDING', 'OVERDUE'] } }), _sum: { amount: true } }),
      prisma.invoice.aggregate({ where: sw({ status: 'PAID' }), _sum: { amount: true } }),
    ]);
    const stats = { total: totalAll, unpaid, paid, pending, overdue, totalUnpaidAmount: totalUnpaidAgg, totalPaidAmount: totalPaidAgg };

    const pendingTransfers = await pendingTransferIds(prisma, invoices);
    return ok({
      invoices: invoices.map(inv => ({ ...inv, transferPending: pendingTransfers.has(inv.id) })),
      total,
      totalPages,
      page,
      limit,
      ...(installerSummary ? { installerSummary } : {}),
      stats: {
        ...stats,
        totalUnpaidAmount: stats.totalUnpaidAmount._sum.amount || 0,
        totalPaidAmount: stats.totalPaidAmount._sum.amount || 0,
      },
    });
  } catch {
    console.error('Get invoices error:');
    return serverError('Failed to fetch invoices');
  }
}

// POST - Create invoice manually
export async function POST(request: NextRequest) {
  const authCheck = await requirePermission('invoices.create');
  if (!authCheck.authorized) return authCheck.response;
  const operatorScope = await resolveSessionOperatorScope(authCheck.session);
  if (operatorScope.isDenied) return NextResponse.json({ error: 'ليس لديك صلاحية إنشاء الفواتير.' }, { status: 403 });
  try {
    const body = await request.json();
    const { userId, amount, dueDate, notes: _notes } = body;

    if (!userId || !amount) return badRequest('User ID and amount are required');

    // Verify user exists
    const user = await prisma.pppoeUser.findUnique({
      where: { id: userId },
      include: { profile: true },
    });

    if (!user) return notFound('User');
    if (!canAccessInvoiceUser(operatorScope, user)) {
      return NextResponse.json({ error: 'ليس لديك صلاحية إنشاء فاتورة لمشترك خارج نطاق صلاحياتك.' }, { status: 403 });
    }

    const now = nowWIB();
    const invoiceNumber = generateInvoiceNumber();

    // Calculate due date (default 7 days from now)
    const calculatedDueDate = dueDate
      ? new Date(dueDate)
      : new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

    // Get company base URL for payment link
    // Priority: company.baseUrl → request Host header → env → localhost
    const company = await prisma.company.findFirst();
    const forwardedProto = request.headers.get('x-forwarded-proto') || 'http';
    const forwardedHost = request.headers.get('x-forwarded-host') || request.headers.get('host') || '';
    const inferredBase = forwardedHost ? `${forwardedProto}://${forwardedHost}` : '';
    const baseUrl = (company?.baseUrl && !company.baseUrl.includes('localhost'))
      ? company.baseUrl
      : (inferredBase && !inferredBase.includes('localhost'))
        ? inferredBase
        : company?.baseUrl || process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';

    // Generate payment token and link
    const paymentToken = generatePaymentToken();
    const paymentLink = `${baseUrl}/pay/${paymentToken}`;

    const invoice = await prisma.invoice.create({
      data: {
        id: crypto.randomUUID(),
        invoiceNumber,
        userId,
        customerName: user.name,
        customerPhone: user.phone,
        customerUsername: user.username,
        amount,
        baseAmount: amount,
        dueDate: calculatedDueDate,
        status: 'PENDING',
        paymentToken,
        paymentLink,
      },
      include: {
        user: {
          select: {
            name: true,
            phone: true,
            email: true,
          },
        },
      },
    });

    pushInvoiceCreated(userId, { invoiceNumber, amount, dueDate: calculatedDueDate });

    return created({ invoice });
  } catch {
    console.error('Create invoice error:');
    return serverError('Failed to create invoice');
  }
}

// PUT - Update invoice (mark as paid, etc)
export async function PUT(request: NextRequest) {
  const authCheck = await requirePermission('invoices.edit');
  if (!authCheck.authorized) return authCheck.response;
  const operatorScope = await resolveSessionOperatorScope(authCheck.session);
  if (operatorScope.isDenied) return NextResponse.json({ error: 'ليس لديك صلاحية تعديل الفواتير.' }, { status: 403 });
  try {
    const body = await request.json();
    const { id, status, paidAt, collectorId, paymentMethod } = body;

    if (!id) return badRequest('Invoice ID is required');

    // The admin can record that a collector took the money. It is what puts
    // the payment into that collector's Setoran; without it the invoice is
    // paid but belongs to nobody's settlement.
    if (collectorId) {
      if (status !== 'PAID') return badRequest('معرّف المحصّل يُستخدم فقط عند تعليم الفاتورة كمدفوعة');
      const collector = await prisma.adminUser.findFirst({
        where: { id: String(collectorId), role: 'COLLECTOR', isActive: true },
        select: { id: true },
      });
      if (!collector) return badRequest('المحصل غير موجود أو غير نشط');
    }
    if (paymentMethod !== undefined && !['cash', 'transfer'].includes(paymentMethod)) {
      return badRequest('طريقة الدفع يجب أن تكون نقدًا أو تحويلًا');
    }

    const existingInvoice = await prisma.invoice.findUnique({
      where: { id },
      include: {
        user: {
          include: {
            profile: true,
            router: { select: { id: true, authMode: true } },
          },
        },
      },
    });

    if (!existingInvoice) return notFound('Invoice');

    if (!canAccessInvoiceUser(operatorScope,existingInvoice.user)) return NextResponse.json({error:'الفاتورة خارج النطاق'},{status:403});
    if (status === 'PAID' && !['PENDING','OVERDUE','PAID'].includes(existingInvoice.status)) {
      return NextResponse.json({error:'لا يمكن تحصيل فاتورة ملغاة'},{status:409});
    }
    if (status !== 'PAID' && (existingInvoice.status === 'PAID' || paidAt)) {
      return NextResponse.json({ error: 'لا يمكن تغيير حالة أو تاريخ فاتورة مسددة بهذه الطريقة.' }, { status: 409 });
    }
    const updateData: any = {};

    if (status) updateData.status = status;

    // If marking as paid, set paidAt timestamp
    if (status === 'PAID' && !paidAt) {
      updateData.paidAt = new Date();
    } else if (paidAt) {
      updateData.paidAt = new Date(paidAt);
    }
    if (status === 'PAID') {
      if (collectorId) updateData.paidById = String(collectorId);
      if (paymentMethod) updateData.paymentMethod = paymentMethod;
      else if (collectorId) updateData.paymentMethod = 'cash';
    }

    // Update invoice — for PAID use atomic updateMany so only ONE concurrent request
    // proceeds with side-effects (WA, RADIUS, Keuangan sync).
    let invoice;
    let paidUpdateCount = 0;
    let applied: { targetProfile: NonNullable<NonNullable<typeof existingInvoice.user>['profile']>; finalExpiry: Date | null; shouldActivate: boolean } | null = null;

    if (status === 'PAID') {
      const payment = await prisma.$transaction(async tx=>{
        const claimed=await tx.invoice.updateMany({
          where:{id,updatedAt:existingInvoice.updatedAt,status:{in:['PENDING','OVERDUE']}},
          data:updateData,
        });
        if (!claimed.count) return { count: 0, applied: null };
        await requireNoOpenProof(tx, [id]);
        await bookInvoiceReceipt(tx, existingInvoice, updateData.paymentMethod || 'manual', updateData.paidAt);
        const user = existingInvoice.user;
        if (!user) return { count: 1, applied: null };
        const packageId = packageChangeId(existingInvoice.additionalFees);
        const targetProfile = packageId ? await tx.pppoeProfile.findUnique({ where: { id: packageId } }) : user.profile;
        if (packageId && !targetProfile) throw new InvoiceConflict('باقة الترقية غير موجودة.');
        if (!targetProfile) return { count: 1, applied: null };
        const finalExpiry = packageId ? user.expiredAt
          : await expiryForInvoicePayment(tx, user, id, existingInvoice.dueDate, targetProfile, nowWIB());
        const shouldActivate = ['isolated', 'suspended', 'expired', 'blocked', 'stop'].includes(user.status.toLowerCase());
        const updated = await tx.pppoeUser.updateMany({
          where: { id: user.id, updatedAt: user.updatedAt, profileId: user.profileId, expiredAt: user.expiredAt },
          data: { expiredAt: finalExpiry, ...(shouldActivate && { status: 'active' }),
            ...(packageId && { profileId: packageId, snapshotMonthlyPrice: existingInvoice.baseAmount }) },
        });
        if (!updated.count) throw new InvoiceConflict('تغيّرت بيانات الاشتراك. أعد تحميل الفاتورة.');
        return { count: 1, applied: { targetProfile, finalExpiry, shouldActivate } };
      });
      paidUpdateCount = payment.count;
      applied = payment.applied;
      if (!paidUpdateCount && existingInvoice.status!=='PAID') return NextResponse.json({error:'تغيّرت الفاتورة. أعد تحميلها.'},{status:409});
      // Re-fetch so the response contains the current state
      invoice = await prisma.invoice.findUnique({
        where: { id },
        include: { user: { select: { name: true, phone: true, email: true } } },
      });
      if (!invoice) return notFound('Invoice');
    } else {
      invoice = await prisma.$transaction(async tx => {
        const changed = await tx.invoice.updateMany({
          where: { id, updatedAt: existingInvoice.updatedAt, status: { not: 'PAID' } }, data: updateData,
        });
        if (!changed.count) throw new InvoiceConflict('تغيّرت الفاتورة. أعد تحميلها.');
        await requireNoOpenProof(tx, [id]);
        return tx.invoice.findUniqueOrThrow({
          where: { id }, include: { user: { select: { name: true, phone: true, email: true } } },
        });
      });
    }

    // If marking as PAID and this request was the one that actually changed the status
    if (status === 'PAID' && paidUpdateCount > 0) {
      const user = existingInvoice.user;

      if (collectorId) {
        await notifyCollector(String(collectorId), {
          type: 'payment_assigned',
          title: 'تم تسجيل الدفعة على حسابك',
          message: `${existingInvoice.customerName || user?.name || 'المشترك'} (${existingInvoice.invoiceNumber}، ${fmtRupiah(existingInvoice.amount)}) سجّلها المشرف كتوريد في حسابك.`,
          link: '/collector/settlements',
        });
      }

      if (user && existingInvoice.userId) {
        const { notifyCollectorsCustomerPaid } = await import('@/server/services/collector-notification.service');
        await notifyCollectorsCustomerPaid({
          userId: existingInvoice.userId,
          invoiceNumber: existingInvoice.invoiceNumber,
          amount: existingInvoice.amount,
          excludeCollectorId: collectorId ? String(collectorId) : null,
        });
      }

      if (!user) {
        return ok({ invoice });
      }

      if (applied) {
        const { targetProfile, finalExpiry, shouldActivate } = applied;
        const targetProfileId = targetProfile.id;
        const profile = user.profile ?? targetProfile;

        // ============================================
        // UPDATE MANUAL PAYMENTS TO APPROVED
        // ============================================
        try {
          const updatedManualPayments = await prisma.manualPayment.updateMany({
            where: {
              invoiceId: id,
              status: 'PENDING',
            },
            data: {
              status: 'APPROVED',
              approvedAt: new Date(),
            },
          });
          if (updatedManualPayments.count > 0) {
          }
        } catch {
          console.error('  - Manual Payment update error:');
        }

        // ============================================
        // SEND WHATSAPP NOTIFICATION (ALWAYS)
        // ============================================
        if (user.phone && profile) {
          try {
            await sendPaymentSuccess({
              customerName: user.name,
              customerPhone: user.phone,
              customerId: (user as any).customerId || undefined,
              username: user.username,
              password: user.password,
              profileName: targetProfile ? targetProfile.name : profile.name,
              invoiceNumber: existingInvoice.invoiceNumber,
              amount: existingInvoice.amount,
              newExpiredAt: finalExpiry ?? undefined,
            });
          } catch (waError) {
            console.error(`  - WhatsApp: Failed to send notification:`, waError);
            // Don't fail the payment if WhatsApp fails
          }
        }

        // ============================================
        // SEND EMAIL NOTIFICATION (PAYMENT CONFIRMATION)
        // ============================================
        const customerEmail = existingInvoice.customerEmail || user.email;
        if (customerEmail) {
          try {
            const emailCompany = await prisma.company.findFirst();
            await EmailService.sendPaymentConfirmation({
              email: customerEmail,
              customerName: user.name,
              customerUsername: user.username,
              invoiceNumber: existingInvoice.invoiceNumber,
              amount: existingInvoice.amount,
              paymentMethod: 'Manual',
              companyName: emailCompany?.name || '',
              companyPhone: emailCompany?.phone || '',
              newExpiredAt: finalExpiry?.toISOString() ?? '',
            });
          } catch (emailErr) {
            console.error(`  - Email: Failed to send payment confirmation:`, emailErr);
          }
        }
        // First bill of a new customer: the service is on now, so they get their account info.
        await (await import('@/server/services/notifications/first-activation.service')).notifyFirstActivation(existingInvoice.id);

        // ============================================
        // SEND FCM PUSH NOTIFICATION TO CUSTOMER APP
        // ============================================
        try {
          const pushCompany = await prisma.company.findFirst();
          await sendPushToUser(user.id, 'payment-success', {
            customerName: user.name,
            username: user.username,
            invoiceNumber: existingInvoice.invoiceNumber,
            amount: existingInvoice.amount,
            profileName: targetProfile ? targetProfile.name : profile.name,
            expiredDate: finalExpiry ?? undefined,
            companyName: pushCompany?.name || '',
            companyPhone: pushCompany?.phone || '',
          });
        } catch (pushError) {
          console.error(`  - FCM Push: Failed to send notification:`, pushError);
          // Don't fail the payment if push notification fails
        }

        // Run RADIUS sync if user was isolated/suspended OR if package changed
        const packageChanged = targetProfileId !== user.profileId;
        if (shouldActivate || packageChanged) {
          if (packageChanged) console.log(`  - RADIUS: Updating group to ${targetProfile?.groupName || targetProfileId}`);

          const nasIdentifier = user.router?.id || null;
          const authMode = user.router?.authMode || 'local';
          const groupName = targetProfile?.groupName || profile.groupName;

          // Restore RADIUS to active profile
          try {
            if (shouldActivate) {
              // Remove forced reject (if any) from previous SUSPENDED state
              await prisma.radcheck.deleteMany({
                where: {
                  username: user.username,
                  attribute: 'Auth-Type',
                  ...(nasIdentifier ? { nas_identifier: nasIdentifier } : {}),
                }
              });
              // Remove NAS-IP-Address restriction
              await prisma.radcheck.deleteMany({
                where: {
                  username: user.username,
                  attribute: 'NAS-IP-Address',
                  ...(nasIdentifier ? { nas_identifier: nasIdentifier } : {}),
                }
              });
            }

            // 1. Ensure password in radcheck (with nas_identifier)
            await prisma.$executeRaw`
              INSERT INTO radcheck (username, attribute, op, value, nas_identifier)
              VALUES (${user.username}, 'Cleartext-Password', ':=', ${user.password}, ${nasIdentifier})
              ON DUPLICATE KEY UPDATE value = ${user.password}
            `;

            // 2. Set group to target profile (with nas_identifier)
            await prisma.$executeRaw`
              DELETE FROM radusergroup WHERE username = ${user.username} AND (${nasIdentifier} IS NULL OR nas_identifier = ${nasIdentifier})
            `;
            await prisma.$executeRaw`
              INSERT INTO radusergroup (username, groupname, priority, nas_identifier)
              VALUES (${user.username}, ${groupName}, 1, ${nasIdentifier})
            `;

            if (shouldActivate) {
              // 3. Remove isolated message from radreply
              await prisma.radreply.deleteMany({
                where: {
                  username: user.username,
                  attribute: 'Reply-Message',
                  ...(nasIdentifier ? { nas_identifier: nasIdentifier } : {}),
                }
              });
            }

            // 4. Restore / update static IP if exists (with nas_identifier)
            if (user.ipAddress) {
              await prisma.$executeRaw`
                INSERT INTO radreply (username, attribute, op, value, nas_identifier)
                VALUES (${user.username}, 'Framed-IP-Address', ':=', ${user.ipAddress}, ${nasIdentifier})
                ON DUPLICATE KEY UPDATE value = ${user.ipAddress}
              `;
            } else {
              await prisma.$executeRaw`
                DELETE FROM radreply WHERE username = ${user.username} AND attribute = 'Framed-IP-Address' AND (${nasIdentifier} IS NULL OR nas_identifier = ${nasIdentifier})
              `;
            }


            // 4.5. Restore MikroTik PPP secret / hotspot user from 'isolir' → user's profile
            // Critical: during isolation, PPP secret profile was changed to 'isolir'
            // or hotspot user was disabled. Must restore based on connectionType.
            if (user.router?.id && shouldManagePppSecretForSuspend(authMode)) {
              const connType = (user as any).connectionType || 'PPPOE';
              if (connType === 'HOTSPOT') {
                const { manageHotspotUser, kickHotspotSession } = await import('@/server/services/mikrotik/arp-hotspot.service');
                manageHotspotUser(user.router.id, 'update', {
                  username: user.username,
                  password: user.password,
                  disabled: false,
                })
                  .then(r => console.log(`  - Hotspot: Re-enabled for ${user.username}: ${r.message}`))
                  .catch(e => console.error(`  - Hotspot: Failed to re-enable for ${user.username}:`, e?.message || e));

                kickHotspotSession(user.router.id, user.username)
                  .then(k => console.log(`  - Hotspot: Kicked ${k} session(s) for ${user.username}`))
                  .catch(e => console.error(`  - Hotspot: Kick failed for ${user.username}:`, e?.message || e));
              } else {
                managePppSecret(user.router.id, 'enable', {
                  username: user.username,
                  password: user.password,
                  profile: groupName,
                })
                  .then(r => console.log(`  - PPP secret: Restored to ${groupName} for ${user.username}: ${r.message}`))
                  .catch(e => console.error(`  - PPP secret: Failed to restore for ${user.username}:`, e?.message || e));

                // Kick active session via MikroTik API (critical for local auth)
                kickPppoeSession(user.router.id, user.username)
                .then(kicked => console.log(`  - MikroTik: Kicked ${kicked} session(s) for ${user.username}`))
                .catch(e => console.error(`  - MikroTik: Kick failed for ${user.username}:`, e?.message || e));
              }
            }

            if (shouldActivate) {
              // Update registration status to ACTIVE if this is installation invoice
              const registration = await prisma.registrationRequest.findFirst({
                where: { pppoeUserId: user.id, status: 'INSTALLED' }
              });
              if (registration) {
                await prisma.registrationRequest.update({
                  where: { id: registration.id },
                  data: { status: 'ACTIVE' }
                });
              }
            }

            // 5. Send CoA disconnect to force re-auth with new profile
            const coaResult = await disconnectPPPoEUser(user.username);
            if (coaResult.success) {
            } else {
            }
          } catch (radiusError) {
            console.error(`  - RADIUS sync error:`, radiusError);
          }
        }
      }
    }

    return ok({ invoice });
  } catch (error) {
    const conflict = conflictMessage(error);
    if (conflict) return NextResponse.json({ error: conflict }, { status: 409 });
    console.error('Update invoice error:');
    return serverError('Failed to update invoice');
  }
}
