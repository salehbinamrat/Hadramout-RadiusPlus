import { SettlementConflict } from '@/server/finance/settle-invoice';
import { decideManualReceipt } from '@/server/finance/manual-receipt';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { buildPppoeScopeWhere } from '@/server/auth/tenant-scope';
import { NextRequest, NextResponse } from 'next/server';
import { paymentWriteScope } from '@/server/finance/payment-review-scope';
import { requirePermission, checkPermission } from '@/server/middleware/api-auth';
import { prisma } from '@/server/db/client';
import { WhatsAppService } from '@/server/services/notifications/whatsapp.service';
import { EmailService } from '@/server/services/notifications/email.service';
import { sendPushToUser } from '@/server/services/notifications/push-templates.service';
import { nowWIB } from '@/lib/timezone';
import { createAdminNotification } from '@/server/services/notifications/admin-notification.service';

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
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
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
  const authCheck = await requirePermission('invoices.approve');
  if (!authCheck.authorized) return authCheck.response;
  const view = await checkPermission(authCheck.userId, 'invoices.view');
  if (!view.authorized) return view.response;
  try {
    const { id } = await params;
    const body = await request.json().catch(() => null) ?? {};
    const { action: rawAction, rejectionReason } = body;
    const action = typeof rawAction === 'string' ? rawAction.toUpperCase() : rawAction;

    if (!action || (action !== 'APPROVE' && action !== 'REJECT')) {
      return NextResponse.json(
        { success: false, error: 'Invalid action' },
        { status: 400 }
      );
    }
    
    if (action === 'REJECT' && (typeof rejectionReason !== 'string' || !rejectionReason.trim())) {
      return NextResponse.json(
        { success: false, error: 'Rejection reason is required' },
        { status: 400 }
      );
    }
    
    const operator = await resolveSessionOperatorScope(authCheck.session);
    const allowed = buildPppoeScopeWhere(operator);
    if (!allowed.allowed) return NextResponse.json({ error: 'لا توجد صلاحية لهذه الدفعة' }, { status: 403 });
    const manualPayment = await prisma.manualPayment.findFirst({
      where: { id, user: allowed.where },
      include: {
        invoice: { select: { invoiceNumber: true, userId: true, amount: true, paymentToken: true } },
        user: { select: { name: true, username: true, phone: true, email: true, customerId: true,
          profile: { select: { name: true } }, area: { select: { name: true } } } },
      },
    });

    if (!manualPayment || manualPayment.invoice.userId !== manualPayment.userId) {
      return NextResponse.json(
        { success: false, error: 'Manual payment not found' },
        { status: 404 }
      );
    }
    
    const result = await prisma.$transaction(async tx => {
      const current = await paymentWriteScope(tx, operator, ['invoices.view', 'invoices.approve']);
      if (!current || current.userId !== authCheck.userId) throw new SettlementConflict('تغيرت الصلاحيات.', 403);
      const scope = buildPppoeScopeWhere(current);
      if (!scope.allowed) throw new SettlementConflict('الدفعة خارج النطاق.', 403);
      return decideManualReceipt(tx, {
        id, invoiceId: manualPayment.invoiceId, userId: manualPayment.userId, actorId: authCheck.userId,
        updatedAt: manualPayment.updatedAt, action, reason: rejectionReason ?? '',
      }, scope.where);
    }, { isolationLevel: 'ReadCommitted', timeout: 15000 });
    if (result.state === 'replay') return NextResponse.json({
      success: true, replay: true, message: 'سبق تسجيل هذا القرار.',
    });
    if (result.state === 'approved') {
      // Admin and collector notices follow commit. Customer and device
      // dispatch use the durable settlement tasks, never a second payment.
      const invoiceNumber = manualPayment.invoice.invoiceNumber;
      await createAdminNotification({ data: {
        type: 'manual_payment_approved', title: 'تم اعتماد الدفعة',
        message: 'اعتُمد تحويل يدوي. راجع الدفعات المتاحة لحسابك.',
        link: '/admin/manual-payments', createdAt: nowWIB(),
      } }).catch(() => console.warn('[Manual Payment] تعذّر إشعار الإدارة'));
      try {
        const { notifyCollectorsCustomerPaid } = await import('@/server/services/collector-notification.service');
        await notifyCollectorsCustomerPaid({
          userId: manualPayment.userId, invoiceNumber, amount: manualPayment.invoice.amount,
        });
      } catch { console.warn('[Manual Payment] تعذّر إشعار المحصّلين'); }
      return NextResponse.json({
        success: true, message: 'تم اعتماد التحويل.',
        packageChanged: result.kind === 'PACKAGE',
        newProfileId: result.kind === 'PACKAGE' ? result.profileId : undefined,
      });
    }

    // A delivery failure must not obscure an already committed rejection.
    try {
      const company = await prisma.company.findFirst();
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
        } catch {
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
          } catch {
            console.error('Failed to send email notification:');
          }
        }
      }
      
      await createAdminNotification({
        data: {
          type: 'manual_payment_rejected',
          title: 'تم رفض الدفعة',
          message: 'رُفض تحويل يدوي. راجع الدفعات المتاحة لحسابك.',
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
      } catch {
        console.error('[Manual Payment REJECT] FCM push error:');
      }

    } catch {
      console.error('[Manual Payment REJECT] Failed to deliver notice');
    }
    return NextResponse.json({ success: true, message: 'تم رفض التحويل.' });
  } catch (error) {
    if (error instanceof SettlementConflict) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    console.error('Process manual payment error:');
    return NextResponse.json(
      { success: false, error: 'Failed to process manual payment' },
      { status: 500 }
    );
  }
}

// Preserve submitted evidence and review decisions, including on older clients.
export async function DELETE() {
  const authCheck = await requirePermission('invoices.delete');
  if (!authCheck.authorized) return authCheck.response;
  return NextResponse.json({ error: 'لا يمكن حذف إثباتات السداد. استخدم الرفض مع توثيق السبب.' }, { status: 409 });
}
