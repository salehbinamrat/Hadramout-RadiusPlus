import { PrismaClient, type Prisma } from '@prisma/client';

const prisma = new PrismaClient();

const whatsappTemplate = {
  id: 'manual-extension',
  name: 'تمديد الاشتراك اليدوي',
  type: 'manual-extension',
  message: `مرحبًا {{customerName}}،

✅ *تم تمديد اشتراكك بنجاح*

تم تمديد اشتراكك من قِبل الإدارة بالتفاصيل التالية:

🆔 *معرف المشترك:* {{customerId}}
👤 *اسم المستخدم:* {{customerUsername}}
📦 *الباقة:* {{profileName}}
📍 *المنطقة:* {{area}}
🏠 *العنوان:* {{address}}
💰 *المبلغ:* {{amount}} ر.ي
📅 *صالح حتى:* {{newExpiredAt}}
📄 *رقم الفاتورة:* {{invoiceNumber}}

{{#profileChanged}}
🔄 تم تحديث باقة اشتراكك.
{{/profileChanged}}

شكرًا لثقتك بنا!

_{{companyName}}_
📞 {{companyPhone}}`,
  isActive: true,
};

const emailTemplate = {
  id: 'manual-extension',
  name: 'تمديد الاشتراك اليدوي',
  type: 'manual-extension',
  subject: 'تم تمديد اشتراكك بنجاح - {{companyName}}',
  htmlBody: `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
    <meta charset="utf-8">
    <title>تمديد الاشتراك</title>
</head>
<body style="margin:0;padding:0;font-family:Arial,sans-serif;background-color:#f4f4f4;direction:rtl">
    <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f4f4;padding:20px">
        <tr>
            <td align="center">
                <table width="600" cellpadding="0" cellspacing="0" style="background-color:#fff;border-radius:8px;box-shadow:0 2px 4px rgba(0,0,0,0.1)">
                    <tr>
                        <td style="background:linear-gradient(135deg,#800020 0%,#580018 100%);padding:30px;text-align:center">
                            <h1 style="color:#fff;margin:0;font-size:26px">✅ تم تمديد الاشتراك</h1>
                            <p style="color:#fff;margin:10px 0 0 0">{{companyName}}</p>
                        </td>
                    </tr>
                    <tr>
                        <td style="padding:36px 30px;text-align:right">
                            <p style="color:#333;font-size:16px">مرحبًا <strong>{{customerName}}</strong>،</p>
                            <p style="color:#333;font-size:16px">تم تمديد اشتراكك بنجاح من قِبل الإدارة.</p>
                            <div style="background:#f8f9fa;border-radius:8px;padding:20px;margin:20px 0">
                                <div style="margin-bottom:10px"><span style="color:#666;font-size:12px">معرف المشترك:</span> <strong>{{customerId}}</strong></div>
                                <div style="margin-bottom:10px"><span style="color:#666;font-size:12px">اسم المستخدم:</span> <strong>{{customerUsername}}</strong></div>
                                <div style="margin-bottom:10px"><span style="color:#666;font-size:12px">الباقة:</span> <strong>{{profileName}}</strong></div>
                                <div style="margin-bottom:10px"><span style="color:#666;font-size:12px">المنطقة:</span> <strong>{{area}}</strong></div>
                                <div style="margin-bottom:10px"><span style="color:#666;font-size:12px">العنوان:</span> <strong>{{address}}</strong></div>
                                <div style="margin-bottom:10px"><span style="color:#666;font-size:12px">المبلغ:</span> <strong style="color:#10b981;font-size:18px">{{amount}} ر.ي</strong></div>
                                <div style="margin-bottom:10px"><span style="color:#666;font-size:12px">صالح حتى:</span> <strong>{{newExpiredAt}}</strong></div>
                                <div><span style="color:#666;font-size:12px">رقم الفاتورة:</span> <strong>{{invoiceNumber}}</strong></div>
                            </div>
                            {{#profileChanged}}
                            <div style="background-color:#fef3c7;border-right:4px solid #f59e0b;padding:15px;margin:0 0 20px 0;border-radius:4px">
                                <p style="color:#92400e;margin:0;font-size:14px;font-weight:600">🔄 تم تغيير باقة اشتراكك</p>
                            </div>
                            {{/profileChanged}}
                            <p style="color:#333;font-size:16px">شكرًا لثقتك بنا!</p>
                        </td>
                    </tr>
                    <tr>
                        <td style="background-color:#f8f9fa;padding:20px;text-align:center;border-top:1px solid #e9ecef">
                            <p style="color:#666;font-size:14px;margin:0 0 5px 0"><strong>{{companyName}}</strong></p>
                            <p style="color:#999;font-size:12px;margin:0">📞 {{companyPhone}}</p>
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

export async function seedManualExtensionTemplates(force = false, tx: Prisma.TransactionClient = prisma) {
  console.log('🌱 Seeding Manual Extension templates...');
  
  // WhatsApp template
  await tx.whatsapp_templates.upsert({
    where: { type: whatsappTemplate.type },
    create: whatsappTemplate,
    update: !force ? {} : {
      name: whatsappTemplate.name,
      message: whatsappTemplate.message,
      isActive: whatsappTemplate.isActive,
    },
  });
  console.log('   ✅ WhatsApp: تمديد الاشتراك اليدوي');
  
  // Email template
  await tx.emailTemplate.upsert({
    where: { type: emailTemplate.type },
    create: emailTemplate,
    update: !force ? {} : {
      name: emailTemplate.name,
      subject: emailTemplate.subject,
      htmlBody: emailTemplate.htmlBody,
      isActive: emailTemplate.isActive,
    },
  });
  console.log('   ✅ Email: تمديد الاشتراك اليدوي');
}

// Run if executed directly
if (require.main === module) {
  seedManualExtensionTemplates()
    .then(() => {
      console.log('✅ Manual extension templates seeded successfully!');
      prisma.$disconnect();
    })
    .catch((error) => {
      console.error('❌ Error seeding manual extension templates:', error);
      prisma.$disconnect();
      process.exit(1);
    });
}
