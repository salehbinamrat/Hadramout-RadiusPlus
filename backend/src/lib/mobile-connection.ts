export const MOBILE_API_VERSION = 1;
export const MOBILE_PRODUCT = 'hadramout-radius';
export const MOBILE_ROLES = ['admin', 'customer', 'agent', 'collector', 'technician'] as const;
export type MobileRole = typeof MOBILE_ROLES[number];
export function isMobileRole(value: unknown): value is MobileRole {
  return typeof value === 'string' && (MOBILE_ROLES as readonly string[]).includes(value);
}
export function normalizeMobileOrigin(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 512 || /\s/.test(value.trim())) return null;
  try {
    const raw = value.trim();
    if (/[\\?#]/.test(raw)) return null;
    const u = new URL(raw.includes('://') ? raw : `https://${raw}`);
    const host = u.hostname.toLowerCase().replace(/\.+$/, '');
    if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password || u.search || u.hash || u.pathname !== '/' || !host || host.endsWith('.invalid') || host === 'invalid' || host === 'salfa.my.id' || host.endsWith('.salfa.my.id')) return null;
    // Plain HTTP is not allowed for credentials, even on LAN. Use trusted TLS on a LAN/VPN origin.
    if (u.protocol !== 'https:') return null;
    return u.origin;
  } catch { return null; }
}
export function mobilePairingPayload(value: unknown): string | null {
  const origin = normalizeMobileOrigin(value);
  return origin ? JSON.stringify({ product: MOBILE_PRODUCT, apiVersion: MOBILE_API_VERSION, origin }) : null;
}
