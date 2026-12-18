import { PrismaClient, type Prisma } from '@prisma/client';

const prisma = new PrismaClient();

function rtlEmail(title: string, heading: string, bodyHtml: string, accent = '#800020'): string {
  return `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><title>${title}</title></head>
<body style="margin:0;padding:0;font-family:Arial,sans-serif;background-color:#f4f4f4;direction:rtl;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f4f4;padding:20px;">
    <tr><td align="center">
      <table width="600" cellpadding="0" cellspacing="0" style="background-color:#ffffff;border-radius:8px;overflow:hidden;box-shadow:0 2px 6px rgba(0,0,0,0.08);">
        <tr><td style="background:linear-gradient(135deg,${accent} 0%,#580018 100%);padding:28px;text-align:center;">
          <h1 style="color:#ffffff;margin:0;font-size:24px;">${heading}</h1>
          <p style="color:#ffffff;margin:8px 0 0;opacity:0.9;">{{companyName}}</p>
        </td></tr>
        <tr><td style="padding:32px;text-align:right;color:#333333;font-size:15px;line-height:1.7;">
          ${bodyHtml}
        </td></tr>
        <tr><td style="background-color:#f8f9fa;padding:18px;text-align:center;border-top:1px solid #e9ecef;font-size:12px;color:#666666;">
          <strong>{{companyName}}</strong> — 📞 {{companyPhone}}
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

export const emailTemplates = [
  {
    type: 'registration-confirmation',
    name: 'تأكيد استلام التسجيل',
    subject: 'تأكيد استلام طلب التسجيل - {{companyName}}',
    htmlBody: rtlEmail('تأكيد التسجيل', '🎉 تم استلام طلب التسجيل', '<p>مرحبًا <strong>{{customerName}}</strong>،</p><p>شكرًا لتسجيلك في {{companyName}}. الباقة المختارة: <strong>{{profileName}}</strong> — العنوان: {{address}}. سيتواصل معك فريقنا قريبًا.</p>'),
    isActive: true,
  },
  {
    type: 'registration-approval',
    name: 'الموافقة على التسجيل',
    subject: 'تمت الموافقة على تسجيلك - {{companyName}}',
    htmlBody: rtlEmail('الموافقة على التسجيل', '✅ تمت الموافقة على طلبك', '<p>مرحبًا <strong>{{customerName}}</strong>،</p><p>تمت الموافقة على اشتراكك. معرف المشترك: <strong>{{customerId}}</strong>، اسم المستخدم: <strong>{{username}}</strong>، الباقة: <strong>{{profileName}}</strong>، رسوم التركيب: <strong>{{installationFee}} ر.ي</strong>.</p>'),
    isActive: true,
  },
  {
    type: 'manual-payment-approval',
    name: 'اعتماد الدفع اليدوي',
    subject: '✅ تم اعتماد الدفع اليدوي - {{invoiceNumber}}',
    htmlBody: rtlEmail('اعتماد الدفع اليدوي', '✅ تم اعتماد دفعتك', '<p>مرحبًا <strong>{{customerName}}</strong>،</p><p>تم اعتماد دفعتك للفاتورة <strong>{{invoiceNumber}}</strong> بمبلغ <strong>{{amount}} ر.ي</strong>. حسابك نشط حتى <strong>{{expiredDate}}</strong>.</p>', '#059669'),
    isActive: true,
  },
  {
    type: 'manual-payment-rejection',
    name: 'رفض الدفع اليدوي',
    subject: '❌ تعذر اعتماد الدفع اليدوي - {{invoiceNumber}}',
    htmlBody: rtlEmail('رفض الدفع اليدوي', '❌ تعذر اعتماد الدفع', '<p>مرحبًا <strong>{{customerName}}</strong>،</p><p>تعذر اعتماد دفعتك للفاتورة <strong>{{invoiceNumber}}</strong> ({{amount}} ر.ي). السبب: <strong>{{rejectionReason}}</strong>.</p><p><a href="{{paymentLink}}" style="color:#800020;font-weight:bold;">إعادة رفع الإيصال</a></p>', '#dc2626'),
    isActive: true,
  },
  {
    type: 'general-broadcast',
    name: 'رسالة جماعية عامة للمشتركين',
    subject: 'إعلان من {{companyName}}',
    htmlBody: rtlEmail('إعلان عام', '📢 إعلان هام', '<p>مرحبًا <strong>{{customerName}}</strong>،</p><p>{{message}}</p>'),
    isActive: true,
  },
  {
    type: 'promo-offer',
    name: 'العروض والتخفيضات الخاصة',
    subject: '🎁 عرض خاص لك من {{companyName}}',
    htmlBody: rtlEmail('عرض خاص', '🎁 عرض خاص للمشتركين', '<p>مرحبًا <strong>{{customerName}}</strong>،</p><p>{{promoDetails}}</p>'),
    isActive: true,
  },
  {
    type: 'welcome-message',
    name: 'رسالة ترحيب بالمشترك الجديد',
    subject: 'مرحبًا بك في {{companyName}}',
    htmlBody: rtlEmail('ترحيب', '👋 مرحبًا بك معنا', '<p>مرحبًا <strong>{{customerName}}</strong>،</p><p>يسعدنا انضمامك إلى {{companyName}} ونتمنى لك تجربة إنترنت مميزة.</p>'),
    isActive: true,
  },
  {
    type: 'thank-you',
    name: 'رسالة شكر',
    subject: 'شكرًا لتعاملك مع {{companyName}}',
    htmlBody: rtlEmail('شكر وتقدير', '🙏 شكرًا لثقتك بنا', '<p>مرحبًا <strong>{{customerName}}</strong>،</p><p>نشكرك على ثقتك المستمرة بخدمات {{companyName}}.</p>'),
    isActive: true,
  },
  {
    type: 'account-info',
    name: 'معلومات حساب المشترك',
    subject: 'بيانات حسابك - {{companyName}}',
    htmlBody: rtlEmail('معلومات الحساب', '📋 بيانات حسابك', '<p>مرحبًا <strong>{{customerName}}</strong>،</p><p>معرف المشترك: <strong>{{customerId}}</strong><br>اسم المستخدم: <strong>{{username}}</strong><br>الباقة: <strong>{{profileName}}</strong><br>تاريخ الانتهاء: <strong>{{expiredDate}}</strong></p>'),
    isActive: true,
  },
  {
    type: 'payment-reminder-general',
    name: 'تذكير عام بالدفع',
    subject: '🔔 تذكير بسداد الفاتورة - {{companyName}}',
    htmlBody: rtlEmail('تذكير بالدفع', '🔔 تذكير بسداد الفاتورة', '<p>مرحبًا <strong>{{customerName}}</strong>،</p><p>نذكرك بسداد المبلغ المستحق <strong>{{amount}} ر.ي</strong> قبل تاريخ <strong>{{dueDate}}</strong>.</p><p><a href="{{paymentLink}}" style="color:#800020;font-weight:bold;">سداد الفاتورة الآن</a></p>', '#d97706'),
    isActive: true,
  },
  {
    type: 'payment-warning',
    name: 'تحذير تأخر الدفع',
    subject: '⚠️ تنبيه فاتورة مستحقة - {{companyName}}',
    htmlBody: rtlEmail('تنبيه تأخر الدفع', '⚠️ فاتورة متأخرة السداد', '<p>مرحبًا <strong>{{customerName}}</strong>،</p><p>لديك فاتورة غير مسددة بقيمة <strong>{{amount}} ر.ي</strong>. يرجى السداد لتفادي عزل الخدمة.</p><p><a href="{{paymentLink}}" style="color:#800020;font-weight:bold;">سداد الآن</a></p>', '#dc2626'),
    isActive: true,
  },
  {
    type: 'manual_payment_admin',
    name: 'إشعار الإدارة بدفع يدوي جديد',
    subject: '🔔 طلب مراجعة دفع يدوي جديد - {{invoiceNumber}}',
    htmlBody: rtlEmail('دفع يدوي جديد', '🔔 طلب دفع يدوي بانتظار المراجعة', '<p>المشترك: <strong>{{customerName}}</strong> ({{username}})<br>الفاتورة: <strong>{{invoiceNumber}}</strong><br>المبلغ: <strong>{{amount}} ر.ي</strong></p>'),
    isActive: true,
  },
  {
    type: 'payment_receipt',
    name: 'إيصال الدفع',
    subject: '🧾 إيصال سداد الفاتورة {{invoiceNumber}}',
    htmlBody: rtlEmail('إيصال الدفع', '🧾 إيصال سداد معتمد', '<p>مرحبًا <strong>{{customerName}}</strong>،</p><p>تم استلام سداد الفاتورة <strong>{{invoiceNumber}}</strong> بمبلغ <strong>{{amount}} ر.ي</strong> بتاريخ {{paidAt}}.</p>', '#059669'),
    isActive: true,
  },
  {
    type: 'payment-confirmed',
    name: 'تأكيد استلام الدفع',
    subject: '✅ تم تأكيد استلام دفعتك - {{invoiceNumber}}',
    htmlBody: rtlEmail('تأكيد الدفع', '✅ تم تأكيد الدفع', '<p>مرحبًا <strong>{{customerName}}</strong>،</p><p>تم تأكيد سداد الفاتورة <strong>{{invoiceNumber}}</strong> بمبلغ <strong>{{amount}} ر.ي</strong>.</p>', '#059669'),
    isActive: true,
  },
  {
    type: 'voucher-purchase-success',
    name: 'نجاح شراء الكرت الإلكتروني',
    subject: '🎫 تم إصدار كرت الإنترنت بنجاح - {{companyName}}',
    htmlBody: rtlEmail('شراء كرت إنترنت', '🎫 تم إصدار الكرت بنجاح', '<p>مرحبًا <strong>{{customerName}}</strong>،</p><p>رقم الطلب: <strong>{{orderNumber}}</strong><br>الباقة: <strong>{{profileName}}</strong><br>الرموز: <strong>{{voucherCodes}}</strong><br>المبلغ: <strong>{{amount}} ر.ي</strong></p>'),
    isActive: true,
  },
  {
    type: 'maintenance-info',
    name: 'إشعار صيانة مجدولة',
    subject: '🛠️ إشعار صيانة مجدولة - {{companyName}}',
    htmlBody: rtlEmail('صيانة مجدولة', '🛠️ إشعار صيانة مجدولة', '<p>مرحبًا <strong>{{customerName}}</strong>،</p><p>ستُجرى أعمال صيانة لتحسين الخدمة في <strong>{{maintenanceTime}}</strong>. نشكرك على تفهمك.</p>'),
    isActive: true,
  },
  {
    type: 'outage_notification',
    name: 'إشعار عطل فني',
    subject: '⚠️ إشعار عطل مؤقت في الشبكة - {{companyName}}',
    htmlBody: rtlEmail('إشعار عطل', '⚠️ إشعار عطل فني مؤقت', '<p>مرحبًا <strong>{{customerName}}</strong>،</p><p>نواجه حاليًا عطلًا مؤقتًا في منطقتك ({{area}}) ويعمل فريقنا على إعادة الخدمة بأسرع وقت.</p>', '#d97706'),
    isActive: true,
  },
  {
    type: 'upgrade-notification',
    name: 'إشعار ترقية الباقة',
    subject: '🚀 تمت ترقية باقتك - {{companyName}}',
    htmlBody: rtlEmail('ترقية الباقة', '🚀 تمت ترقية باقتك بنجاح', '<p>مرحبًا <strong>{{customerName}}</strong>،</p><p>تمت ترقية اشتراكك إلى باقة <strong>{{profileName}}</strong> بنجاح.</p>', '#059669'),
    isActive: true,
  },
  {
    type: 'payment-confirmation',
    name: 'تأكيد سداد الفاتورة',
    subject: '✅ تأكيد سداد الفاتورة {{invoiceNumber}}',
    htmlBody: rtlEmail('تأكيد سداد الفاتورة', '✅ تم سداد الفاتورة بنجاح', '<p>مرحبًا <strong>{{customerName}}</strong>،</p><p>تم سداد الفاتورة <strong>{{invoiceNumber}}</strong> بمبلغ <strong>{{amount}} ر.ي</strong> بنجاح.</p>', '#059669'),
    isActive: true,
  },
  {
    type: 'payment-success',
    name: 'نجاح السداد',
    subject: '✅ تم السداد وتجديد الاشتراك - {{companyName}}',
    htmlBody: rtlEmail('نجاح السداد', '✅ تم السداد بنجاح', '<p>مرحبًا <strong>{{customerName}}</strong>،</p><p>تم استلام دفعتك للفاتورة <strong>{{invoiceNumber}}</strong> بمبلغ <strong>{{amount}} ر.ي</strong> وتجديد اشتراكك حتى <strong>{{expiredAt}}</strong>.</p>', '#059669'),
    isActive: true,
  },
  {
    type: 'account-stopped',
    name: 'إيقاف الخدمة',
    subject: '🛑 إشعار إيقاف الخدمة - {{companyName}}',
    htmlBody: rtlEmail('إيقاف الخدمة', '🛑 تم إيقاف الخدمة', '<p>مرحبًا <strong>{{customerName}}</strong>،</p><p>تم إيقاف خدمة الإنترنت لحسابك (<strong>{{username}}</strong>). لإعادة التفعيل تواصل معنا على {{companyPhone}}.</p>', '#dc2626'),
    isActive: true,
  },
];

export async function seedEmailTemplates(force = false, tx: Prisma.TransactionClient = prisma) {
  console.log(`🌱 Seeding Email templates...`);

  for (const template of emailTemplates) {
    await tx.emailTemplate.upsert({
      where: { type: template.type },
      create: {
        id: `template-${template.type}`,
        ...template,
      },
      update: !force ? {} : { name: template.name, subject: template.subject, htmlBody: template.htmlBody, isActive: template.isActive },
    });
    console.log(`   ✅ Template: ${template.name}`);
  }
}

if (require.main === module) {
  const force = process.argv.includes('--force');
  seedEmailTemplates(force)
    .then(() => {
      console.log('✅ Email templates seeded successfully!');
      prisma.$disconnect();
    })
    .catch((error) => {
      console.error('❌ Error seeding email templates:', error);
      prisma.$disconnect();
      process.exit(1);
    });
}
