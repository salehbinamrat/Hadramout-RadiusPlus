import { PrismaClient, type Prisma } from '@prisma/client';

const prisma = new PrismaClient();

export async function createInvoiceTemplates(force = false, tx: Prisma.TransactionClient = prisma) {
  console.log('Creating invoice notification templates...');

  const waCreatedMsg = `🔔 *إشعار فاتورة جديدة*

مرحبًا *{{customerName}}*،

تم إصدار فاتورة تجديد اشتراكك بالتفاصيل التالية:

🆔 *معرف المشترك:* {{customerId}}
👤 *اسم المستخدم:* {{username}}
📄 *رقم الفاتورة:* {{invoiceNumber}}
📦 *الباقة:* {{profileName}}
💰 *الإجمالي:* {{amount}} ر.ي
📅 *تاريخ الاستحقاق:* {{dueDate}}

💳 *للدفع المباشر:*
{{paymentLink}}

يرجى السداد قبل تاريخ الاستحقاق لتفادي انقطاع الخدمة.

📞 للدعم والتواصل: {{companyPhone}}
_{{companyName}}_`;

  const waReminderMsg = `⏰ *تذكير بموعد سداد الفاتورة*

مرحبًا *{{customerName}}*،

نود تذكيرك بقرب موعد استحقاق فاتورة الإنترنت الخاصة بك:

📄 *رقم الفاتورة:* {{invoiceNumber}}
👤 *اسم المستخدم:* {{username}}
📦 *الباقة:* {{profileName}}
💰 *الإجمالي:* {{amount}} ر.ي
📅 *تاريخ الاستحقاق:* {{dueDate}} ({{daysRemaining}} أيام متبقية)

💳 *رابط الدفع:*
{{paymentLink}}

شكرًا لتعاونك!
_{{companyName}}_
📞 {{companyPhone}}`;

  const emailCreatedHtml = `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head><meta charset="utf-8"><title>إشعار فاتورة جديدة</title></head>
<body style="margin:0;padding:0;font-family:Arial,sans-serif;background:#f4f4f4;direction:rtl;">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:20px;background:#f4f4f4;">
    <tr><td align="center">
      <table width="600" cellpadding="0" cellspacing="0" style="background:#fff;border-radius:8px;overflow:hidden;box-shadow:0 2px 6px rgba(0,0,0,0.08);">
        <tr><td style="background:linear-gradient(135deg,#800020 0%,#580018 100%);padding:28px;text-align:center;color:#fff;">
          <h1 style="margin:0;font-size:24px;">🔔 إشعار فاتورة جديدة</h1>
          <p style="margin:8px 0 0;">{{companyName}}</p>
        </td></tr>
        <tr><td style="padding:32px;text-align:right;color:#333;">
          <p>مرحبًا <strong>{{customerName}}</strong>،</p>
          <p>تم إصدار فاتورة اشتراكك الشهرية بالتفاصيل التالية:</p>
          <table width="100%" cellpadding="10" cellspacing="0" style="background:#f8f9fa;border-radius:8px;margin:16px 0;">
            <tr><td><strong>رقم الفاتورة:</strong></td><td>{{invoiceNumber}}</td></tr>
            <tr><td><strong>اسم المستخدم:</strong></td><td>{{username}}</td></tr>
            <tr><td><strong>الباقة:</strong></td><td>{{profileName}}</td></tr>
            <tr><td><strong>المبلغ الإجمالي:</strong></td><td><strong>{{amount}} ر.ي</strong></td></tr>
            <tr><td><strong>تاريخ الاستحقاق:</strong></td><td>{{dueDate}}</td></tr>
          </table>
          <div style="text-align:center;margin:24px 0;">
            <a href="{{paymentLink}}" style="background:#800020;color:#fff;padding:12px 28px;border-radius:8px;text-decoration:none;font-weight:bold;">سداد الفاتورة الآن</a>
          </div>
          <p style="font-size:13px;color:#666;text-align:center;">📞 {{companyPhone}} — {{companyName}}</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

  const emailReminderHtml = `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head><meta charset="utf-8"><title>تذكير بموعد سداد الفاتورة</title></head>
<body style="margin:0;padding:0;font-family:Arial,sans-serif;background:#f4f4f4;direction:rtl;">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:20px;background:#f4f4f4;">
    <tr><td align="center">
      <table width="600" cellpadding="0" cellspacing="0" style="background:#fff;border-radius:8px;overflow:hidden;box-shadow:0 2px 6px rgba(0,0,0,0.08);">
        <tr><td style="background:linear-gradient(135deg,#d97706 0%,#b45309 100%);padding:28px;text-align:center;color:#fff;">
          <h1 style="margin:0;font-size:24px;">⏰ تذكير بموعد سداد الفاتورة</h1>
          <p style="margin:8px 0 0;">{{companyName}}</p>
        </td></tr>
        <tr><td style="padding:32px;text-align:right;color:#333;">
          <p>مرحبًا <strong>{{customerName}}</strong>،</p>
          <p>نذكرك بقرب موعد استحقاق فاتورتك لتفادي عزل الخدمة:</p>
          <table width="100%" cellpadding="10" cellspacing="0" style="background:#fffbeb;border-radius:8px;margin:16px 0;">
            <tr><td><strong>رقم الفاتورة:</strong></td><td>{{invoiceNumber}}</td></tr>
            <tr><td><strong>اسم المستخدم:</strong></td><td>{{username}}</td></tr>
            <tr><td><strong>الباقة:</strong></td><td>{{profileName}}</td></tr>
            <tr><td><strong>المبلغ الإجمالي:</strong></td><td><strong>{{amount}} ر.ي</strong></td></tr>
            <tr><td><strong>تاريخ الاستحقاق:</strong></td><td>{{dueDate}}</td></tr>
          </table>
          <div style="text-align:center;margin:24px 0;">
            <a href="{{paymentLink}}" style="background:#800020;color:#fff;padding:12px 28px;border-radius:8px;text-decoration:none;font-weight:bold;">سداد الفاتورة الآن</a>
          </div>
          <p style="font-size:13px;color:#666;text-align:center;">📞 {{companyPhone}} — {{companyName}}</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

  await tx.whatsapp_templates.upsert({
    where: { type: 'invoice-created' },
    update: !force ? {} : { name: 'إشعار فاتورة جديدة', message: waCreatedMsg, isActive: true },
    create: { id: 'wa-invoice-created', type: 'invoice-created', name: 'إشعار فاتورة جديدة', message: waCreatedMsg, isActive: true },
  });
  await tx.whatsapp_templates.upsert({
    where: { type: 'invoice-reminder' },
    update: !force ? {} : { name: 'تذكير بفاتورة مستحقة', message: waReminderMsg, isActive: true },
    create: { id: 'wa-invoice-reminder', type: 'invoice-reminder', name: 'تذكير بفاتورة مستحقة', message: waReminderMsg, isActive: true },
  });
  await tx.emailTemplate.upsert({
    where: { type: 'invoice-created' },
    update: !force ? {} : { name: 'إشعار فاتورة جديدة', subject: 'فاتورة جديدة رقم {{invoiceNumber}} - {{companyName}}', htmlBody: emailCreatedHtml, isActive: true },
    create: { id: 'email-invoice-created', type: 'invoice-created', name: 'إشعار فاتورة جديدة', subject: 'فاتورة جديدة رقم {{invoiceNumber}} - {{companyName}}', htmlBody: emailCreatedHtml, isActive: true },
  });
  await tx.emailTemplate.upsert({
    where: { type: 'invoice-reminder' },
    update: !force ? {} : { name: 'تذكير بفاتورة مستحقة', subject: '⏰ تذكير بسداد الفاتورة {{invoiceNumber}} - {{companyName}}', htmlBody: emailReminderHtml, isActive: true },
    create: { id: 'email-invoice-reminder', type: 'invoice-reminder', name: 'تذكير بفاتورة مستحقة', subject: '⏰ تذكير بسداد الفاتورة {{invoiceNumber}} - {{companyName}}', htmlBody: emailReminderHtml, isActive: true },
  });

  console.log('✅ All invoice templates created successfully!');
}

if (require.main === module) {
  createInvoiceTemplates()
    .catch((error) => {
      console.error('Error creating templates:', error);
      process.exit(1);
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
