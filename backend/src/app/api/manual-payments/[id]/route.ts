import { bookInvoiceReceipt } from '@/server/finance/invoice-receipt';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { buildPppoeScopeWhere } from '@/server/auth/tenant-scope';
import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { prisma } from '@/server/db/client';
import { WhatsAppService } from '@/server/services/notifications/whatsapp.service';
import { EmailService } from '@/server/services/notifications/email.service';
import { disconnectPPPoEUser } from '@/server/services/radius/coa-handler.service';
import { managePppSecret, shouldManagePppSecretForSuspend, kickPppoeSession } from '@/server/services/mikrotik/ppp-secret.service';
import { sendPushToUser } from '@/server/services/notifications/push-templates.service';
import { toUTC, nowWIB, getCurrentTimezone } from '@/lib/timezone';
import { createAdminNotification } from '@/server/services/notifications/admin-notification.service';
import { expiryAfterPayment } from '@/server/services/billing/invoice-schedule';
import { expiryForInvoicePayment } from '@/server/services/billing/first-period';

function formatBankAccountsWA(bankAccounts: any): string {
  if (!bankAccounts) return '';
  let accounts: Array<{ bankName?: string; bank?: string; accountNumber?: string; accountName?: string }> = [];
  try {
    accounts = Array.isArray(bankAccounts) ? bankAccounts : JSON.parse(String(bankAccounts));
  } catch { return ''; }
  if (!accounts.length) return '';
  const lines = accounts.map(a =>
    `🏦 ${a.bankName || a.bank || '-'}\n   📋 رقم الحساب ${a.accountNumber || '-'}\n   👤 الاسم ${a.accountName || '-'}`
  );
  return `━━━━━━━━━━━━━━━━━━━━━━\n🏦 *التحويل اليدوي إلى الحساب*\n${lines.join('\n\n')}`;
}

function formatBankAccountsHtml(bankAccounts: any): string {
  if (!bankAccounts) return '';
  let accounts: Array<{ bankName?: string; bank?: string; accountNumber?: string; accountName?: string }> = [];
  try {
    accounts = Array.isArray(bankAccounts) ? bankAccounts : JSON.parse(String(bankAccounts));
  } catch { return ''; }
  if (!accounts.length) return '';
  const rows = accounts.map(a =>
    `<tr><td style="padding:8px;border:1px solid #bae6fd;">${a.bankName || a.bank || '-'}</td><td style="padding:8px;border:1px solid #bae6fd;">${a.accountNumber || '-'}</td><td style="padding:8px;border:1px solid #bae6fd;">${a.accountName || '-'}</td></tr>`
  ).join('');
  return `<div style="margin:20px 0;"><p style="font-weight:bold;">💳 بيانات الحسابات البنكية للسداد:</p><table style="width:100%;border-collapse:collapse;background:#f0f9ff;"><thead><tr><th style="padding:8px;border:1px solid #bae6fd;background:#e0f2fe;">البنك</th><th style="padding:8px;border:1px solid #bae6fd;background:#e0f2fe;">رقم الحساب</th><th style="padding:8px;border:1px solid #bae6fd;background:#e0f2fe;">اسم صاحب الحساب</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

// GET - Get single manual payment
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const authCheck = await requirePermission('invoices.view');
  if (!authCheck.authorized) return authCheck.response;
  try {
    const { id } = await params;
    const allowed = buildPppoeScopeWhere(await resolveSessionOperatorScope(authCheck.session));
    if (!allowed.allowed) return NextResponse.json({ error: 'لا توجد صلاحية لهذه الدفعة' }, { status: 403 });
    const manualPayment = await prisma.manualPayment.findFirst({
      where: { id, user: allowed.where },
      include: {
        invoice: { select: { id: true, invoiceNumber: true, userId: true, status: true, amount: true, dueDate: true, paidAt: true } },
        user: { select: { id: true, customerId: true, username: true, name: true, phone: true,
          email: true, profile: { select: { name: true } }, area: { select: { name: true } } } },
      },
    });

    if (!manualPayment || manualPayment.invoice.userId !== manualPayment.userId) {
      return NextResponse.json(
        { success: false, error: 'Manual payment not found' },
        { status: 404 }
      );
    }
    
    return NextResponse.json({
      success: true,
      data: manualPayment,
    });
  } catch (error) {
    console.error('Get manual payment error:');
    return NextResponse.json(
      { success: false, error: 'Failed to fetch manual payment' },
      { status: 500 }
    );
  }
}

// PATCH - Approve or reject manual payment
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const authCheck = await requirePermission('invoices.edit');
  if (!authCheck.authorized) return authCheck.response;
  try {
    const { id } = await params;
    const body = await request.json();
    const { action: rawAction, rejectionReason } = body;
    const action = typeof rawAction === 'string' ? rawAction.toUpperCase() : rawAction;

    const session = authCheck.session;
    const approvedBy = (session.user as any)?.name || session.user?.email || 'Admin';

    if (!action || (action !== 'APPROVE' && action !== 'REJECT')) {
      return NextResponse.json(
        { success: false, error: 'Invalid action' },
        { status: 400 }
      );
    }
    
    if (action === 'REJECT' && !rejectionReason) {
      return NextResponse.json(
        { success: false, error: 'Rejection reason is required' },
        { status: 400 }
      );
    }
    
    const allowed = buildPppoeScopeWhere(await resolveSessionOperatorScope(authCheck.session));
    if (!allowed.allowed) return NextResponse.json({ error: 'لا توجد صلاحية لهذه الدفعة' }, { status: 403 });
    const manualPayment = await prisma.manualPayment.findFirst({
      where: { id, user: allowed.where },
      include: {
        invoice: true,
        user: {
          include: {
            profile: true,
            area: true,
            router: { select: { id: true } },
          },
        },
      },
    });
    
    if (!manualPayment || manualPayment.invoice.userId !== manualPayment.userId) {
      return NextResponse.json(
        { success: false, error: 'Manual payment not found' },
        { status: 404 }
      );
    }
    
    if (manualPayment.status !== 'PENDING') {
      return NextResponse.json(
        { success: false, error: 'عولجت الدفعة سابقًا أو تغيّر مبلغ الفاتورة أو حالة المشترك. حدّث البيانات.' },
        { status: 400 }
      );
    }
    
    if (action === 'APPROVE') {
      // Approve payment
      const company = await prisma.company.findFirst();

      // Compute expiry before transaction (reads)
      const now = nowWIB();
      const currentExpiry = manualPayment.user.expiredAt || now;
      const validityValue = manualPayment.user.profile?.validityValue ?? 1;
      const validityUnit = manualPayment.user.profile?.validityUnit ?? 'MONTHS';

      const newExpiry = manualPayment.invoiceId
        ? await expiryForInvoicePayment(prisma, manualPayment.user, manualPayment.invoiceId, manualPayment.invoice?.dueDate, { validityUnit, validityValue }, now)
        : expiryAfterPayment(manualPayment.user, { validityUnit, validityValue }, null, now);

      // ============================================
      // CHECK FOR PACKAGE CHANGE IN INVOICE METADATA
      // ============================================
      let newProfileId = manualPayment.user.profileId;
      let newProfileData = manualPayment.user.profile;
      let isPackageChange = false;
      if (manualPayment.invoice && manualPayment.invoice.additionalFees) {
        try {
          const fees = manualPayment.invoice.additionalFees as any;
          if (fees.items && Array.isArray(fees.items)) {
            const pkgItem = fees.items.find((item: any) =>
              (item.metadata?.type === 'package_change' || item.metadata?.type === 'package_upgrade') &&
              item.metadata?.newPackageId
            );
            if (pkgItem) {
              isPackageChange = true;
              newProfileId = pkgItem.metadata.newPackageId;
              // newProfileId is a string here — just reassigned from metadata.newPackageId,
              // which the .find() predicate above already checked is truthy
              const foundProfile = await prisma.pppoeProfile.findUnique({ where: { id: newProfileId as string } });
              if (foundProfile) {
                newProfileData = foundProfile as any;
              }
            }
          }
        } catch (e) {
          console.error('[Manual Payment APPROVE] Failed to parse additionalFees:');
        }
      }

      // For package change: preserve existing expiredAt, do NOT extend
      const finalExpiry = isPackageChange ? currentExpiry : toUTC(newExpiry);

      const approvedAt = new Date();

      // Snapshot password BEFORE transaction to detect unexpected changes
      const passwordBefore = manualPayment.user.password;

      // Atomic transaction: all related records written together
      // Use updateMany with status condition to prevent double-approval under
      // concurrent requests. If another request already approved/rejected this
      // payment, the conditional update returns count=0 and we abort.
      const approveResult = await prisma.$transaction(async (tx) => {
        // ── Step 1: Atomic conditional update — PENDING → APPROVED ───────────────
        const claimResult = await tx.manualPayment.updateMany({
          where: { id, status: 'PENDING', updatedAt: manualPayment.updatedAt, user: allowed.where },
          data: {
            status: 'APPROVED',
            approvedBy,
            approvedAt,
          },
        });

        if (claimResult.count === 0) {
          return { alreadyProcessed: true as const };
        }

        // ── Step 2: Atomic conditional invoice update — only if not already PAID ──
        const invoiceResult = await tx.invoice.updateMany({
          where: { id: manualPayment.invoiceId, userId: manualPayment.userId, amount: Number(manualPayment.amount),
            status: { in: ['PENDING', 'OVERDUE'] } },
          data: {
            status: 'PAID',
            paidAt: approvedAt,
          },
        });

        // Losing a race with a gateway must roll back the manual claim too.
        if (invoiceResult.count !== 1) throw new Error('INVOICE_CONFLICT');
        {
          // ── Step 3: Update user expiry/status ───────────────────────────────────
          await tx.pppoeUser.update({
            where: { id: manualPayment.userId, updatedAt: manualPayment.user.updatedAt },
            data: {
              expiredAt: finalExpiry,
              status: 'active',
              lastPaymentDate: approvedAt,
              ...(newProfileId !== manualPayment.user.profileId && { profileId: newProfileId, snapshotMonthlyPrice: manualPayment.invoice.baseAmount }),
            },
          });

          await bookInvoiceReceipt(tx,manualPayment.invoice,'manual_transfer',approvedAt);
        }

        return { alreadyProcessed: false as const };
      }).catch((error: unknown) => {
        if (error instanceof Error && (error.message === 'INVOICE_CONFLICT' || ('code' in error && error.code === 'P2025'))) {
          return { alreadyProcessed: true as const };
        }
        throw error;
      });

      if (approveResult.alreadyProcessed) {
        return NextResponse.json(
          { success: false, error: 'عولجت الدفعة سابقًا أو تغيّر مبلغ الفاتورة أو حالة المشترك. حدّث البيانات.' },
          { status: 409 }
        );
      }

      // Verify pppoe_users.password was NOT changed by the transaction or any DB trigger
      const userAfterTx = await prisma.pppoeUser.findUnique({
        where: { id: manualPayment.userId },
        select: { password: true },
      });
      if (userAfterTx && userAfterTx.password !== passwordBefore) {
        console.error(
          `[Manual Payment APPROVE] BUG DETECTED: pppoe_users.password changed unexpectedly for user ${manualPayment.user.username}!`,
          { before_length: passwordBefore.length, after_length: userAfterTx.password.length, userId: manualPayment.userId }
        );
      } else {
      }

      // ============================================
      // SYNC RADIUS - Update group + CoA disconnect
      // ============================================
      try {
        const activeProfile = newProfileData;
        if (activeProfile && 'groupName' in activeProfile) {
          const nasIdentifier = manualPayment.user.routerId || null;
          // Update password in radcheck — scoped by nas_identifier
          await prisma.$executeRaw`
            INSERT INTO radcheck (username, attribute, op, value, nas_identifier)
            VALUES (${manualPayment.user.username}, 'Cleartext-Password', ':=', ${manualPayment.user.password}, ${nasIdentifier})
            ON DUPLICATE KEY UPDATE value = ${manualPayment.user.password}
          `;
          // Update radusergroup to new profile — scoped by nas_identifier
          await prisma.$executeRaw`
            DELETE FROM radusergroup WHERE username = ${manualPayment.user.username} AND (${nasIdentifier} IS NULL OR nas_identifier = ${nasIdentifier})
          `;
          await prisma.$executeRaw`
            INSERT INTO radusergroup (username, groupname, priority, nas_identifier)
            VALUES (${manualPayment.user.username}, ${(activeProfile as any).groupName}, 1, ${nasIdentifier})
          `;
          // Remove isolation entries — scoped by nas_identifier
          await prisma.radcheck.deleteMany({
            where: { username: manualPayment.user.username, attribute: 'Auth-Type', ...(nasIdentifier ? { nas_identifier: nasIdentifier } : {}) }
          });
          await prisma.radreply.deleteMany({
            where: { username: manualPayment.user.username, attribute: 'Reply-Message', ...(nasIdentifier ? { nas_identifier: nasIdentifier } : {}) }
          });
          // Local-auth NAS: MikroTik is the auth source, so the PPP secret / hotspot user must be
          // re-enabled with the customer's profile (it was on 'isolir' or disabled) and the old
          // session kicked. CoA does not reach sessions authenticated locally.
          try {
            const mk = await prisma.pppoeUser.findUnique({
              where: { id: manualPayment.userId },
              select: { connectionType: true, router: { select: { id: true, authMode: true } } },
            });
            if (mk?.router?.id && shouldManagePppSecretForSuspend(mk.router.authMode)) {
              if (mk.connectionType === 'HOTSPOT') {
                const { manageHotspotUser, kickHotspotSession } = await import('@/server/services/mikrotik/arp-hotspot.service');
                await manageHotspotUser(mk.router.id, 'update', { username: manualPayment.user.username, password: manualPayment.user.password, disabled: false });
                await kickHotspotSession(mk.router.id, manualPayment.user.username);
              } else {
                await managePppSecret(mk.router.id, 'enable', {
                  username: manualPayment.user.username,
                  password: manualPayment.user.password,
                  profile: (activeProfile as { groupName: string }).groupName,
                });
                await kickPppoeSession(mk.router.id, manualPayment.user.username);
              }
            }
          } catch (mkErr) {
            console.error('[Manual Payment APPROVE] MikroTik restore error:');
          }
          // CoA disconnect to force re-auth
          const coaResult = await disconnectPPPoEUser(manualPayment.user.username);
        }
      } catch (radiusErr) {
        console.error('[Manual Payment APPROVE] RADIUS sync error:');
      }

      // ============================================
      // FCM PUSH NOTIFICATION TO CUSTOMER
      // ============================================
      try {
        await sendPushToUser(manualPayment.userId, 'payment-success', {
          customerName: manualPayment.user.name,
          username: manualPayment.user.username,
          invoiceNumber: manualPayment.invoice.invoiceNumber,
          amount: manualPayment.invoice.amount,
          profileName: (newProfileData as any)?.name || '',
          expiredDate: finalExpiry,
          companyName: company?.name || '',
          companyPhone: company?.phone || '',
        });
        const { notifyCollectorsCustomerPaid } = await import('@/server/services/collector-notification.service');
        await notifyCollectorsCustomerPaid({ userId: manualPayment.userId, invoiceNumber: manualPayment.invoice.invoiceNumber, amount: manualPayment.invoice.amount });
        // First bill of a new customer: the service is on now, so they get their account info.
        await (await import('@/server/services/notifications/first-activation.service')).notifyFirstActivation(manualPayment.invoice.id);
      } catch (pushErr) {
        console.error('[Manual Payment APPROVE] FCM push error:');
      }
      
      const customerName = manualPayment.user.name;
      const invoiceNumber = manualPayment.invoice.invoiceNumber;
      const amount = `${Math.round(Number(manualPayment.invoice.amount) || 0).toLocaleString('en-US')} ر.ي`;
      
      // WhatsApp notification
      const whatsappTemplate = await prisma.whatsapp_templates.findFirst({
        where: { type: 'manual-payment-approval' },
      });
      
      if (whatsappTemplate && whatsappTemplate.isActive) {
        let message = whatsappTemplate.message
          .replace(/{{customerName}}/g, customerName)
          .replace(/{{customerUsername}}/g, manualPayment.user.username)
          .replace(/{{customerId}}/g, (manualPayment.user as any)?.customerId || '-')
          .replace(/{{invoiceNumber}}/g, invoiceNumber)
          .replace(/{{amount}}/g, amount)
          .replace(/{{expiredDate}}/g, newExpiry.toLocaleDateString('ar-u-nu-latn', { timeZone: getCurrentTimezone() }))
          .replace(/{{profileName}}/g, (manualPayment.user as any)?.profile?.name || '-')
          .replace(/{{area}}/g, (manualPayment.user as any)?.area?.name || '-')
          .replace(/{{address}}/g, manualPayment.user.address || '-')
          .replace(/{{companyName}}/g, company?.name || '')
          .replace(/{{companyPhone}}/g, company?.phone || '')
          .replace(/{{bankAccounts}}/g, formatBankAccountsWA(company?.bankAccounts));
        
        try {
          await WhatsAppService.sendMessage({ phone: manualPayment.user.phone, message });
        } catch (error) {
          console.error('Failed to send WhatsApp notification:');
        }
      }
      
      // Email notification
      if (manualPayment.user.email) {
        const emailTemplate = await prisma.emailTemplate.findFirst({
          where: { type: 'manual-payment-approval' },
        });
        
        if (emailTemplate && emailTemplate.isActive) {
          const variables = {
            customerName,
            customerId: (manualPayment.user as any)?.customerId || '-',
            customerUsername: manualPayment.user.username,
            invoiceNumber,
            amount,
            expiredDate: newExpiry.toLocaleDateString('ar-u-nu-latn', { day: 'numeric', month: 'long', year: 'numeric', timeZone: getCurrentTimezone() }),
            profileName: (manualPayment.user as any)?.profile?.name || '-',
            area: (manualPayment.user as any)?.area?.name || '-',
            address: manualPayment.user.address || '-',
            companyName: company?.name || '',
            companyPhone: company?.phone || '',
            companyEmail: company?.email || '',
            baseUrl: company?.baseUrl || '',
            bankAccounts: formatBankAccountsHtml(company?.bankAccounts),
          };

          try {
            let emailBody = emailTemplate.htmlBody;
            for (const [key, value] of Object.entries(variables)) {
              emailBody = emailBody.replace(new RegExp(`{{${key}}}`, 'g'), String(value));
            }
            
            await EmailService.send({
              to: manualPayment.user.email,
              toName: customerName,
              subject: emailTemplate.subject,
              html: emailBody,
            });
          } catch (error) {
            console.error('Failed to send email notification:');
          }
        }
      }
      
      const pkgChangeMsg = newProfileId !== manualPayment.user.profileId
        ? ` | تم تغيير الباقة إلى ${(newProfileData as any)?.name || newProfileId}`
        : '';
      await createAdminNotification({
        data: {
          type: 'manual_payment_approved',
          title: 'تم اعتماد الدفعة',
          message: `تمت الموافقة على الدفع اليدوي للمشترك ${customerName} (${invoiceNumber})${pkgChangeMsg}`,
          link: `/admin/manual-payments`,
          createdAt: nowWIB(),
        },
      });
      
      return NextResponse.json({
        success: true,
        message: 'Manual payment approved successfully',
        packageChanged: newProfileId !== manualPayment.user.profileId,
        newProfileId: newProfileId !== manualPayment.user.profileId ? newProfileId : undefined,
      });
    } else {
      // Reject payment
      const company = await prisma.company.findFirst();
      
      const rejected = await prisma.manualPayment.updateMany({
        where: { id, status: 'PENDING', updatedAt: manualPayment.updatedAt, user: allowed.where },
        data: {
          status: 'REJECTED',
          rejectionReason,
          approvedBy,
          approvedAt: new Date(),
        },
      });
      if (rejected.count !== 1) return NextResponse.json({ error: 'عولجت الدفعة سابقًا' }, { status: 409 });

      const customerName = manualPayment.user.name;
      const invoiceNumber = manualPayment.invoice.invoiceNumber;
      const amount = `${Math.round(Number(manualPayment.invoice.amount) || 0).toLocaleString('en-US')} ر.ي`;
      
      // WhatsApp notification
      const whatsappTemplate = await prisma.whatsapp_templates.findFirst({
        where: { type: 'manual-payment-rejection' },
      });
      
      if (whatsappTemplate && whatsappTemplate.isActive) {
        let message = whatsappTemplate.message
          .replace(/{{customerName}}/g, customerName)
          .replace(/{{customerUsername}}/g, manualPayment.user.username)
          .replace(/{{customerId}}/g, (manualPayment.user as any)?.customerId || '-')
          .replace(/{{invoiceNumber}}/g, invoiceNumber)
          .replace(/{{amount}}/g, amount)
          .replace(/{{rejectionReason}}/g, rejectionReason)
          .replace(/{{paymentLink}}/g, `${company?.baseUrl}/pay-manual?token=${manualPayment.invoice.paymentToken}`)
          .replace(/{{profileName}}/g, (manualPayment.user as any)?.profile?.name || '-')
          .replace(/{{area}}/g, (manualPayment.user as any)?.area?.name || '-')
          .replace(/{{companyName}}/g, company?.name || '')
          .replace(/{{companyPhone}}/g, company?.phone || '')
          .replace(/{{bankAccounts}}/g, formatBankAccountsWA(company?.bankAccounts));
        
        try {
          await WhatsAppService.sendMessage({ phone: manualPayment.user.phone, message });
        } catch (error) {
          console.error('Failed to send WhatsApp notification:');
        }
      }
      
      // Email notification
      if (manualPayment.user.email) {
        const emailTemplate = await prisma.emailTemplate.findFirst({
          where: { type: 'manual-payment-rejection' },
        });
        
        if (emailTemplate && emailTemplate.isActive) {
          const variables = {
            customerName,
            customerId: (manualPayment.user as any)?.customerId || '-',
            customerUsername: manualPayment.user.username,
            invoiceNumber,
            amount,
            rejectionReason,
            paymentLink: `${company?.baseUrl}/pay-manual?token=${manualPayment.invoice.paymentToken}`,
            profileName: (manualPayment.user as any)?.profile?.name || '-',
            area: (manualPayment.user as any)?.area?.name || '-',
            companyName: company?.name || '',
            companyPhone: company?.phone || '',
            companyEmail: company?.email || '',
            baseUrl: company?.baseUrl || '',
            bankAccounts: formatBankAccountsHtml(company?.bankAccounts),
          };
          
          try {
            let emailBody = emailTemplate.htmlBody;
            for (const [key, value] of Object.entries(variables)) {
              emailBody = emailBody.replace(new RegExp(`{{${key}}}`, 'g'), String(value));
            }
            
            await EmailService.send({
              to: manualPayment.user.email,
              toName: customerName,
              subject: emailTemplate.subject,
              html: emailBody,
            });
          } catch (error) {
            console.error('Failed to send email notification:');
          }
        }
      }
      
      await createAdminNotification({
        data: {
          type: 'manual_payment_rejected',
          title: 'تم رفض الدفعة',
          message: `تم رفض الدفع اليدوي للمشترك ${customerName} (${invoiceNumber}): ${rejectionReason}`,
          link: `/admin/manual-payments`,
          createdAt: nowWIB(),
        },
      });

      // ============================================
      // FCM PUSH NOTIFICATION TO CUSTOMER (REJECT)
      // ============================================
      try {
        await sendPushToUser(manualPayment.userId, 'payment-rejected', {
          customerName: manualPayment.user.name,
          invoiceNumber: manualPayment.invoice.invoiceNumber,
          amount: manualPayment.invoice.amount,
          customBody: rejectionReason,
          companyName: company?.name || '',
          companyPhone: company?.phone || '',
        });
      } catch (pushErr) {
        console.error('[Manual Payment REJECT] FCM push error:');
      }

      return NextResponse.json({
        success: true,
        message: 'Manual payment rejected',
      });
    }
  } catch (error) {
    console.error('Process manual payment error:');
    return NextResponse.json(
      { success: false, error: 'Failed to process manual payment' },
      { status: 500 }
    );
  }
}

// DELETE - Delete manual payment (admin only)
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const authCheck = await requirePermission('invoices.delete');
  if (!authCheck.authorized) return authCheck.response;
  try {
    const { id } = await params;

    const allowed = buildPppoeScopeWhere(await resolveSessionOperatorScope(authCheck.session));
    if (!allowed.allowed) return NextResponse.json({error:'غير مصرح.'},{status:403});
    const removed=await prisma.manualPayment.deleteMany({
      where:{id,status:{in:['PENDING','REJECTED']},user:allowed.where,invoice:{user:allowed.where}},
    });
    if (removed.count!==1) return NextResponse.json({error:'تعذر حذف الدفعة أو تم اعتمادها.'},{status:409});
    return NextResponse.json({
      success: true,
      message: 'Manual payment deleted successfully',
    });
  } catch (error) {
    console.error('Delete manual payment error:');
    return NextResponse.json(
      { success: false, error: 'Failed to delete manual payment' },
      { status: 500 }
    );
  }
}
