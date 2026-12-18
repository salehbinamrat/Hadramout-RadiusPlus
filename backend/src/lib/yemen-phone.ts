/** لا تُستنتج وجهة اتصال من معرّف مشترك أو من نص غير رقمي. */
export function yemenMobile(value: unknown, explicit = false): string | null {
  if (typeof value !== 'string' || value.length > 64) return null;
  const compact = value.replace(/[٠-٩۰-۹]/g, d => String(d.charCodeAt(0) & 15))
    .replace(/[\s\u200e\u200f()\-]/g, '');
  const match = /^(?:(?:\+|00)?967|0)?(7[0-9]{8})$/.exec(compact);
  if (!match || (explicit && compact.length < 12)) return null;
  return '967' + match[1];
}

export function yemenPhoneVariants(value: unknown): string[] {
  const digits = yemenMobile(value);
  if (!digits) return [];
  const local = digits.slice(3);
  return [...new Set([String(value).trim(), digits, '+' + digits, '00' + digits, local, '0' + local])];
}
