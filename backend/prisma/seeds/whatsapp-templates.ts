import { PrismaClient, type Prisma } from '@prisma/client';

const prisma = new PrismaClient();

export const whatsappTemplates = [
  {
    id: 'wa-registration-confirmation',
    name: 'تأكيد استلام التسجيل',
    type: 'registration-confirmation',
    message: `مرحبًا *{{customerName}}*،

شكرًا لتسجيلك في خدمات *{{companyName}}*! 🎉

📋 *تفاصيل طلبك:*
• الباقة المختارة: {{profileName}}
• العنوان: {{address}}

سيقوم فريقنا بمراجعة طلبك والتواصل معك قريبًا لتحديد موعد التركيب.

📞 للدعم والتواصل: {{companyPhone}}`,
    isActive: true,
  },
  {
    id: 'wa-registration-approval',
    name: 'الموافقة على التسجيل',
    type: 'registration-approval',
    message: `🎉 *تمت الموافقة على طلبك!*

مرحبًا *{{customerName}}*،

تمت الموافقة على طلب اشتراكك في *{{companyName}}* بالتفاصيل التالية:

🆔 معرف المشترك: {{customerId}}
👤 اسم المستخدم: {{username}}
🔑 كلمة المرور: {{password}}
📦 الباقة: {{profileName}}
📍 العنوان: {{address}}
💰 رسوم التركيب: {{installationFee}}

سيتواصل معك الفني قريبًا لاستكمال التركيب.
📞 {{companyPhone}}`,
    isActive: true,
  },
  {
    id: 'wa-installation-invoice',
    name: 'فاتورة التركيب',
    type: 'installation-invoice',
    message: `📄 *فاتورة التركيب*

مرحبًا *{{customerName}}*،

تم إصدار فاتورة تركيب الخدمة الخاصة بك:
• رقم الفاتورة: {{invoiceNumber}}
• الباقة: {{profileName}}
• المبلغ: {{amount}}
• تاريخ الاستحقاق: {{dueDate}}

💳 رابط الدفع: {{paymentLink}}
📞 {{companyPhone}} — _{{companyName}}_`,
    isActive: true,
  },
  {
    id: 'wa-admin-create-user',
    name: 'إنشاء حساب مشترك جديد',
    type: 'admin-create-user',
    message: `🎉 *مرحبًا بك في {{companyName}}!*

مرحبًا *{{customerName}}*، تم إنشاء حساب الإنترنت الخاص بك بنجاح:

🆔 معرف المشترك: {{customerId}}
👤 اسم المستخدم: {{username}}
🔑 كلمة المرور: {{password}}
📦 الباقة: {{profileName}}
📅 صالح حتى: {{expiredAt}}

📞 للدعم الفني: {{companyPhone}}`,
    isActive: true,
  },
  {
    id: 'wa-invoice-reminder',
    name: 'تذكير بالفاتورة',
    type: 'invoice-reminder',
    message: `⏰ *تذكير بموعد سداد الفاتورة*

مرحبًا *{{customerName}}*،

نذكرك بقرب استحقاق فاتورتك:
• رقم الفاتورة: {{invoiceNumber}}
• اسم المستخدم: {{username}}
• الباقة: {{profileName}}
• المبلغ: {{amount}}
• تاريخ الاستحقاق: {{dueDate}}

💳 رابط الدفع: {{paymentLink}}
📞 {{companyPhone}} — _{{companyName}}_`,
    isActive: true,
  },
  {
    id: 'wa-payment-success',
    name: 'نجاح السداد',
    type: 'payment-success',
    message: `✅ *تم السداد بنجاح*

مرحبًا *{{customerName}}*،

تم استلام دفعتك وتجديد اشتراكك بنجاح:
• رقم الفاتورة: {{invoiceNumber}}
• اسم المستخدم: {{username}}
• الباقة: {{profileName}}
• المبلغ المدفوع: {{amount}}
• صالح حتى: {{expiredAt}}

شكرًا لتعاملك مع *{{companyName}}*!
📞 {{companyPhone}}`,
    isActive: true,
  },
  {
    id: 'wa-payment-receipt',
    name: 'إيصال الدفع',
    type: 'payment_receipt',
    message: `🧾 *إيصال سداد*

مرحبًا *{{customerName}}*،
• رقم الفاتورة: {{invoiceNumber}}
• المبلغ: {{amount}}
• تاريخ الدفع: {{paidAt}}
• الحالة: مدفوعة بالكامل ✅

شكرًا لك! — _{{companyName}}_`,
    isActive: true,
  },
  {
    id: 'wa-manual-payment-approval',
    name: 'اعتماد الدفع اليدوي',
    type: 'manual-payment-approval',
    message: `🎉 *تم اعتماد الدفع اليدوي*

مرحبًا *{{customerName}}*،
تم اعتماد دفعتك بنجاح:
• الفاتورة: {{invoiceNumber}}
• المبلغ: {{amount}}
• اسم المستخدم: {{username}}
• صالح حتى: {{expiredDate}}

حسابك نشط الآن. — _{{companyName}}_`,
    isActive: true,
  },
  {
    id: 'wa-manual-payment-rejection',
    name: 'رفض الدفع اليدوي',
    type: 'manual-payment-rejection',
    message: `❌ *تم رفض الدفع اليدوي*

مرحبًا *{{customerName}}*،
تعذر اعتماد دفعتك للفاتورة {{invoiceNumber}} ({{amount}}).
• السبب: {{rejectionReason}}

يرجى إعادة رفع إيصال واضح عبر: {{paymentLink}}
📞 {{companyPhone}} — _{{companyName}}_`,
    isActive: true,
  },
  {
    id: 'wa-voucher-purchase',
    name: 'شراء كرت هوتسبوت',
    type: 'voucher-purchase',
    message: `🎫 *تفاصيل كرت الإنترنت*

مرحبًا *{{customerName}}*،
تم تأكيد طلب شراء الكرت بنجاح:
• الباقة: {{profileName}}
• الرمز: *{{voucherCode}}*
• المبلغ: {{amount}}

شكرًا لاختيارك *{{companyName}}*!`,
    isActive: true,
  },
  {
    id: 'wa-voucher-purchase-success',
    name: 'نجاح شراء الكرت الإلكتروني',
    type: 'voucher-purchase-success',
    message: `✅ *تم إصدار الكرت الإلكتروني بنجاح*

مرحبًا *{{customerName}}*،
• رقم الطلب: {{orderNumber}}
• الباقة: {{profileName}}
• الكروت: {{voucherCodes}}
• الإجمالي: {{amount}}

شكرًا لتعاملك مع *{{companyName}}*!`,
    isActive: true,
  },
  {
    id: 'wa-auto-renewal-warning',
    name: 'تحذير التجديد التلقائي',
    type: 'auto-renewal-warning',
    message: `⚠️ *تنبيه رصيد غير كافٍ للتجديد التلقائي*

مرحبًا *{{customerName}}*،

رصيدك الحالي لا يكفي للتجديد التلقائي لباقتك:
💰 الرصيد الحالي: {{currentBalance}} ر.ي
💵 رسوم التجديد: {{renewalAmount}} ر.ي
⚠️ المبلغ الناقص: {{shortfall}} ر.ي

يرجى شحن الرصيد بحد أدنى {{shortfall}} ر.ي قبل {{expiredDate}} لاستمرار الخدمة.

📞 {{companyPhone}} — _{{companyName}}_`,
    isActive: true,
  },
  {
    id: 'wa-auto-renewal-success',
    name: 'نجاح التجديد التلقائي',
    type: 'auto-renewal-success',
    message: `✅ *تم التجديد التلقائي بنجاح*

مرحبًا *{{customerName}}*،
تم تجديد باقتك تلقائيًا من الرصيد:
• اسم المستخدم: {{username}}
• الباقة: {{profileName}}
• المبلغ: {{amount}}
• الرصيد المتبقي: {{newBalance}}
• صالح حتى: {{expiredDate}}

_{{companyName}}_`,
    isActive: true,
  },
  {
    id: 'wa-account-stopped',
    name: 'إيقاف الخدمة',
    type: 'account-stopped',
    message: `🛑 *إشعار إيقاف الخدمة*

مرحبًا *{{customerName}}*،
تم إيقاف خدمة الإنترنت لحسابك ({{username}}).
لإعادة التفعيل أو الاستفسار تواصل معنا على: {{companyPhone}}
_{{companyName}}_`,
    isActive: true,
  },
  {
    id: 'wa-general-broadcast',
    name: 'رسالة جماعية عامة للمشتركين',
    type: 'general-broadcast',
    message: `📢 *إعلان من {{companyName}}*

مرحبًا *{{customerName}}*،

{{message}}

📞 للتواصل: {{companyPhone}}`,
    isActive: true,
  },
  {
    id: 'wa-promo-offer',
    name: 'العروض والتخفيضات الخاصة',
    type: 'promo-offer',
    message: `🎁 *عرض خاص من {{companyName}}!*

مرحبًا *{{customerName}}*،
{{promoDetails}}

للاستفادة من العرض تواصل معنا عبر: {{companyPhone}}`,
    isActive: true,
  },
  {
    id: 'wa-welcome-message',
    name: 'رسالة ترحيب بالمشترك الجديد',
    type: 'welcome-message',
    message: `👋 *أهلًا بك في {{companyName}}!*

مرحبًا *{{customerName}}*، يسعدنا انضمامك إلينا ونتمنى لك تجربة إنترنت سريعة ومستقرة.
📞 للدعم الفني: {{companyPhone}}`,
    isActive: true,
  },
  {
    id: 'wa-thank-you',
    name: 'رسالة شكر',
    type: 'thank-you',
    message: `🙏 *شكرًا لك {{customerName}}!*

نقدّر ثقتك المستمرة بخدمات *{{companyName}}*.
📞 {{companyPhone}}`,
    isActive: true,
  },
  {
    id: 'wa-account-info',
    name: 'معلومات حساب المشترك',
    type: 'account-info',
    message: `📋 *بيانات حسابك*

مرحبًا *{{customerName}}*،
• معرف المشترك: {{customerId}}
• اسم المستخدم: {{username}}
• الباقة: {{profileName}}
• تاريخ الانتهاء: {{expiredDate}}
• الحالة: {{status}}

_{{companyName}}_ — 📞 {{companyPhone}}`,
    isActive: true,
  },
  {
    id: 'wa-payment-reminder-general',
    name: 'تذكير عام بالدفع',
    type: 'payment-reminder-general',
    message: `🔔 *تذكير بالسداد*

مرحبًا *{{customerName}}*،
نذكرك بسداد الفاتورة المستحقة بقيمة {{amount}} ر.ي قبل {{dueDate}}.
💳 رابط الدفع: {{paymentLink}}
_{{companyName}}_`,
    isActive: true,
  },
  {
    id: 'wa-payment-warning',
    name: 'تحذير تأخر الدفع',
    type: 'payment-warning',
    message: `⚠️ *تنبيه تأخر سداد*

مرحبًا *{{customerName}}*،
لديك فاتورة غير مسددة بقيمة {{amount}} ر.ي. يرجى السداد لتجنب عزل الخدمة.
💳 {{paymentLink}}
📞 {{companyPhone}} — _{{companyName}}_`,
    isActive: true,
  },
  {
    id: 'wa-manual-payment-admin',
    name: 'إشعار الإدارة بدفع يدوي جديد',
    type: 'manual_payment_admin',
    message: `🔔 *طلب مراجعة دفع يدوي جديد*

• المشترك: {{customerName}} ({{username}})
• الفاتورة: {{invoiceNumber}}
• المبلغ: {{amount}} ر.ي
• البنك/المحفظة: {{bankName}}

يرجى مراجعة الطلب من لوحة التحكم.`,
    isActive: true,
  },
  {
    id: 'wa-payment-confirmed',
    name: 'تأكيد استلام الدفع',
    type: 'payment-confirmed',
    message: `✅ *تم تأكيد استلام دفعتك*

مرحبًا *{{customerName}}*،
تم تأكيد سداد الفاتورة {{invoiceNumber}} بمبلغ {{amount}} ر.ي بنجاح.
شكرًا لك! — _{{companyName}}_`,
    isActive: true,
  },
  {
    id: 'wa-outage-notification',
    name: 'إشعار عطل فني',
    type: 'outage_notification',
    message: `⚠️ *إشعار عطل مؤقت في الشبكة*

مرحبًا *{{customerName}}*،
نواجه حاليًا عطلًا فنيًا في منطقتك ({{area}})، ويعمل فريقنا على إصلاحه في أسرع وقت ممكن.
نعتذر عن الإزعاج. — _{{companyName}}_`,
    isActive: true,
  },
  {
    id: 'wa-maintenance-info',
    name: 'إشعار صيانة مجدولة',
    type: 'maintenance-info',
    message: `🛠️ *إشعار صيانة مجدولة*

مرحبًا *{{customerName}}*،
سيتم إجراء أعمال صيانة لتحسين جودة الخدمة في {{maintenanceTime}}.
شكرًا لتفهمك! — _{{companyName}}_`,
    isActive: true,
  },
  {
    id: 'wa-upgrade-notification',
    name: 'إشعار ترقية الباقة',
    type: 'upgrade-notification',
    message: `🚀 *تمت ترقية باقتك بنجاح!*

مرحبًا *{{customerName}}*،
تم تحديث باقتك إلى *{{profileName}}* بنجاح. نتمنى لك تصفحًا سريعًا!
_{{companyName}}_`,
    isActive: true,
  },
  {
    id: 'wa-payment-failure',
    name: 'إشعار فشل عملية الدفع',
    type: 'payment-failure',
    message: `❌ *تعذر إتمام عملية الدفع*

مرحبًا *{{customerName}}*،
لم تكتمل عملية سداد الفاتورة {{invoiceNumber}} ({{amount}} ر.ي).
يرجى المحاولة مجددًا عبر: {{paymentLink}}
📞 {{companyPhone}} — _{{companyName}}_`,
    isActive: true,
  },
  {
    id: 'wa-service-suspension',
    name: 'تنبيه تعليق الخدمة',
    type: 'service-suspension',
    message: `⏸️ *إشعار تعليق الخدمة مؤقتًا*

مرحبًا *{{customerName}}*،
تم تعليق خدمة الإنترنت لحسابك ({{username}}) بسبب الفاتورة غير المسددة: {{amount}} ر.ي.
يرجى السداد لإعادة التفعيل فورًا: {{paymentLink}}
📞 {{companyPhone}} — _{{companyName}}_`,
    isActive: true,
  },
];

export async function seedWhatsAppTemplates(force = false, tx: Prisma.TransactionClient = prisma) {
  console.log(`🌱 Seeding WhatsApp templates...`);

  for (const template of whatsappTemplates) {
    await tx.whatsapp_templates.upsert({
      where: { type: template.type },
      create: template,
      update: !force ? {} : { name: template.name, message: template.message, isActive: template.isActive },
    });
    console.log(`   ✅ Template: ${template.name}`);
  }
}

if (require.main === module) {
  const force = process.argv.includes('--force');
  seedWhatsAppTemplates(force)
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
