import { yemenMobile } from './yemen-phone.ts';
export function normalizeVoucherRecipient(value: unknown): string | null {
  return yemenMobile(value, true);
}

export interface VoucherMessageItem {
  code: string;
  profileName: string;
  price: number | null;
  validity: string;
}

export function parseVoucherWhatsAppInput(body: unknown): { phone: string; vouchers: VoucherMessageItem[] } | null {
  if (!body || typeof body !== 'object') return null;
  const input = body as Record<string, unknown>;
  const phone = normalizeVoucherRecipient(input.phone);
  if (!phone || !Array.isArray(input.vouchers) || input.vouchers.length === 0 || input.vouchers.length > 1000) return null;
  const vouchers: VoucherMessageItem[] = [];
  for (const item of input.vouchers) {
    if (!item || typeof item !== 'object') return null;
    const { code, profileName, price, validity } = item as Record<string, unknown>;
    if (typeof code !== 'string' || !code.trim() || code.length > 191 || typeof profileName !== 'string' ||
        (price !== null && (typeof price !== 'number' || !Number.isFinite(price) || price < 0)) || typeof validity !== 'string') return null;
    vouchers.push({ code, profileName, price, validity });
  }
  return { phone, vouchers };
}

/** Manual send has one recipient and a non-blank text message. */
export function parseManualWhatsAppInput(body: unknown): { phone: string; message: string } | null {
  if (!body || typeof body !== 'object') return null;
  const input = body as Record<string, unknown>;
  const phone = normalizeVoucherRecipient(input.phone);
  if (!phone || typeof input.message !== 'string' || !input.message.trim()) return null;
  return { phone, message: input.message };
}

/** Stored contacts are not necessarily international; require an explicit country prefix. */
export function normalizeStoredBroadcastRecipient(value: unknown): string | null {
  if (typeof value !== 'string' || !/^(?:\+|00)/.test(value.trim())) return null;
  return normalizeVoucherRecipient(value);
}
