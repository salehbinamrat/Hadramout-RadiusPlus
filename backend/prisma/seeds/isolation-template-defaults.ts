import { createHash } from 'crypto';
import type { PrismaClient } from '@prisma/client';

const WA = `⚠️ *تنبيه عزل خدمة الإنترنت*

مرحبًا *{{customerName}}*،

تم *عزل خدمة الإنترنت مؤقتًا* بسبب انتهاء الصلاحية أو وجود فاتورة غير مسددة.

📋 *بيانات الحساب:*
• اسم المستخدم: {{username}}
• معرف المشترك: {{customerId}}
• الباقة: {{profileName}}
• تاريخ الانتهاء: {{expiredDate}}
• إجمالي المستحق: {{totalUnpaid}}
• سرعة العزل المؤقتة: {{rateLimit}}

💳 *سداد الفاتورة:*
{{paymentLink}}

سيتم إعادة تفعيل الخدمة تلقائيًا فور إتمام السداد.

📞 للدعم والتواصل: {{companyPhone}}
_{{companyName}}_`;

const EMAIL = `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head><meta charset="utf-8"><title>تنبيه عزل خدمة الإنترنت</title></head>
<body style="margin:0;padding:0;font-family:Arial,sans-serif;background:#f4f4f4;direction:rtl;">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:24px;background:#f4f4f4;">
    <tr><td align="center">
      <table width="600" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:10px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.08);">
        <tr><td style="background:linear-gradient(135deg,#800020 0%,#580018 100%);padding:28px;text-align:center;color:#fff;">
          <h1 style="margin:0;font-size:24px;">⚠️ تم عزل خدمة الإنترنت مؤقتًا</h1>
          <p style="margin:8px 0 0;opacity:0.9;">{{companyName}}</p>
        </td></tr>
        <tr><td style="padding:32px;text-align:right;color:#1f2937;">
          <p style="font-size:16px;margin:0 0 16px;">مرحبًا <strong>{{customerName}}</strong>،</p>
          <p style="font-size:15px;line-height:1.7;margin:0 0 20px;">تم تقييد سرعة الإنترنت لحسابك مؤقتًا بسبب وجود مستحقات غير مسددة. يرجى السداد لإعادة الخدمة فورًا.</p>
          <table width="100%" cellpadding="10" cellspacing="0" style="background:#f9fafb;border-radius:8px;margin:16px 0;">
            <tr><td><strong>اسم المستخدم:</strong></td><td>{{username}}</td></tr>
            <tr><td><strong>الباقة:</strong></td><td>{{profileName}}</td></tr>
            <tr><td><strong>تاريخ الانتهاء:</strong></td><td>{{expiredDate}}</td></tr>
            <tr><td><strong>إجمالي المستحق:</strong></td><td><strong>{{totalUnpaid}}</strong></td></tr>
            <tr><td><strong>سرعة العزل:</strong></td><td>{{rateLimit}}</td></tr>
          </table>
          <div style="text-align:center;margin:24px 0;">
            <a href="{{paymentLink}}" style="display:inline-block;background:#800020;color:#fff;padding:12px 28px;border-radius:8px;text-decoration:none;font-weight:bold;">سداد الفاتورة الآن</a>
          </div>
          <p style="font-size:13px;color:#6b7280;text-align:center;">
            <strong style="color:#1d2939;">{{companyPhone}}</strong> &nbsp;•&nbsp; {{companyEmail}}
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

const HTML_PAGE = `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>تنبيه عزل الخدمة - {{companyName}}</title>
  <style>
    body{margin:0;font-family:system-ui,-apple-system,sans-serif;background:#0f172a;color:#f8fafc;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:16px;direction:rtl}
    .card{max-width:480px;width:100%;background:#1e293b;border:1px solid #334155;border-radius:16px;padding:24px;box-shadow:0 12px 32px rgba(0,0,0,.35)}
    h1{margin:0 0 8px;font-size:20px;color:#fbbf24}
    .sub{margin:0 0 18px;font-size:14px;color:#cbd5e1;line-height:1.6}
    .box{background:#0f172a;border-radius:12px;padding:14px;margin-bottom:18px;font-size:13px}
    .row{display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid #1e293b}
    .row:last-child{border-bottom:0}
    .btn{display:block;text-align:center;background:#800020;color:#fff;text-decoration:none;padding:12px;border-radius:10px;font-weight:700;margin-bottom:10px}
    .wa{display:block;text-align:center;background:#16a34a;color:#fff;text-decoration:none;padding:10px;border-radius:10px;font-weight:600}
    .foot{margin-top:16px;text-align:center;font-size:12px;color:#94a3b8}
  </style>
</head>
<body>
  <div class="card">
    <h1>⚠️ تم تقييد خدمة الإنترنت مؤقتًا</h1>
    <p class="sub">مرحبًا {{customerName}}، يرجى سداد الفاتورة المستحقة لإعادة تفعيل الاشتراك تلقائيًا.</p>
    <div class="box">
      <div class="row"><span>اسم المستخدم</span><strong>{{username}}</strong></div>
      <div class="row"><span>الباقة</span><strong>{{profileName}}</strong></div>
      <div class="row"><span>تاريخ الانتهاء</span><strong>{{expiredDate}}</strong></div>
      <div class="row"><span>إجمالي المستحق</span><strong>{{totalUnpaid}}</strong></div>
    </div>
    <a class="btn" href="{{paymentLink}}">سداد الفاتورة الآن</a>
    <a class="wa" href="https://wa.me/{{companyPhoneClean}}" target="_blank" rel="noopener">التواصل عبر واتساب</a>
    <div class="foot">{{companyPhone}} &nbsp;•&nbsp; &copy; {{companyName}}</div>
  </div>
</body>
</html>`;

const VARIABLES = {
  customerName: 'اسم المشترك',
  customerId: 'معرف المشترك',
  username: 'اسم مستخدم PPPoE',
  profileName: 'اسم الباقة',
  phone: 'رقم هاتف المشترك',
  email: 'بريد المشترك الإلكتروني',
  address: 'عنوان المشترك',
  expiredDate: 'تاريخ الانتهاء',
  totalUnpaid: 'إجمالي الفواتير غير المسددة',
  rateLimit: 'حد السرعة أثناء العزل',
  paymentLink: 'رابط الدفع',
  qrCode: 'رابط الدفع لرمز QR',
  qrCodeImage: 'رابط صورة رمز QR',
  companyName: 'اسم الشركة',
  companyPhone: 'هاتف الشركة',
  companyPhoneClean: 'رقم الهاتف بالصيغة الدولية 967... (wa.me)',
  companyEmail: 'البريد الإلكتروني للشركة',
  companyWebsite: 'الموقع الإلكتروني للشركة',
};

export const ISOLATION_DEFAULTS = [
  { id: 'isolation-wa-default', type: 'whatsapp' as const, name: 'قالب إشعار العزل الافتراضي (واتساب)', subject: null as string | null, message: WA },
  { id: 'isolation-email-default', type: 'email' as const, name: 'قالب إشعار العزل الافتراضي (البريد)', subject: '⚠️ تنبيه عزل خدمة الإنترنت - {{username}}', message: EMAIL },
  { id: 'isolation-html-default', type: 'html_page' as const, name: 'صفحة الهبوط الافتراضية للعزل (HTML)', subject: null as string | null, message: HTML_PAGE },
];

/** sha256 of the previous built-in default messages, to tell "untouched default" from "edited by admin". */
const LEGACY_HASHES: Record<string, string> = {
  'isolation-wa-default': '0f4fcdea8f9c1bced19ad9e5e74d2b8e91aa33461ae8a1dc8641c39b02f3887b',
  'isolation-email-default': 'd40325f9c1841780c9c443b1e1ffe9b3b45baa64b5a23a57c1796fd3b8c2dccb',
  'isolation-html-default': 'da0064f11834a5078fcdae050b13c10da93f56af8e6e247c4178854efeccdc17',
};

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

/**
 * Creates missing default templates and upgrades the ones still identical to
 * the old built-in text. A template an admin edited is never touched.
 */
export async function syncIsolationTemplateDefaults(prisma: Pick<PrismaClient, 'isolationTemplate'>): Promise<void> {
  for (const d of ISOLATION_DEFAULTS) {
    const existing = await prisma.isolationTemplate.findUnique({ where: { id: d.id } });
    if (!existing) {
      await prisma.isolationTemplate.create({
        data: { id: d.id, type: d.type, name: d.name, subject: d.subject, message: d.message, variables: VARIABLES, isActive: true },
      });
      console.log(`[isolation-templates] created ${d.id}`);
    } else if (sha(existing.message) === LEGACY_HASHES[d.id]) {
      await prisma.isolationTemplate.update({
        where: { id: d.id },
        data: { subject: d.subject, message: d.message, variables: VARIABLES },
      });
      console.log(`[isolation-templates] upgraded ${d.id}`);
    } else {
      console.log(`[isolation-templates] kept customized ${d.id}`);
    }
  }
}
