import { NextRequest, NextResponse } from 'next/server';
import { WA_VOUCHER_PAYMENT_LINK, WA_VOUCHER_PURCHASE_SUCCESS } from '@/server/services/notifications/voucher-order-templates';
import { prisma } from '@/server/db/client';
import { requireAnyPermission, requirePermission } from '@/server/middleware/api-auth';

// Default templates (includes both broadcast and notification templates)
const defaultTemplates = [
  {
    name: 'رمز التحقق للدخول (تلقائي)',
    type: 'otp-login',
    message: `رمز التحقق الخاص بك (OTP): {{otpCode}}

صالح لمدة {{expiryMinutes}} دقيقة.
لا تشارك هذا الرمز مع أي شخص.

- {{companyName}}`,
  },
  // === NOTIFICATION TEMPLATES (Auto-sent, with invoice variables) ===
  {
    name: 'تذكير بالفاتورة (تلقائي)',
    type: 'invoice-reminder',
    message: `📅 *تذكير بفاتورة الإنترنت*

مرحبًا *{{customerName}}*،

نود تذكيركم بأن فاتورة الإنترنت الخاصة بكم قد اقترب موعد استحقاقها.

📋 *تفاصيل الفاتورة:*
━━━━━━━━━━━━━━━━━━
📄 رقم الفاتورة: *{{invoiceNumber}}*
👤 اسم المستخدم: {{username}}
💰 المبلغ: *{{amount}}*
📆 تاريخ الاستحقاق: *{{dueDate}}*
⏰ الوقت المتبقي: *{{daysRemaining}} يوم*
━━━━━━━━━━━━━━━━━━

💳 *ادفع الآن:*
{{paymentLink}}

⚠️ *مهم:*
السداد في الموعد يضمن استمرار خدمتك دون انقطاع.

📞 للمساعدة تواصل معنا: {{companyPhone}}

شكرًا لكم،
{{companyName}} 🙏`,
  },
  {
    name: 'فاتورة متأخرة (تلقائي)',
    type: 'invoice-overdue',
    message: `🚨 *فاتورة متأخرة عن السداد*

مرحبًا *{{customerName}}*،

فاتورة الإنترنت الخاصة بكم قد *تجاوزت* تاريخ الاستحقاق!

📋 *تفاصيل الفاتورة:*
━━━━━━━━━━━━━━━━━━
📄 رقم الفاتورة: *{{invoiceNumber}}*
👤 اسم المستخدم: {{username}}
💰 المبلغ: *{{amount}}*
📆 تاريخ الاستحقاق: *{{dueDate}}*
⚠️ مدة التأخير: *{{daysOverdue}} يوم*
━━━━━━━━━━━━━━━━━━

⛔ *تنبيه:*
تم أو سيتم إيقاف خدمة الإنترنت مؤقتًا بسبب تأخر السداد.

💳 *ادفع الآن لإعادة تفعيل الخدمة:*
{{paymentLink}}

📞 تواصل معنا فورًا: {{companyPhone}}

{{companyName}}`,
  },
  {
    name: 'الموافقة على التسجيل (تلقائي)',
    type: 'registration-approval',
    message: `🎉 *تمت الموافقة على تسجيلك!*

مرحبًا *{{customerName}}*،

تهانينا! تمت الموافقة على طلب اشتراك الإنترنت الخاص بك.

📋 *تفاصيل حساب PPPoE:*
━━━━━━━━━━━━━━━━━━
👤 اسم المستخدم: *{{username}}*
🔐 كلمة المرور: *{{password}}*
📦 الباقة: *{{profileName}}*
💰 رسوم التركيب: *{{installationFee}} ر.ي*
━━━━━━━━━━━━━━━━━━

🚀 سيتم تفعيل الإنترنت بعد:
1. استلام رسوم التركيب
2. إتمام فريق الفنيين لعملية التركيب

📞 تواصل معنا: {{companyPhone}}

شكرًا لانضمامكم إلينا!
{{companyName}} 🙏`,
  },
  {
    name: 'تم استلام الدفعة (تلقائي)',
    type: 'payment-success',
    message: `✅ *تم السداد بنجاح!*

مرحبًا *{{customerName}}*،

تم استلام دفعة الفاتورة {{invoiceNumber}} بمبلغ *{{amount}}*.

🎉 *خدمة الإنترنت لديك مفعّلة الآن!*

📋 *تفاصيل الحساب:*
━━━━━━━━━━━━━━━━━━
👤 اسم المستخدم: *{{username}}*
🔐 كلمة المرور: *{{password}}*
📦 الباقة: *{{profileName}}*
━━━━━━━━━━━━━━━━━━

🚀 يمكنك الاتصال الآن!

📞 للمساعدة تواصل معنا: {{companyPhone}}

شكرًا لكم،
{{companyName}} 🙏`,
  },
  {
    name: 'فاتورة التركيب (تلقائي)',
    type: 'installation-invoice',
    message: `📄 *فاتورة تركيب الإنترنت*

مرحبًا *{{customerName}}*،

فيما يلي تفاصيل فاتورة رسوم تركيب الإنترنت الخاصة بك.

📋 *تفاصيل الفاتورة:*
━━━━━━━━━━━━━━━━━━
📄 رقم الفاتورة: *{{invoiceNumber}}*
💰 المبلغ: *{{amount}}*
📆 تاريخ الاستحقاق: *{{dueDate}}*
━━━━━━━━━━━━━━━━━━

💳 *ادفع الآن:*
{{paymentLink}}

⚠️ *مهم:*
سيتم تفعيل الإنترنت بعد استلام الدفعة وإتمام التركيب.

📞 للمساعدة تواصل معنا: {{companyPhone}}

شكرًا لكم،
{{companyName}} 🙏`,
  },
  {
    name: 'رابط دفع الكرت (تلقائي)',
    type: 'voucher-payment-link',
    message: WA_VOUCHER_PAYMENT_LINK,
  },
  {
    name: 'نجاح شراء الكرت (تلقائي)',
    type: 'voucher-purchase-success',
    message: WA_VOUCHER_PURCHASE_SUCCESS,
  },

  // === BROADCAST TEMPLATES (Manual send, no invoice variables) ===
  {
    name: 'إنشاء مشترك يدويًا من الإدارة',
    type: 'admin-create-user',
    message: `🎉 *تم إنشاء حساب الإنترنت الخاص بك!*

مرحبًا *{{customerName}}*،

قامت الإدارة بإنشاء حساب الإنترنت الخاص بك.

📋 *تفاصيل حساب PPPoE:*
━━━━━━━━━━━━━━━━━━
👤 اسم المستخدم: *{{username}}*
🔐 كلمة المرور: [تُرسل بشكل منفصل]
📦 الباقة: *{{profileName}}*
💰 الاشتراك الشهري: *{{price}}*
━━━━━━━━━━━━━━━━━━

🚀 *الحالة:* نشط
يمكنك استخدام الإنترنت الآن!

💡 *نصائح:*
- احتفظ باسم المستخدم وكلمة المرور
- يتصل اشتراك PPPoE تلقائيًا
- تصدر الفاتورة الشهرية تلقائيًا كل شهر

📞 للمساعدة تواصل معنا: {{companyPhone}}

شكرًا لاستخدامك {{companyName}}! 🙏`,
  },
  {
    name: 'رسالة عامة للمشتركين',
    type: 'general-broadcast',
    message: `مرحبًا *{{customerName}}*،

نود إعلامكم بخصوص...

📋 *المعلومات:*
━━━━━━━━━━━━━━━━━━
[اكتب رسالتك هنا]
━━━━━━━━━━━━━━━━━━

💡 *تفاصيل حسابك:*
👤 اسم المستخدم: {{username}}
📦 الباقة: {{profileName}}
💰 الاشتراك: {{price}}

📞 للمساعدة تواصل معنا: {{companyPhone}}

شكرًا لكم،
{{companyName}} 🙏`,
  },
  {
    name: 'تذكير عام بالسداد',
    type: 'payment-reminder-general',
    message: `📅 *تذكير بالسداد*

مرحبًا *{{customerName}}*،

نذكّركم بالمبادرة بسداد فاتورة اشتراك الإنترنت الشهرية.

📋 *تفاصيل الحساب:*
━━━━━━━━━━━━━━━━━━
👤 اسم المستخدم: *{{username}}*
📦 الباقة: *{{profileName}}*
💰 الاشتراك الشهري: *{{price}}*
━━━━━━━━━━━━━━━━━━

📌 يرجى التواصل مع الإدارة للحصول على رابط الدفع أو إجراء التحويل اليدوي.

💳 *طريقة الدفع:*
تواصل على {{companyPhone}} لبيانات الحساب أو رابط الدفع الإلكتروني.

⚠️ *مهم:*
السداد في الموعد يضمن استمرار خدمتك دون انقطاع.

📞 للتواصل: {{companyPhone}}

شكرًا لثقتكم بنا! 🙏
{{companyName}}`,
  },
  {
    name: 'معلومات حساب المشترك',
    type: 'account-info',
    message: `📋 *معلومات حساب الإنترنت*

مرحبًا *{{customerName}}*،

فيما يلي بيانات حساب الإنترنت الخاص بك:

━━━━━━━━━━━━━━━━━━
👤 الاسم: {{customerName}}
🔐 اسم المستخدم: {{username}}
📦 الباقة: {{profileName}}
💰 الاشتراك: {{price}}/شهريًا
📍 العنوان: {{address}}
📞 رقم الهاتف: {{phone}}
✉️ البريد الإلكتروني: {{email}}
━━━━━━━━━━━━━━━━━━

💡 *نصائح:*
- احتفظ بهذه البيانات في مكان آمن
- تواصل معنا عند أي تعديل في بياناتك
- احرص على السداد في الموعد

📞 خدمة العملاء: {{companyPhone}}

شكرًا لكم،
{{companyName}} 🙏`,
  },
  {
    name: 'رسالة شكر',
    type: 'thank-you',
    message: `🙏 *شكرًا لكم*

مرحبًا *{{customerName}}*،

نشكركم على ثقتكم بـ {{companyName}} كمزود لخدمة الإنترنت لديكم.

📋 *حسابك:*
👤 اسم المستخدم: {{username}}
📦 الباقة: {{profileName}}

نلتزم دائمًا بتقديم أفضل خدمة لكم.

📞 للمساعدة تواصل معنا: {{companyPhone}}

مع تحيات،
فريق {{companyName}} 🌐`,
  },
  {
    name: 'تنبيه بتأخر السداد',
    type: 'payment-warning',
    message: `⚠️ *تنبيه بالسداد*

مرحبًا *{{customerName}}*،

نلاحظ أن دفعة اشتراك الإنترنت الخاصة بك لم تصلنا بعد.

📋 *تفاصيل الحساب:*
👤 اسم المستخدم: {{username}}
📦 الباقة: {{profileName}}
💰 المبلغ المستحق: {{price}}

⏰ يرجى السداد في أقرب وقت لتجنب إيقاف الخدمة.

📞 تواصل معنا: {{companyPhone}}

شكرًا لكم،
{{companyName}}`,
  },
  {
    name: 'تأكيد استلام الدفعة',
    type: 'payment-confirmed',
    message: `✅ *تم استلام الدفعة*

مرحبًا *{{customerName}}*،

تم استلام دفعتك بنجاح! 🎉

📋 *تفاصيل الحساب:*
👤 اسم المستخدم: {{username}}
📦 الباقة: {{profileName}}
💰 المبلغ: {{price}}

🚀 خدمة الإنترنت لديك نشطة وجاهزة للاستخدام!

📞 للمساعدة تواصل معنا: {{companyPhone}}

شكرًا لثقتكم،
{{companyName}} 🙏`,
  },
  {
    name: 'ترحيب بالمشتركين الجدد',
    type: 'welcome-message',
    message: `🎉 *مرحبًا بك!*

مرحبًا *{{customerName}}*،

أهلًا بك في عائلة {{companyName}}!

📋 *حساب الإنترنت الخاص بك:*
━━━━━━━━━━━━━━━━━━
👤 اسم المستخدم: {{username}}
📦 الباقة: {{profileName}}
💰 الاشتراك: {{price}}/شهريًا
━━━━━━━━━━━━━━━━━━

🚀 نتمنى لك إنترنت سريعًا ومستقرًا!

💡 *في حال وجود أي استفسار:*
📞 الهاتف: {{companyPhone}}
📍 العنوان: {{companyAddress}}

تصفحًا ممتعًا! 🌐
{{companyName}}`,
  },
  {
    name: 'عروض وتخفيضات خاصة',
    type: 'promo-offer',
    message: `🎁 *عرض خاص!*

مرحبًا *{{customerName}}*،

لدينا عرض مميز خصيصًا لك!

━━━━━━━━━━━━━━━━━━
[اكتب تفاصيل العرض هنا]
━━━━━━━━━━━━━━━━━━

📋 *حسابك الحالي:*
👤 اسم المستخدم: {{username}}
📦 الباقة: {{profileName}}
💰 الاشتراك: {{price}}

📞 لمزيد من التفاصيل: {{companyPhone}}

لا تفوّت هذه الفرصة!
{{companyName}} 🎉`,
  },
  {
    name: 'إشعار صيانة مجدولة',
    type: 'maintenance-info',
    message: `🔧 *إشعار صيانة مجدولة*

مرحبًا *{{customerName}}*،

سنقوم بإجراء صيانة للشبكة لتحسين جودة الخدمة.

⏰ *الموعد:*
[اكتب تاريخ ووقت الصيانة]

📋 *ما تحتاج معرفته:*
- ستتوقف الخدمة مؤقتًا أثناء الصيانة
- المدة المتوقعة للصيانة حوالي [المدة]
- ستعود الخدمة لوضعها الطبيعي فور الانتهاء

نعتذر عن أي إزعاج.

📞 للاستفسار: {{companyPhone}}

شكرًا لتفهمكم،
{{companyName}} 🙏`,
  },
  {
    name: 'إشعار ترقية الباقة',
    type: 'upgrade-notification',
    message: `⬆️ *ترقية باقة الإنترنت*

مرحبًا *{{customerName}}*،

ارتقِ بسرعة الإنترنت لديك!

📋 *الباقة الحالية:*
📦 {{profileName}}
💰 {{price}}

🚀 *الباقات المتاحة:*
[اكتب قائمة الباقات المتاحة للترقية]

📞 للتواصل والترقية: {{companyPhone}}

استمتع بإنترنت أسرع!
{{companyName}} 🌐`,
  },
  {
    name: 'إشعار عطل فني',
    type: 'maintenance-outage',
    message: `⚠️ *إشعار عطل في الشبكة*

مرحبًا *{{customerName}}*،

نود إعلامكم بوجود عطل فني حاليًا في الشبكة ضمن منطقتكم.

🔧 *الحالة:* جاري العمل على الإصلاح

يعمل فريقنا الفني بأقصى سرعة لمعالجة العطل في أقرب وقت ممكن. نعتذر عن أي إزعاج.

📌 *التحديثات:*
سنبلغكم فور عودة الخدمة إلى وضعها الطبيعي.

📞 للمساعدة تواصل معنا: {{companyPhone}}

شكرًا لتفهمكم.
{{companyName}} 🙏`,
  },
  {
    name: 'تمت الصيانة بنجاح',
    type: 'maintenance-resolved',
    message: `✅ *اكتمل الإصلاح - عادت الخدمة لوضعها الطبيعي*

مرحبًا *{{customerName}}*،

خبر سار! تم إصلاح العطل في منطقتكم وعادت خدمة الإنترنت للعمل بشكل طبيعي.

━━━━━━━━━━━━━━━━━━
🎉 *الحالة:* طبيعي
🚀 *الإنترنت:* نشط
⏰ *التحديث:* الآن
━━━━━━━━━━━━━━━━━━

💡 *التفاصيل:*
{{description}}

📋 *حسابك:*
👤 اسم المستخدم: {{username}}

شكرًا لصبركم وتفهمكم أثناء أعمال الصيانة، ونعتذر عن أي إزعاج.

إذا استمرت أي مشكلة يرجى:
1. إعادة تشغيل جهاز الراوتر
2. إعادة الاتصال بالإنترنت
3. التواصل معنا في حال استمرار المشكلة

📞 خدمة العملاء: {{companyPhone}}

تصفحًا ممتعًا مجددًا! 🌐
{{companyName}} 🙏`,
  },
];

// GET - List all templates (auto-seed if empty or missing)
export async function GET() {
  try {
    // Reading templates is part of sending (Kirim WhatsApp picks one);
    // changing them still needs whatsapp.templates.
    const authCheck = await requireAnyPermission(['whatsapp.templates', 'whatsapp.send']);
    if (!authCheck.authorized) return authCheck.response;

    let templates = await prisma.whatsapp_templates.findMany({
      orderBy: { createdAt: 'asc' },
    });

    // Auto-seed default templates if none exist
    if (templates.length === 0) {
      console.log('[Templates] No templates found, creating defaults...');
      
      for (const defaultTemplate of defaultTemplates) {
        await prisma.whatsapp_templates.create({
          data: {
            id: crypto.randomUUID(),
            name: defaultTemplate.name,
            type: defaultTemplate.type,
            message: defaultTemplate.message,
            isActive: true,
          },
        });
      }
      
      templates = await prisma.whatsapp_templates.findMany({
        orderBy: { createdAt: 'asc' },
      });
      
      console.log(`[Templates] ✅ Created ${templates.length} default templates`);
    } else {
      const existingTypes = templates.map(t => t.type);
      const missingTemplates = defaultTemplates.filter(dt => !existingTypes.includes(dt.type));
      
      if (missingTemplates.length > 0) {
        console.log(`[Templates] Adding ${missingTemplates.length} missing templates...`);
        
        for (const missingTemplate of missingTemplates) {
          await prisma.whatsapp_templates.create({
            data: {
              id: crypto.randomUUID(),
              name: missingTemplate.name,
              type: missingTemplate.type,
              message: missingTemplate.message,
              isActive: true,
            },
          });
        }
        
        templates = await prisma.whatsapp_templates.findMany({
          orderBy: { createdAt: 'asc' },
        });
        
        console.log(`[Templates] ✅ Added missing templates: ${missingTemplates.map(t => t.type).join(', ')}`);
      }
    }

    return NextResponse.json({
      success: true,
      data: templates,
    });
  } catch (error: any) {
    console.error('Get templates error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to fetch templates' },
      { status: 500 }
    );
  }
}

// POST - Create new template
export async function POST(request: NextRequest) {
  try {
    const authCheck = await requirePermission('whatsapp.templates');
    if (!authCheck.authorized) return authCheck.response;

    const body = await request.json();
    const { name, type, message, isActive } = body;

    if (!name || !type || !message) {
      return NextResponse.json(
        { success: false, error: 'Name, type, and message are required' },
        { status: 400 }
      );
    }

    const template = await prisma.whatsapp_templates.create({
      data: {
        id: crypto.randomUUID(),
        name,
        type,
        message,
        isActive: isActive !== undefined ? isActive : true,
      },
    });

    return NextResponse.json({
      success: true,
      data: template,
    });
  } catch (error: any) {
    console.error('Create template error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to create template' },
      { status: 500 }
    );
  }
}
