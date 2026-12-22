export const MOBILE_API_VERSION = 1;
export const MOBILE_PRODUCT = 'hadramout-radius';
export const MOBILE_ROLES = ['admin', 'customer', 'agent', 'collector', 'technician'] as const;
export type MobileRole = typeof MOBILE_ROLES[number];
export function isMobileRole(value: unknown): value is MobileRole {
  return typeof value === 'string' && (MOBILE_ROLES as readonly string[]).includes(value);
}
const paths: Record<MobileRole, string> = {
  admin: '/admin/login', technician: '/technician/login', collector: '/collector/login',
  agent: '/agent', customer: '/customer/login',
};

function pairingTarget(value: unknown, role?: unknown) {
  if (typeof value !== 'string' || value.length > 512 || (role !== undefined && !isMobileRole(role))) return null;
  // Validate before URL can collapse dot segments or normalize an empty userinfo.
  const match = /^(?:(https?):\/\/)?([^\/?#@\\\s%\x00-\x1f\x7f]+)(\/[^?#\\\s%]*)?$/i.exec(value.trim());
  if (!match || match[2].endsWith(':')) return null;
  const path = match[3]?.replace(/\/$/, '');
  const portal = path ? MOBILE_ROLES.find(key => paths[key] === path) : undefined;
  if (path && (!portal || (role !== undefined && portal !== role))) return null;
  try {
    const u = new URL('https://' + match[2]);
    const host = u.hostname.toLowerCase().replace(/\.+$/, '');
    if (!host || u.port === '0' || host.endsWith('.invalid') || host === 'invalid' ||
        host === 'salfa.my.id' || host.endsWith('.salfa.my.id')) return null;
    // A copied LAN web link supplies the IP only. No HTTP request or HTTP origin is emitted.
    if (match[1]?.toLowerCase() === 'http') {
      if (!portal || match[2].replace(/:80$/, '') !== host ||
          !/^(10\.\d+|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d+\.\d+$/.test(host)) return null;
      u.port = '';
    }
    return { origin: u.origin, role: role ?? portal };
  } catch { return null; }
}

export function normalizeMobileOrigin(value: unknown): string | null {
  return pairingTarget(value)?.origin ?? null;
}
export function mobilePairingPayload(value: unknown, role?: unknown): string | null {
  const target = pairingTarget(value, role);
  return target ? JSON.stringify({ product: MOBILE_PRODUCT, apiVersion: MOBILE_API_VERSION, ...target }) : null;
}
