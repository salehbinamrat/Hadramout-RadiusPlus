import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const templates = [
  {
    id: 'wa-manual-payment-approval',
    name: 'اعتماد الدفع اليدوي',
    type: 'manual-payment-approval',
    message: `🎉 *تم اعتماد الدفع بنجاح*

مرحبًا *{{customerName}}*،

تم *اعتماد* دفعتك اليدوية من قِبل الإدارة بنجاح.

📋 *التفاصيل:*
• الفاتورة: {{invoiceNumber}}
• المبلغ: {{amount}} ر.ي
• اسم المستخدم: {{username}}
• صالح حتى: {{expiredDate}}

✅ حسابك نشط الآن وجاهز للاستخدام.

شكرًا لسدادك.

_{{companyName}}_`,
    isActive: true,
  },
  {
    id: 'wa-manual-payment-rejection',
    name: 'رفض الدفع اليدوي',
    type: 'manual-payment-rejection',
    message: `❌ *تم رفض الدفع اليدوي*

مرحبًا *{{customerName}}*،

نأسف لإبلاغك بأنه تم *رفض* طلب الدفع اليدوي الخاص بك.

📋 *التفاصيل:*
• الفاتورة: {{invoiceNumber}}
• المبلغ: {{amount}} ر.ي

💬 *السبب:*
{{rejectionReason}}

يرجى التواصل مع الإدارة لمزيد من المعلومات أو إعادة رفع إيصال تحويل واضح وصحيح.

🔗 إعادة الرفع: {{paymentLink}}

📞 للتواصل: {{companyPhone}}

_{{companyName}}_`,
    isActive: true,
  },
];

export async function seedWhatsAppTemplates() {
  console.log('🌱 Seeding WhatsApp manual payment templates...');

  for (const template of templates) {
    await prisma.whatsapp_templates.upsert({
      where: { type: template.type },
      create: template,
      update: {
        name: template.name,
        message: template.message,
        isActive: template.isActive,
      },
    });
    console.log(`   ✅ Template: ${template.name}`);
  }
}

if (require.main === module) {
  seedWhatsAppTemplates()
    .then(() => {
      console.log('✅ WhatsApp templates seeded successfully!');
      prisma.$disconnect();
    })
    .catch((error) => {
      console.error('❌ Error seeding WhatsApp templates:', error);
      prisma.$disconnect();
      process.exit(1);
    });
}
