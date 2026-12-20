import { z } from 'zod';
import { prisma } from '@/server/db/client';
import { buildPppoeScopeWhere, type OperatorScope } from '@/server/auth/tenant-scope';
import { ADEN_TIMEZONE, startOfAdenDayUtc } from '@/server/finance/aden-period';
import { yemenMobile } from '@/lib/yemen-phone';
import { escapeHtml } from '@/lib/utils/validation';

export class NoticeError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

const id = z.string().trim().min(1).max(191);
const kind = z.enum(['invoice', 'payment', 'outage']);
const text = z.string().trim().max(4000).nullish();
const schema = z.object({
  userIds: z.array(id).min(1).max(500),
  notificationType: z.union([kind, z.literal('preview')]),
  notificationMethod: z.enum(['whatsapp', 'email', 'both']),
  preview: z.boolean().optional(), previewType: kind.optional(),
  invoiceIds: z.record(id, id.nullable()).optional(),
  requestId: z.string().regex(/^[a-zA-Z0-9_.:-]{1,128}$/).optional(),
  status: z.enum(['resolved', 'in_progress']).nullish(),
  issueType: text, description: text, estimatedTime: text, affectedArea: text, additionalMessage: text,
});

export function parseNotice(body: unknown) {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new NoticeError(400, 'راجع نوع الإشعار والقناة والأسماء المختارة. الحد الأقصى 500 مشترك.');
  const { notificationType, previewType, preview, ...fields } = parsed.data;
  const type = notificationType === 'preview' ? previewType : notificationType;
  if (!type || (previewType && !preview)) throw new NoticeError(400, 'نوع المعاينة غير صالح.');
  const { userIds, invoiceIds, description, status, issueType, estimatedTime, affectedArea } = fields;
  if (new Set(userIds).size !== userIds.length) throw new NoticeError(400, 'تكرّر أحد المشتركين في الطلب.');
  if (invoiceIds && (Object.keys(invoiceIds).length !== userIds.length || userIds.some(uid => !Object.hasOwn(invoiceIds, uid)))) {
    throw new NoticeError(400, 'قائمة الفواتير لا تطابق المشتركين المختارين.');
  }
  if (type === 'outage' && (!description || (status !== 'resolved' && (!issueType || !estimatedTime || !affectedArea)))) {
    throw new NoticeError(400, 'أكمل بيانات إشعار العطل.');
  }
  return { ...fields, type, preview: preview === true || notificationType === 'preview' };
}
export type Notice = ReturnType<typeof parseNotice>;
export type Channel = 'whatsapp' | 'email';
export type Delivery = { channel: Channel; reason: string | null; to: string; body: string; subject: string };
export type Recipient = {
  userId: string; name: string; invoiceId: string | null; invoiceNumber: string | null;
  reason: string | null; deliveries: Delivery[];
};

const date = new Intl.DateTimeFormat('ar-u-nu-latn', { timeZone: ADEN_TIMEZONE });
const email = z.email();
function render(source: string, vars: Record<string, string>, html = false) {
  // Substitute once, never interpreting user input as a second placeholder.
  return source.replace(/{{\s*(\w+)\s*}}/g, (_, key: string) => {
    const value = Object.hasOwn(vars, key) ? vars[key] : '';
    return html ? escapeHtml(value) : value;
  });
}

function paymentLink(base: string | null | undefined, invoice?: { paymentToken: string | null; paymentLink: string | null }) {
  if (!invoice) return '';
  try {
    const url = invoice.paymentToken && base
      ? new URL('/pay/' + encodeURIComponent(invoice.paymentToken), base)
      : new URL(invoice.paymentLink || '');
    return /^https?:$/.test(url.protocol) ? url.href : '';
  } catch { return ''; }
}

export async function prepareNotices(scope: OperatorScope, input: Notice): Promise<Recipient[]> {
  const access = buildPppoeScopeWhere(scope);
  if (!access.allowed) throw new NoticeError(403, 'لا تملك صلاحية الإرسال لهذا النطاق.');
  const { userIds, invoiceIds, type, notificationMethod } = input;
  const channels: Channel[] = notificationMethod === 'both' ? ['whatsapp', 'email'] : [notificationMethod];
  const templateType = type === 'invoice' ? 'invoice-reminder' : type === 'payment' ? 'payment-success'
    : input.status === 'resolved' ? 'maintenance-resolved' : 'maintenance-outage';
  const wa = channels.includes('whatsapp'), mail = channels.includes('email');
  const [users, company, whatsapp, provider, template, settings] = await Promise.all([
    prisma.pppoeUser.findMany({
      where: { ...access.where, id: { in: userIds } },
      select: {
        id: true, name: true, username: true, customerId: true, email: true, phone: true, expiredAt: true, address: true,
        profile: { select: { name: true } }, area: { select: { name: true } },
        invoices: type === 'outage' ? false : {
          where: {
            status: type === 'invoice' ? { in: ['PENDING', 'OVERDUE'] } : 'PAID',
            ...(invoiceIds ? { id: { in: Object.values(invoiceIds).filter((v): v is string => v !== null) } } : {}),
          },
          orderBy: type === 'invoice'
            ? [{ dueDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }]
            : [{ paidAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
          take: 1,
          select: { id: true, invoiceNumber: true, dueDate: true, paidAt: true, amount: true, paymentToken: true, paymentLink: true },
        },
      },
    }),
    prisma.company.findFirst({ select: { name: true, phone: true, email: true, baseUrl: true } }),
    wa ? prisma.whatsapp_templates.findUnique({ where: { type: templateType } }) : null,
    wa ? prisma.whatsapp_providers.findFirst({ where: { isActive: true }, select: { id: true } }) : null,
    mail ? prisma.emailTemplate.findUnique({ where: { type: templateType } }) : null,
    mail ? prisma.emailSettings.findFirst({ select: { enabled: true, notifyInvoice: true, notifyPayment: true, reminderEnabled: true } }) : null,
  ]);
  const byId = new Map(users.map(user => [user.id, user]));
  // Reject an unavailable or out-of-scope selection before contacting anyone.
  if (userIds.some(uid => !byId.has(uid))) throw new NoticeError(403, 'تغيّرت قائمة المشتركين أو صلاحيات الوصول. أعد المعاينة.');
  const today = +startOfAdenDayUtc();
  return userIds.map(userId => {
    const user = byId.get(userId)!;
    const bill = user.invoices?.[0];
    const reason = type === 'outage' ? null
      : invoiceIds && bill?.id !== invoiceIds[userId] ? 'تغيّرت أهلية الفاتورة المحددة. أعد المعاينة.'
      : bill ? null : type === 'invoice' ? 'لا توجد فاتورة مستحقة.' : 'لا توجد فاتورة مدفوعة.';
    const days = bill ? (+startOfAdenDayUtc(bill.dueDate) - today) / 86400000 : 0;
    const expiredDate = user.expiredAt ? date.format(user.expiredAt) : '';
    const vars = {
      customerName: user.name, customerId: user.customerId || user.username, username: user.username,
      customerUsername: user.username, customerEmail: user.email || '', profileName: user.profile?.name || '-',
      area: user.area?.name || '-', address: user.address || '-', companyName: company?.name || '',
      companyPhone: company?.phone || '', companyEmail: company?.email || '', baseUrl: company?.baseUrl || '',
      issueType: input.issueType || '', description: input.description || '', estimatedTime: input.estimatedTime || '',
      affectedArea: input.affectedArea || '', additionalMessage: input.additionalMessage || '',
      invoiceNumber: bill?.invoiceNumber || '', amount: bill ? bill.amount.toLocaleString('en-US') + ' ر.ي' : '',
      dueDate: bill ? date.format(bill.dueDate) : '', paidDate: bill?.paidAt ? date.format(bill.paidAt) : '',
      daysRemaining: String(Math.max(0, days)), daysOverdue: String(Math.max(0, -days)),
      expiredDate, expiredAt: expiredDate, paymentLink: paymentLink(company?.baseUrl, bill), password: 'محجوبة',
    };
    const deliveries = channels.map(channel => {
      const html = channel === 'email';
      const to = html ? user.email?.trim() || '' : yemenMobile(user.phone) || '';
      const source = html ? template?.htmlBody : whatsapp?.message;
      const disabled = html ? !template?.isActive || !template.subject.trim() : !whatsapp?.isActive;
      const unavailable = html ? !settings?.enabled || (type === 'invoice' && !settings.notifyInvoice && !settings.reminderEnabled)
        || (type === 'payment' && !settings.notifyPayment) : !provider;
      const subject = html ? render(template?.subject || '', vars).replace(/[\r\n]+/g, ' ').trim() : '';
      let body = render(source || '', vars, html).trim();
      const error = reason || (disabled || !body || (html && !subject) ? 'القالب معطّل أو غير متاح.'
        : unavailable ? 'القناة معطّلة أو غير مهيّأة.'
        : !to || (html && !email.safeParse(to).success) ? 'عنوان المستلم مفقود أو غير صالح.'
        : /{{\s*paymentLink\s*}}/.test(source || '') && !vars.paymentLink ? 'رابط الدفع غير متاح.' : null);
      if (!error && bill && !/{{\s*invoiceNumber\s*}}/.test(source || '')) {
        body += html ? '<p>' + escapeHtml(bill.invoiceNumber) + '</p>' : '\n' + bill.invoiceNumber;
      }
      if (!error && input.additionalMessage && !/{{\s*additionalMessage\s*}}/.test(source || '')) {
        body += html ? '<p>' + escapeHtml(input.additionalMessage) + '</p>' : '\n' + input.additionalMessage;
      }
      return { channel, reason: error, to, body, subject };
    });
    return {
      userId, name: user.name, invoiceId: bill?.id ?? null, invoiceNumber: bill?.invoiceNumber ?? null, deliveries,
      reason: deliveries.some(d => !d.reason) ? null : reason || deliveries.map(d => d.reason).join(' '),
    };
  });
}
