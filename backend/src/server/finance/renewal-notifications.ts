import { prisma } from '@/server/db/client';
import { getCurrentTimezone } from '@/lib/timezone';
import type { issueRenewal } from './renewal-quote';

function formatBankAccountsForWA(bankAccounts: unknown): string {
  if (!bankAccounts) return '';
  let accounts: Array<{ bankName?: string; bank?: string; accountNumber?: string; accountName?: string }> = [];
  try {
    accounts = Array.isArray(bankAccounts) ? bankAccounts : JSON.parse(String(bankAccounts));
  } catch { return ''; }
  if (!accounts.length) return '';
  const lines = accounts.map((a) =>
    `🏦 ${a.bankName || a.bank || '-'}\n   📋 رقم الحساب ${a.accountNumber || '-'}\n   👤 الاسم ${a.accountName || '-'}`
  );
  return `━━━━━━━━━━━━━━━━━━━━━━\n🏦 *التحويل اليدوي إلى الحساب*\n${lines.join('\n\n')}`;
}

type Issued = Extract<Awaited<ReturnType<typeof issueRenewal>>, { ok: true }>;

// Run after commit, once for the winning request. Due date and future expiry
// have different meanings and must not be substituted for one another.
export async function notifyRenewal(result: Issued) {
  const { invoice, user, company, baseUrl, paymentToken, paymentLink } = result;
  const { invoiceNumber, amount } = invoice;
  try {
    const whatsappTemplate = await prisma.whatsapp_templates.findFirst({
      where: { type: 'invoice-created' },
    });

    if (whatsappTemplate && whatsappTemplate.isActive) {
      const message = whatsappTemplate.message
        .replace(/{{customerName}}/g, user.name)
        .replace(/{{customerId}}/g, user.customerId || '-')
        .replace(/{{username}}/g, user.username)
        .replace(/{{profileName}}/g, user.profile?.name || '-')
        .replace(/{{area}}/g, user.area?.name || '-')
        .replace(/{{address}}/g, user.address || '-')
        .replace(/{{invoiceNumber}}/g, invoiceNumber)
        .replace(/{{amount}}/g, amount.toLocaleString('en-US'))
        .replace(/{{dueDate}}/g, invoice.dueDate.toLocaleDateString('ar-u-nu-latn', { timeZone: getCurrentTimezone() }))
        .replace(/{{paymentLink}}/g, paymentLink)
        .replace(/{{bankAccounts}}/g, formatBankAccountsForWA(company?.bankAccounts))
        .replace(/{{companyName}}/g, company?.name || 'Billing System')
        .replace(/{{companyPhone}}/g, company?.phone || '');

      // Straight to the WhatsApp service: the old internal POST to
      // /api/whatsapp/send carried no session and sent `to` instead of
      // `phone`, so it never delivered.
      if (user.phone) {
        const { WhatsAppService } = await import('@/server/services/notifications/whatsapp.service');
        await WhatsAppService.sendMessage({ phone: user.phone, message });
      }
    }
  } catch (notifError) {
    console.error('Failed to send WhatsApp notification:', notifError);
    // Don't fail the request if notification fails
  }

  if (user.email) {
    try {
      const { EmailService } = await import('@/server/services/notifications/email.service');
      const emailSettings = await EmailService.getSettings();

      if (emailSettings?.enabled && emailSettings.notifyInvoice) {
        const emailTemplate = await prisma.emailTemplate.findFirst({
          where: { type: 'invoice-created', isActive: true },
        });

        if (emailTemplate) {
          const variables = {
            customerName: user.name,
            customerId: user.customerId || user.username,
            username: user.username,
            profileName: user.profile?.name || '-',
            area: user.area?.name || '-',
            address: user.address || '-',
            invoiceNumber: invoiceNumber,
            amount: `${amount.toLocaleString('en-US')}`,
            dueDate: invoice.dueDate.toLocaleDateString('ar-u-nu-latn', { day: 'numeric', month: 'long', year: 'numeric', timeZone: getCurrentTimezone() }),
            paymentLink: paymentLink,
            paymentToken: paymentToken,
            baseUrl: baseUrl,
            companyName: company?.name || 'Billing System',
            companyPhone: company?.phone || '',
            companyEmail: company?.email || '',
            companyAddress: company?.address || '',
          };

          let subject = emailTemplate.subject;
          let htmlBody = emailTemplate.htmlBody;

          Object.entries(variables).forEach(([key, value]) => {
            const placeholder = `{{${key}}}`;
            subject = subject.replace(new RegExp(placeholder.replace(/[{}]/g, '\\$&'), 'g'), String(value));
            htmlBody = htmlBody.replace(new RegExp(placeholder.replace(/[{}]/g, '\\$&'), 'g'), String(value));
          });

          await EmailService.send({
            to: user.email,
            toName: user.name,
            subject,
            html: htmlBody,
          });
        }
      }
    } catch (emailError) {
      console.error('Failed to send email notification:', emailError);
      // Don't fail the request if notification fails
    }
  }
}

export function renewalResponse({ invoice, quote }: Issued) {
  return {
    success: true,
    message: 'تم إنشاء فاتورة التجديد بنجاح',
    invoice: {
      id: invoice.id, invoiceNumber: invoice.invoiceNumber, amount: invoice.amount,
      dueDate: invoice.dueDate, paymentLink: invoice.paymentLink, newExpiredDate: quote.newExpiredDate,
      validityUnit: quote.validityUnit, validityValue: quote.validityValue,
    },
  };
}
