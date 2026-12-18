import { PrismaClient, type Prisma } from '@prisma/client';

const prisma = new PrismaClient();

export async function seedInvoiceOverdueTemplates(force = false, tx: Prisma.TransactionClient = prisma) {
  console.log('🌱 Seeding invoice overdue templates...');

  const waMessage = `⚠️ *إشعار تأخر سداد فاتورة*

مرحبًا *{{customerName}}*،

نود إعلامك بأن فاتورة اشتراك الإنترنت التالية قد تجاوزت موعد الاستحقاق:

🆔 *معرف المشترك:* {{customerId}}
👤 *اسم المستخدم:* {{username}}
📄 *رقم الفاتورة:* {{invoiceNumber}}
📦 *الباقة:* {{profileName}}
💰 *المبلغ المستحق:* {{amount}} ر.ي
📅 *تاريخ الاستحقاق:* {{dueDate}}
⏱️ *مدة التأخير:* {{daysOverdue}} يوم

💳 *سدد الآن عبر الرابط:*
{{paymentLink}}

يرجى المسارعة بالسداد لتجنب إيقاف أو عزل الخدمة.

📞 للتواصل: {{companyPhone}}
_{{companyName}}_`;

  const emailHtml = `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head><meta charset="utf-8"><title>إشعار تأخر سداد فاتورة</title></head>
<body style="margin:0;padding:0;font-family:Arial,sans-serif;background:#f4f4f4;direction:rtl;">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:20px;background:#f4f4f4;">
    <tr><td align="center">
      <table width="600" cellpadding="0" cellspacing="0" style="background:#fff;border-radius:8px;overflow:hidden;box-shadow:0 2px 6px rgba(0,0,0,0.08);">
        <tr><td style="background:linear-gradient(135deg,#dc2626 0%,#991b1b 100%);padding:28px;text-align:center;color:#fff;">
          <h1 style="margin:0;font-size:24px;">⚠️ إشعار تأخر سداد فاتورة</h1>
          <p style="margin:8px 0 0;">{{companyName}}</p>
        </td></tr>
        <tr><td style="padding:32px;text-align:right;color:#333;">
          <p>مرحبًا <strong>{{customerName}}</strong>،</p>
          <p>تجاوزت الفاتورة التالية تاريخ الاستحقاق. يرجى السداد في أقرب وقت لضمان استمرار الخدمة:</p>
          <table width="100%" cellpadding="10" cellspacing="0" style="background:#fef2f2;border-radius:8px;margin:16px 0;">
            <tr><td><strong>رقم الفاتورة:</strong></td><td>{{invoiceNumber}}</td></tr>
            <tr><td><strong>اسم المستخدم:</strong></td><td>{{username}}</td></tr>
            <tr><td><strong>الباقة:</strong></td><td>{{profileName}}</td></tr>
            <tr><td><strong>المبلغ المستحق:</strong></td><td><strong>{{amount}} ر.ي</strong></td></tr>
            <tr><td><strong>تاريخ الاستحقاق:</strong></td><td>{{dueDate}}</td></tr>
            <tr><td><strong>أيام التأخير:</strong></td><td>{{daysOverdue}} يوم</td></tr>
          </table>
          <div style="text-align:center;margin:24px 0;">
            <a href="{{paymentLink}}" style="background:#800020;color:#fff;padding:12px 28px;border-radius:8px;text-decoration:none;font-weight:bold;">سداد الفاتورة الآن</a>
          </div>
          <p style="font-size:12px;color:#9ca3af;text-align:center;">هذه رسالة آلية، يرجى عدم الرد مباشرة عليها. للتواصل: {{companyPhone}}</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

  await tx.whatsapp_templates.upsert({
    where: { type: 'invoice-overdue' },
    update: !force ? {} : { name: 'تذكير بفاتورة متأخرة', message: waMessage, isActive: true, updatedAt: new Date() },
    create: { id: 'wa-invoice-overdue', type: 'invoice-overdue', name: 'تذكير بفاتورة متأخرة', message: waMessage, isActive: true, createdAt: new Date(), updatedAt: new Date() },
  });

  await tx.emailTemplate.upsert({
    where: { type: 'invoice-overdue' },
    update: !force ? {} : { name: 'تذكير بفاتورة متأخرة', subject: '⚠️ فاتورة متأخرة السداد {{invoiceNumber}} - {{companyName}}', htmlBody: emailHtml, isActive: true, updatedAt: new Date() },
    create: { id: 'email-invoice-overdue', type: 'invoice-overdue', name: 'تذكير بفاتورة متأخرة', subject: '⚠️ فاتورة متأخرة السداد {{invoiceNumber}} - {{companyName}}', htmlBody: emailHtml, isActive: true, createdAt: new Date(), updatedAt: new Date() },
  });

  console.log('✅ Invoice overdue templates created/updated successfully');
}

if (require.main === module) {
  seedInvoiceOverdueTemplates()
    .catch((e) => {
      console.error('❌ Error:', e);
      process.exit(1);
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
