import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const whatsappTemplate = {
  id: 'wa-auto-renewal-success',
  name: 'نجاح التجديد التلقائي',
  type: 'auto-renewal-success',
  message: `✅ *تم التجديد التلقائي بنجاح*

مرحبًا *{{customerName}}*،

تم *تجديد باقة الإنترنت تلقائيًا* من رصيد حسابك.

📋 *التفاصيل:*
• اسم المستخدم: {{username}}
• الباقة: {{profileName}}
• العنوان: {{address}}
• المبلغ المخصوم: {{amount}}
• الرصيد المتبقي: {{newBalance}}
• صالح حتى: {{expiredDate}}

✨ سيستمر *التجديد التلقائي* طالما كان رصيدك كافيًا.

💡 نصيحة: اشحن رصيدك قبل انتهاء الصلاحية لضمان عدم انقطاع الخدمة.

شكرًا لاستخدامك خدماتنا!

📞 للمساعدة تواصل معنا: {{companyPhone}}

_{{companyName}}_`,
  isActive: true,
};

const emailTemplate = {
  type: 'auto-renewal-success',
  name: 'نجاح التجديد التلقائي',
  subject: '✅ تم التجديد التلقائي بنجاح - {{customerName}}',
  htmlBody: `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>نجاح التجديد التلقائي</title>
</head>
<body style="margin:0;padding:0;font-family:Arial,sans-serif;background-color:#f4f4f4;direction:rtl;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f4f4;padding:20px;">
    <tr>
      <td align="center">
        <table width="600" cellpadding="0" cellspacing="0" style="background-color:#ffffff;border-radius:8px;overflow:hidden;box-shadow:0 2px 4px rgba(0,0,0,0.1);">
          <tr>
            <td style="background:linear-gradient(135deg,#800020 0%,#580018 100%);padding:30px;text-align:center;">
              <h1 style="color:#ffffff;margin:0;font-size:26px;">✅ تم التجديد التلقائي بنجاح</h1>
            </td>
          </tr>
          <tr>
            <td style="padding:36px 30px;text-align:right;">
              <p style="color:#333333;font-size:16px;line-height:1.6;margin:0 0 16px 0;">مرحبًا <strong>{{customerName}}</strong>،</p>
              <p style="color:#333333;font-size:16px;line-height:1.6;margin:0 0 24px 0;">تم <strong>تجديد باقة الإنترنت تلقائيًا</strong> باستخدام رصيد حسابك.</p>
              <table width="100%" cellpadding="12" cellspacing="0" style="background-color:#f8f9fa;border-radius:8px;margin:20px 0;">
                <tr><td style="color:#666666;font-size:14px;border-bottom:1px solid #e9ecef;"><strong>اسم المستخدم:</strong></td><td style="color:#333333;font-size:14px;border-bottom:1px solid #e9ecef;">{{username}}</td></tr>
                <tr><td style="color:#666666;font-size:14px;border-bottom:1px solid #e9ecef;"><strong>الباقة:</strong></td><td style="color:#333333;font-size:14px;border-bottom:1px solid #e9ecef;">{{profileName}}</td></tr>
                <tr><td style="color:#666666;font-size:14px;border-bottom:1px solid #e9ecef;"><strong>العنوان:</strong></td><td style="color:#333333;font-size:14px;border-bottom:1px solid #e9ecef;">{{address}}</td></tr>
                <tr><td style="color:#666666;font-size:14px;border-bottom:1px solid #e9ecef;"><strong>رسوم التجديد:</strong></td><td style="color:#333333;font-size:14px;border-bottom:1px solid #e9ecef;">{{amount}}</td></tr>
                <tr><td style="color:#666666;font-size:14px;border-bottom:1px solid #e9ecef;"><strong>الرصيد المتبقي:</strong></td><td style="color:#333333;font-size:14px;border-bottom:1px solid #e9ecef;">{{newBalance}}</td></tr>
                <tr><td style="color:#666666;font-size:14px;"><strong>صالح حتى:</strong></td><td style="color:#333333;font-size:14px;">{{expiredDate}}</td></tr>
              </table>
              <p style="color:#666666;font-size:14px;margin:20px 0 0 0;">للمساعدة تواصل معنا: <strong>{{companyPhone}}</strong></p>
            </td>
          </tr>
          <tr>
            <td style="background-color:#f8f9fa;padding:20px;text-align:center;border-top:1px solid #e9ecef;">
              <p style="color:#666666;font-size:14px;margin:0;"><strong>{{companyName}}</strong></p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`,
  isActive: true,
};

export async function seedAutoRenewalTemplates() {
  console.log('🌱 Seeding auto-renewal templates...');
  
  // Seed WhatsApp template
  await prisma.whatsapp_templates.upsert({
    where: { type: whatsappTemplate.type },
    create: whatsappTemplate,
    update: {
      name: whatsappTemplate.name,
      message: whatsappTemplate.message,
      isActive: whatsappTemplate.isActive,
    },
  });
  console.log('   ✅ WhatsApp template: نجاح التجديد التلقائي');
  
  // Seed Email template
  await prisma.emailTemplate.upsert({
    where: { type: emailTemplate.type },
    create: {
      id: `email-${emailTemplate.type}`,
      ...emailTemplate,
    },
    update: {
      name: emailTemplate.name,
      subject: emailTemplate.subject,
      htmlBody: emailTemplate.htmlBody,
      isActive: emailTemplate.isActive,
    },
  });
  console.log('   ✅ Email template: نجاح التجديد التلقائي');
  
  console.log('✅ Auto-renewal templates seeded successfully!');
}

// Run if executed directly
if (require.main === module) {
  seedAutoRenewalTemplates()
    .then(() => {
      console.log('✅ Done!');
      prisma.$disconnect();
    })
    .catch((error) => {
      console.error('❌ Error seeding templates:', error);
      prisma.$disconnect();
      process.exit(1);
    });
}
