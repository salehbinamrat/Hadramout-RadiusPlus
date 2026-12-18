import { NextRequest, NextResponse } from 'next/server';
import { EMAIL_VOUCHER_PAYMENT_LINK, EMAIL_VOUCHER_PURCHASE } from '@/server/services/notifications/voucher-order-templates';
import { prisma } from '@/server/db/client';
import { requirePermission } from '@/server/middleware/api-auth';

// Default email templates with HTML
const defaultTemplates = [
  {
    name: 'الموافقة على التسجيل',
    type: 'registration-approval',
    subject: '🎉 مرحبًا {{customerName}} - تمت الموافقة على حسابك!',
    htmlBody: `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<body style="margin:0;padding:24px;font-family:Cairo,Tahoma,Arial,sans-serif;background:#f4f4f6;color:#1f2937;direction:rtl;">
  <div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb;">
    <div style="background:linear-gradient(135deg,#800020,#580018);padding:24px;text-align:center;color:#ffffff;">
      <h1 style="margin:0;font-size:22px;">🎉 تمت الموافقة على تسجيلك!</h1>
    </div>
    <div style="padding:24px;line-height:1.8;">
      <p>مرحبًا <strong>{{customerName}}</strong>،</p>
      <p>تهانينا! تمت الموافقة على طلب اشتراك الإنترنت الخاص بك. فيما يلي بيانات حسابك:</p>
      <table style="width:100%;border-collapse:collapse;margin:16px 0;background:#fafafa;border-radius:8px;">
        <tr><td style="padding:10px;border-bottom:1px solid #eee;"><strong>اسم المستخدم:</strong></td><td style="padding:10px;border-bottom:1px solid #eee;direction:ltr;text-align:left;">{{username}}</td></tr>
        <tr><td style="padding:10px;border-bottom:1px solid #eee;"><strong>كلمة المرور:</strong></td><td style="padding:10px;border-bottom:1px solid #eee;direction:ltr;text-align:left;">{{password}}</td></tr>
        <tr><td style="padding:10px;border-bottom:1px solid #eee;"><strong>الباقة:</strong></td><td style="padding:10px;border-bottom:1px solid #eee;">{{profileName}}</td></tr>
        <tr><td style="padding:10px;"><strong>رسوم التركيب:</strong></td><td style="padding:10px;">{{installationFee}}</td></tr>
      </table>
      <p>للاستفسار تواصل معنا على: {{companyPhone}}</p>
      <p style="margin-top:20px;">شكرًا لانضمامك إلى <strong>{{companyName}}</strong>.</p>
    </div>
  </div>
</body>
</html>`,
  },
  {
    name: 'إنشاء مشترك يدويًا من الإدارة',
    type: 'admin-create-user',
    subject: '👤 تم إنشاء حساب جديد - {{username}}',
    htmlBody: `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<body style="margin:0;padding:24px;font-family:Cairo,Tahoma,Arial,sans-serif;background:#f4f4f6;color:#1f2937;direction:rtl;">
  <div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb;">
    <div style="background:linear-gradient(135deg,#800020,#580018);padding:24px;text-align:center;color:#ffffff;">
      <h1 style="margin:0;font-size:22px;">👤 تم إنشاء حساب الإنترنت الخاص بك</h1>
    </div>
    <div style="padding:24px;line-height:1.8;">
      <p>مرحبًا <strong>{{customerName}}</strong>،</p>
      <p>قامت الإدارة بإنشاء حساب PPPoE الخاص بك وهو نشط وجاهز للاستخدام:</p>
      <table style="width:100%;border-collapse:collapse;margin:16px 0;background:#fafafa;border-radius:8px;">
        <tr><td style="padding:10px;border-bottom:1px solid #eee;"><strong>اسم المستخدم:</strong></td><td style="padding:10px;border-bottom:1px solid #eee;direction:ltr;text-align:left;">{{username}}</td></tr>
        <tr><td style="padding:10px;border-bottom:1px solid #eee;"><strong>كلمة المرور:</strong></td><td style="padding:10px;border-bottom:1px solid #eee;direction:ltr;text-align:left;">{{password}}</td></tr>
        <tr><td style="padding:10px;border-bottom:1px solid #eee;"><strong>الباقة:</strong></td><td style="padding:10px;border-bottom:1px solid #eee;">{{profileName}}</td></tr>
        <tr><td style="padding:10px;"><strong>الاشتراك الشهري:</strong></td><td style="padding:10px;">{{price}}</td></tr>
      </table>
      <p>للمساعدة تواصل معنا: {{companyPhone}}</p>
      <p>مع تحيات <strong>{{companyName}}</strong>.</p>
    </div>
  </div>
</body>
</html>`,
  },
  {
    name: 'فاتورة التركيب',
    type: 'installation-invoice',
    subject: '🔧 فاتورة التركيب - {{invoiceNumber}}',
    htmlBody: `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<body style="margin:0;padding:24px;font-family:Cairo,Tahoma,Arial,sans-serif;background:#f4f4f6;color:#1f2937;direction:rtl;">
  <div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb;">
    <div style="background:linear-gradient(135deg,#800020,#580018);padding:24px;text-align:center;color:#ffffff;">
      <h1 style="margin:0;font-size:22px;">🔧 فاتورة تركيب الإنترنت</h1>
    </div>
    <div style="padding:24px;line-height:1.8;">
      <p>مرحبًا <strong>{{customerName}}</strong>،</p>
      <p>فيما يلي تفاصيل فاتورة رسوم التركيب الخاصة بك:</p>
      <table style="width:100%;border-collapse:collapse;margin:16px 0;background:#fafafa;border-radius:8px;">
        <tr><td style="padding:10px;border-bottom:1px solid #eee;"><strong>رقم الفاتورة:</strong></td><td style="padding:10px;border-bottom:1px solid #eee;">{{invoiceNumber}}</td></tr>
        <tr><td style="padding:10px;border-bottom:1px solid #eee;"><strong>المبلغ:</strong></td><td style="padding:10px;border-bottom:1px solid #eee;"><strong>{{amount}}</strong></td></tr>
        <tr><td style="padding:10px;"><strong>تاريخ الاستحقاق:</strong></td><td style="padding:10px;">{{dueDate}}</td></tr>
      </table>
      <div style="text-align:center;margin:24px 0;">
        <a href="{{paymentLink}}" style="display:inline-block;padding:12px 28px;background:#800020;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:bold;">ادفع الآن</a>
      </div>
      <p>للاستفسار تواصل معنا: {{companyPhone}}</p>
      <p>شكرًا لكم، <strong>{{companyName}}</strong>.</p>
    </div>
  </div>
</body>
</html>`,
  },
  {
    name: 'الفاتورة الشهرية / تذكير الاستحقاق',
    type: 'invoice-reminder',
    subject: '📅 الفاتورة {{invoiceNumber}} - متبقٍ {{daysRemaining}} يوم على الاستحقاق',
    htmlBody: `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<body style="margin:0;padding:24px;font-family:Cairo,Tahoma,Arial,sans-serif;background:#f4f4f6;color:#1f2937;direction:rtl;">
  <div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb;">
    <div style="background:linear-gradient(135deg,#800020,#580018);padding:24px;text-align:center;color:#ffffff;">
      <h1 style="margin:0;font-size:22px;">📅 تذكير بفاتورة الإنترنت</h1>
    </div>
    <div style="padding:24px;line-height:1.8;">
      <p>مرحبًا <strong>{{customerName}}</strong>،</p>
      <p>نذكّركم بأن فاتورة الإنترنت الخاصة بكم قد اقترب موعد استحقاقها خلال <strong>{{daysRemaining}} يوم</strong>.</p>
      <table style="width:100%;border-collapse:collapse;margin:16px 0;background:#fafafa;border-radius:8px;">
        <tr><td style="padding:10px;border-bottom:1px solid #eee;"><strong>رقم الفاتورة:</strong></td><td style="padding:10px;border-bottom:1px solid #eee;">{{invoiceNumber}}</td></tr>
        <tr><td style="padding:10px;border-bottom:1px solid #eee;"><strong>اسم المستخدم:</strong></td><td style="padding:10px;border-bottom:1px solid #eee;direction:ltr;text-align:left;">{{username}}</td></tr>
        <tr><td style="padding:10px;border-bottom:1px solid #eee;"><strong>المبلغ:</strong></td><td style="padding:10px;border-bottom:1px solid #eee;"><strong>{{amount}}</strong></td></tr>
        <tr><td style="padding:10px;"><strong>تاريخ الاستحقاق:</strong></td><td style="padding:10px;">{{dueDate}}</td></tr>
      </table>
      <div style="text-align:center;margin:24px 0;">
        <a href="{{paymentLink}}" style="display:inline-block;padding:12px 28px;background:#800020;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:bold;">ادفع الآن</a>
      </div>
      <p>للمساعدة تواصل معنا: {{companyPhone}}</p>
      <p>شكرًا لكم، <strong>{{companyName}}</strong>.</p>
    </div>
  </div>
</body>
</html>`,
  },
  {
    name: 'فاتورة متأخرة عن السداد',
    type: 'invoice-overdue',
    subject: '⚠️ الفاتورة {{invoiceNumber}} - متأخرة منذ {{daysOverdue}} يوم',
    htmlBody: `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<body style="margin:0;padding:24px;font-family:Cairo,Tahoma,Arial,sans-serif;background:#f4f4f6;color:#1f2937;direction:rtl;">
  <div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb;">
    <div style="background:linear-gradient(135deg,#b91c1c,#7f1d1d);padding:24px;text-align:center;color:#ffffff;">
      <h1 style="margin:0;font-size:22px;">⚠️ تنبيه فاتورة متأخرة</h1>
    </div>
    <div style="padding:24px;line-height:1.8;">
      <p>مرحبًا <strong>{{customerName}}</strong>،</p>
      <p>تجاوزت فاتورتكم موعد الاستحقاق بـ <strong>{{daysOverdue}} يوم</strong>. يرجى المبادرة بالسداد لتجنب توقف الخدمة.</p>
      <table style="width:100%;border-collapse:collapse;margin:16px 0;background:#fafafa;border-radius:8px;">
        <tr><td style="padding:10px;border-bottom:1px solid #eee;"><strong>رقم الفاتورة:</strong></td><td style="padding:10px;border-bottom:1px solid #eee;">{{invoiceNumber}}</td></tr>
        <tr><td style="padding:10px;border-bottom:1px solid #eee;"><strong>اسم المستخدم:</strong></td><td style="padding:10px;border-bottom:1px solid #eee;direction:ltr;text-align:left;">{{username}}</td></tr>
        <tr><td style="padding:10px;border-bottom:1px solid #eee;"><strong>المبلغ:</strong></td><td style="padding:10px;border-bottom:1px solid #eee;"><strong>{{amount}}</strong></td></tr>
        <tr><td style="padding:10px;"><strong>تاريخ الاستحقاق:</strong></td><td style="padding:10px;">{{dueDate}}</td></tr>
      </table>
      <div style="text-align:center;margin:24px 0;">
        <a href="{{paymentLink}}" style="display:inline-block;padding:12px 28px;background:#b91c1c;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:bold;">ادفع الآن لإعادة التفعيل</a>
      </div>
      <p>للتواصل الفوري: {{companyPhone}}</p>
      <p><strong>{{companyName}}</strong></p>
    </div>
  </div>
</body>
</html>`,
  },
  {
    name: 'تم الدفع بنجاح',
    type: 'payment-success',
    subject: '✅ تم استلام الدفعة - الفاتورة {{invoiceNumber}}',
    htmlBody: `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<body style="margin:0;padding:24px;font-family:Cairo,Tahoma,Arial,sans-serif;background:#f4f4f6;color:#1f2937;direction:rtl;">
  <div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb;">
    <div style="background:linear-gradient(135deg,#15803d,#166534);padding:24px;text-align:center;color:#ffffff;">
      <h1 style="margin:0;font-size:22px;">✅ تم السداد بنجاح!</h1>
    </div>
    <div style="padding:24px;line-height:1.8;">
      <p>مرحبًا <strong>{{customerName}}</strong>،</p>
      <p>تم استلام دفعتكم للفاتورة <strong>{{invoiceNumber}}</strong> بمبلغ <strong>{{amount}}</strong> بنجاح، وخدمة الإنترنت لديكم نشطة الآن.</p>
      <table style="width:100%;border-collapse:collapse;margin:16px 0;background:#fafafa;border-radius:8px;">
        <tr><td style="padding:10px;border-bottom:1px solid #eee;"><strong>اسم المستخدم:</strong></td><td style="padding:10px;border-bottom:1px solid #eee;direction:ltr;text-align:left;">{{username}}</td></tr>
        <tr><td style="padding:10px;border-bottom:1px solid #eee;"><strong>الباقة:</strong></td><td style="padding:10px;border-bottom:1px solid #eee;">{{profileName}}</td></tr>
        <tr><td style="padding:10px;"><strong>المبلغ المدفوع:</strong></td><td style="padding:10px;">{{amount}}</td></tr>
      </table>
      <p>شكرًا لثقتكم بـ <strong>{{companyName}}</strong>. للمساعدة: {{companyPhone}}</p>
    </div>
  </div>
</body>
</html>`,
  },
  {
    name: 'إشعار عطل فني',
    type: 'maintenance-outage',
    subject: '⚠️ إشعار عطل فني - {{issueType}}',
    htmlBody: `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<body style="margin:0;padding:24px;font-family:Cairo,Tahoma,Arial,sans-serif;background:#f4f4f6;color:#1f2937;direction:rtl;">
  <div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb;">
    <div style="background:linear-gradient(135deg,#d97706,#92400e);padding:24px;text-align:center;color:#ffffff;">
      <h1 style="margin:0;font-size:22px;">⚠️ إشعار عطل في الشبكة</h1>
    </div>
    <div style="padding:24px;line-height:1.8;">
      <p>مرحبًا <strong>{{customerName}}</strong>،</p>
      <p>نود إعلامكم بوجود عطل فني حاليًا في الشبكة ضمن منطقتكم ({{issueType}}). يعمل فريقنا الفني على معالجته في أقرب وقت ممكن.</p>
      <p>{{description}}</p>
      <p>نعتذر عن أي إزعاج، وسنبلغكم فور عودة الخدمة. للتواصل: {{companyPhone}}</p>
      <p><strong>{{companyName}}</strong></p>
    </div>
  </div>
</body>
</html>`,
  },
  {
    name: 'تمت الصيانة بنجاح',
    type: 'maintenance-resolved',
    subject: '✅ اكتمل الإصلاح - عادت الخدمة لوضعها الطبيعي',
    htmlBody: `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<body style="margin:0;padding:24px;font-family:Cairo,Tahoma,Arial,sans-serif;background:#f4f4f6;color:#1f2937;direction:rtl;">
  <div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb;">
    <div style="background:linear-gradient(135deg,#15803d,#166534);padding:24px;text-align:center;color:#ffffff;">
      <h1 style="margin:0;font-size:22px;">✅ عادت الخدمة لوضعها الطبيعي</h1>
    </div>
    <div style="padding:24px;line-height:1.8;">
      <p>مرحبًا <strong>{{customerName}}</strong>،</p>
      <p>خبر سار! تم إصلاح العطل في منطقتكم وعادت خدمة الإنترنت للعمل بشكل طبيعي.</p>
      <p>{{description}}</p>
      <p>في حال استمرار أي مشكلة، يرجى إعادة تشغيل الراوتر أو التواصل معنا على: {{companyPhone}}</p>
      <p>شكرًا لصبركم وتفهمكم، <strong>{{companyName}}</strong>.</p>
    </div>
  </div>
</body>
</html>`,
  },
  {
    name: 'شراء الكرت',
    type: 'voucher-purchase',
    subject: EMAIL_VOUCHER_PURCHASE.subject,
    htmlBody: EMAIL_VOUCHER_PURCHASE.htmlBody,
  },
  {
    name: 'رابط دفع الكرت',
    type: 'voucher-payment-link',
    subject: EMAIL_VOUCHER_PAYMENT_LINK.subject,
    htmlBody: EMAIL_VOUCHER_PAYMENT_LINK.htmlBody,
  }
];

// GET - List all email templates (auto-seed if empty)
export async function GET() {
  const authCheck = await requirePermission('settings.view');
  if (!authCheck.authorized) return authCheck.response;
  try {

    let templates = await prisma.emailTemplate.findMany({
      orderBy: { createdAt: 'asc' },
    });

    // Auto-seed default templates if none exist
    if (templates.length === 0) {
      console.log('[Email Templates] No templates found, creating defaults...');
      
      for (const defaultTemplate of defaultTemplates) {
        await prisma.emailTemplate.create({
          data: {
            name: defaultTemplate.name,
            type: defaultTemplate.type,
            subject: defaultTemplate.subject,
            htmlBody: defaultTemplate.htmlBody,
            isActive: true,
          },
        });
      }
      
      templates = await prisma.emailTemplate.findMany({
        orderBy: { createdAt: 'asc' },
      });
      
      console.log(`[Email Templates] ✅ Created ${templates.length} default templates`);
    } else {
      const existingTypes = templates.map(t => t.type);
      const missingTemplates = defaultTemplates.filter(dt => !existingTypes.includes(dt.type));
      
      if (missingTemplates.length > 0) {
        console.log(`[Email Templates] Adding ${missingTemplates.length} missing templates...`);
        
        for (const missingTemplate of missingTemplates) {
          await prisma.emailTemplate.create({
            data: {
              name: missingTemplate.name,
              type: missingTemplate.type,
              subject: missingTemplate.subject,
              htmlBody: missingTemplate.htmlBody,
              isActive: true,
            },
          });
        }
        
        templates = await prisma.emailTemplate.findMany({
          orderBy: { createdAt: 'asc' },
        });
        
        console.log(`[Email Templates] ✅ Added missing templates: ${missingTemplates.map(t => t.type).join(', ')}`);
      }
    }

    return NextResponse.json({
      success: true,
      data: templates,
    });
  } catch (error: any) {
    console.error('Get email templates error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to fetch templates' },
      { status: 500 }
    );
  }
}

// POST - Create new template
export async function POST(request: NextRequest) {
  const authCheck = await requirePermission('settings.edit');
  if (!authCheck.authorized) return authCheck.response;
  try {
    const body = await request.json();
    const { name, type, subject, htmlBody, isActive } = body;

    if (!name || !type || !subject || !htmlBody) {
      return NextResponse.json(
        { success: false, error: 'Missing required fields' },
        { status: 400 }
      );
    }

    const template = await prisma.emailTemplate.create({
      data: {
        name,
        type,
        subject,
        htmlBody,
        isActive: isActive ?? true,
      },
    });

    return NextResponse.json({
      success: true,
      data: template,
    });
  } catch (error: any) {
    console.error('Create email template error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to create template' },
      { status: 500 }
    );
  }
}
