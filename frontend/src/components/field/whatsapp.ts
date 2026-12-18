import { yemenMobile } from '@/lib/yemen-phone';

export const waNumber = (phone: string) => yemenMobile(phone) ?? '';

export function waLink(phone: string, text?: string) {
  const digits = yemenMobile(phone);
  if (!digits) return undefined;
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}

const rp = (v: number) => `${Number(v || 0).toLocaleString('en-US')}`;

/**
 * The collector's message to a customer: a payment reminder when invoices
 * are open, otherwise a plain greeting the collector can continue.
 */
export function collectorWaText(c: {
  name: string | null;
  username: string;
  customerId?: string | null;
  unpaid_count: number;
  unpaid_amount: number;
  profile?: { name: string } | null;
  /** Server-rendered bill text (the admin's invoice template); preferred when present. */
  wa_message?: string | null;
}, company?: string) {
  // Customer name only — never the company. A blank name falls back to the username.
  const who = (c.name || '').trim() || c.username;
  const h = new Date().getHours();
  const salam = h < 12 ? 'صباح الخير' : 'مساء الخير';
  const hello = `مرحبًا، ${salam} أخي/أختي ${who}،`;
  // Unpaid customers get the admin's invoice template, rendered by the server.
  if (c.unpaid_count > 0 && c.wa_message) return c.wa_message;
  if (c.unpaid_count > 0) {
    const id = c.customerId || c.username;
    const pkg = c.profile?.name ? `، باقة ${c.profile.name}` : '';
    const bills = c.unpaid_count > 1 ? ` (${c.unpaid_count} فاتورة)` : '';
    return [
      hello,
      '',
      `نود تذكيركم بأن فاتورة الإنترنت الخاصة بكم (رقم المشترك ${id}${pkg}) بمبلغ ${rp(c.unpaid_amount)} ر.ي${bills} لم تُسدَّد بعد.`,
      '',
      'يمكنكم السداد عبر المحصّل أو بالتحويل البنكي. إذا كنتم قد سددتم بالفعل، يرجى تجاهل هذه الرسالة.',
      '',
      company ? `شكرًا لكم.\n${company}` : 'شكرًا لكم.',
    ].join('\n');
  }
  return `${hello}\n\n`;
}
