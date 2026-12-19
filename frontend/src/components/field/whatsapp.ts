import { yemenMobile } from '@/lib/yemen-phone';

export const waNumber = (phone: string) => yemenMobile(phone) ?? '';

export function waLink(phone: string, text?: string) {
  const digits = yemenMobile(phone);
  if (!digits) return undefined;
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}

// Contact-level messages must never infer a debt from the aggregate balance.
// The billing page prepares reminders for a selected invoice only.
export function collectorWaText(c: { name: string | null; username: string }) {
  const who = c.name?.trim() || c.username;
  const salam = new Date().getHours() < 12 ? 'صباح الخير' : 'مساء الخير';
  return `مرحبًا، ${salam} أخي/أختي ${who}،\n\n`;
}
