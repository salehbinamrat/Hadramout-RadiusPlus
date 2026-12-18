/**
 * HttpOnly Cookie Auth Helper for Non-Admin Portals (Agent, Customer, Technician)
 * Hadramout RADIUS — Strangler Migration from localStorage to HttpOnly Cookies
 *
 * Keeps full backward compatibility with native Flutter mobile apps that send
 * `Authorization: Bearer <token>` while allowing web portals to transition to
 * XSS-resistant HttpOnly, SameSite=Lax, Secure cookies.
 */

export type PortalKind = 'agent' | 'customer' | 'technician' | 'collector';

export const PORTAL_COOKIE_NAMES: Record<PortalKind, string> = {
  agent: 'hadramout_agent_session',
  customer: 'hadramout_customer_session',
  technician: 'hadramout_technician_session',
  collector: 'hadramout_collector_session',
};

export interface CookieHeaderSource {
  get(name: string): string | null;
}

export function parseCookieHeader(cookieHeader: string | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

/**
 * Extract portal session token safely:
 * 1. Prefer HttpOnly cookie (XSS-resistant web browser sessions)
 * 2. Fall back to `Authorization: Bearer <token>` (native Flutter apps & legacy clients)
 */
export function extractPortalToken(
  portal: PortalKind,
  headers: CookieHeaderSource,
): string | null {
  const cookieName = PORTAL_COOKIE_NAMES[portal];
  const cookies = parseCookieHeader(headers.get('cookie'));
  const cookieToken = cookies[cookieName]?.trim();
  if (cookieToken) return cookieToken;

  const authHeader = headers.get('authorization') || '';
  if (authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return bearer;
  }

  return null;
}

/**
 * Keep session cookies Secure in production, including behind TLS termination.
 * Never let a client-provided forwarding header downgrade the cookie policy.
 * Direct HTTPS is also Secure in development; local HTTP fixtures remain usable.
 */
export function isSecureRequest(request: { url: string }): boolean {
  return process.env.NODE_ENV === 'production' || new URL(request.url).protocol === 'https:';
}

/**
 * Build a hardened Set-Cookie header value for portal authentication.
 */
export function buildPortalSetCookieHeader(
  portal: PortalKind,
  token: string,
  options?: { maxAgeSeconds?: number; isProduction?: boolean },
): string {
  const cookieName = PORTAL_COOKIE_NAMES[portal];
  const maxAge = options?.maxAgeSeconds ?? 7 * 24 * 60 * 60;
  const isProd = options?.isProduction ?? process.env.NODE_ENV === 'production';

  const parts = [
    `${cookieName}=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${Math.max(0, Math.floor(maxAge))}`,
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (isProd) parts.push('Secure');
  return parts.join('; ');
}

/**
 * Build a Set-Cookie header that clears the portal session cookie on logout.
 */
export function buildPortalClearCookieHeader(
  portal: PortalKind,
  isProduction = process.env.NODE_ENV === 'production',
): string {
  return buildPortalSetCookieHeader(portal, '', { maxAgeSeconds: 0, isProduction });
}
