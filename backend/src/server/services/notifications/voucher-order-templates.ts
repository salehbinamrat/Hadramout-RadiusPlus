/**
 * Built-in texts for e-voucher order messages. Used to seed new installs,
 * by the "missing template" auto-create in the admin template pages, and as
 * the fallback when an install has no template of that type at all.
 *
 * Every placeholder here is one that voucherOrderVariables() fills in.
 * No imports: the Prisma seed scripts load this file directly.
 */

export const VOUCHER_ORDER_TTL_HOURS = 24;

/** Variables filled for every e-voucher message, for the admin template pages. */
export const VOUCHER_ORDER_VARIABLES = [
  '{{customerName}}', '{{phone}}', '{{email}}', '{{orderNumber}}', '{{profileName}}',
  '{{duration}}', '{{quantity}}', '{{price}}', '{{totalAmount}}', '{{paymentLink}}',
  '{{expiryTime}}', '{{voucherCodes}}', '{{purchaseDate}}', '{{companyName}}',
  '{{companyPhone}}', '{{companyEmail}}', '{{companyAddress}}',
];

export const WA_VOUCHER_PAYMENT_LINK = `مرحبًا {{customerName}}،

تم استلام طلب كرت الإنترنت الخاص بك بنجاح.

رقم الطلب: {{orderNumber}}
الباقة: {{profileName}} ({{duration}})
الكمية: {{quantity}} كرت
الإجمالي: *{{totalAmount}}*

يمكنك السداد عبر الرابط التالي:
{{paymentLink}}

الرابط صالح حتى {{expiryTime}}. سيتم إرسال رمز الكرت إلى هذا الرقم فور تأكيد السداد.

{{companyName}}
{{companyPhone}}`;

export const WA_VOUCHER_PURCHASE_SUCCESS = `مرحبًا {{customerName}}،

تم استلام سداد الطلب {{orderNumber}} بنجاح. رمز الكرت الخاص بك:

*{{voucherCodes}}*

الباقة: {{profileName}}
مدة الصلاحية: {{duration}} (تبدأ من أول تسجيل دخول)
المبلغ المدفوع: {{totalAmount}}

طريقة الاستخدام:
1. اتصل بشبكة الواي فاي (Hotspot) الخاصة بنا.
2. انتظر ظهور صفحة الدخول، أو افتح المتصفح إذا لم تظهر تلقائيًا.
3. أدخل رمز الكرت ثم اضغط تسجيل الدخول.

احتفظ بهذه الرسالة. يمكنك أيضًا عرض الرمز مجددًا عبر:
{{paymentLink}}

للمساعدة تواصل معنا على {{companyPhone}}.
{{companyName}}`;

const emailShell = (title: string, body: string) => `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="margin:0;padding:24px 12px;background:#f3f4f6;font-family:Arial,Helvetica,sans-serif;color:#1f2937;direction:rtl;text-align:right;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #d1d5db;border-radius:8px;">
    <tr><td style="padding:24px 24px 8px;">
      <p style="margin:0 0 4px;font-size:13px;color:#4b5563;">{{companyName}}</p>
      <h1 style="margin:0;font-size:20px;line-height:1.3;color:#111827;">${title}</h1>
    </td></tr>
    <tr><td style="padding:8px 24px 24px;font-size:14px;line-height:1.6;">
${body}
    </td></tr>
    <tr><td style="padding:16px 24px;border-top:1px solid #e5e7eb;font-size:12px;line-height:1.5;color:#4b5563;">
      هل تحتاج إلى مساعدة؟ تواصل معنا على {{companyPhone}}.<br>{{companyName}}
    </td></tr>
  </table>
</body>
</html>`;

const orderTable = `      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:16px 0;font-size:14px;">
        <tr><td style="padding:4px 0;color:#4b5563;">رقم الطلب</td><td style="padding:4px 0;text-align:left;">{{orderNumber}}</td></tr>
        <tr><td style="padding:4px 0;color:#4b5563;">الباقة</td><td style="padding:4px 0;text-align:left;">{{profileName}}</td></tr>
        <tr><td style="padding:4px 0;color:#4b5563;">مدة الصلاحية</td><td style="padding:4px 0;text-align:left;">{{duration}}</td></tr>
        <tr><td style="padding:4px 0;color:#4b5563;">الكمية</td><td style="padding:4px 0;text-align:left;">{{quantity}} كرت</td></tr>
        <tr><td style="padding:8px 0 4px;border-top:1px solid #e5e7eb;font-weight:bold;">الإجمالي</td><td style="padding:8px 0 4px;border-top:1px solid #e5e7eb;text-align:left;font-weight:bold;">{{totalAmount}}</td></tr>
      </table>`;

export const EMAIL_VOUCHER_PAYMENT_LINK = {
  subject: 'إتمام سداد طلب الكرت {{orderNumber}}',
  htmlBody: emailShell('طلب الكرت بانتظار السداد', `      <p style="margin:0 0 8px;">مرحبًا {{customerName}}،</p>
      <p style="margin:0;">تم استلام طلب كرت الإنترنت الخاص بك بنجاح.</p>
${orderTable}
      <p style="margin:0 0 16px;"><a href="{{paymentLink}}" style="display:inline-block;padding:12px 20px;background:#800020;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:bold;">ادفع {{totalAmount}}</a></p>
      <p style="margin:0;color:#4b5563;">الرابط صالح حتى {{expiryTime}}. سيتم إرسال رمز الكرت إلى هذا البريد فور تأكيد السداد.</p>`),
};

export const EMAIL_VOUCHER_PURCHASE = {
  subject: 'رمز كرت {{profileName}} للطلب {{orderNumber}}',
  htmlBody: emailShell('تم استلام السداد — رمز الكرت الخاص بك', `      <p style="margin:0 0 8px;">مرحبًا {{customerName}}،</p>
      <p style="margin:0 0 12px;">تم استلام سداد الطلب {{orderNumber}} بنجاح.</p>
      <div style="margin:0 0 16px;padding:16px;border:1px solid #9f1239;background:#fff1f2;border-radius:6px;text-align:center;font-family:'Courier New',monospace;font-size:22px;font-weight:bold;letter-spacing:2px;color:#800020;direction:ltr;">{{voucherCodes}}</div>
${orderTable}
      <p style="margin:0 0 4px;font-weight:bold;">طريقة الاستخدام</p>
      <ol style="margin:0 0 16px;padding-right:20px;">
        <li>اتصل بشبكة الواي فاي (Hotspot) الخاصة بنا.</li>
        <li>انتظر ظهور صفحة الدخول، أو افتح المتصفح إذا لم تظهر تلقائيًا.</li>
        <li>أدخل رمز الكرت ثم اضغط تسجيل الدخول.</li>
      </ol>
      <p style="margin:0;color:#4b5563;">تبدأ مدة الصلاحية من أول تسجيل دخول. يمكنك أيضًا عرض الرمز في <a href="{{paymentLink}}" style="color:#800020;">صفحة طلبك</a>.</p>`),
};
