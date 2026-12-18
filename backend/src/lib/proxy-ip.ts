/**
 * Trusted Proxy Client IP Extraction & Bounded TTL Rate Limiter
 * Hadramout RADIUS — P0 Security Hardening
 *
 * Prevents X-Forwarded-For IP spoofing by preferring proxy-overwritten X-Real-IP
 * or walking X-Forwarded-For from the right while stripping trusted proxy hops.
 */

export interface HeaderReader {
  get(name: string): string | null;
}

const DEFAULT_TRUSTED_PROXIES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

function normalizeIp(raw: string | null | undefined): string {
  if (!raw) return '';
  let ip = raw.trim();
  if (!ip) return '';
  if (ip.startsWith('::ffff:')) {
    ip = ip.slice(7);
  }
  // Reject malformed header injection values
  if (!/^[0-9a-fA-F:.]{2,45}$/.test(ip)) return '';
  return ip;
}

export function parseTrustedProxies(envValue?: string): Set<string> {
  const set = new Set<string>(DEFAULT_TRUSTED_PROXIES);
  if (!envValue) return set;
  for (const part of envValue.split(',')) {
    const normalized = normalizeIp(part);
    if (normalized) set.add(normalized);
  }
  return set;
}

/**
 * Extract the real client IP safely behind Nginx / trusted reverse proxy.
 *
 * Security model:
 * 1. Prefer `x-real-ip` when set by Nginx (`proxy_set_header X-Real-IP $remote_addr;`).
 * 2. Otherwise inspect `x-forwarded-for` from RIGHT to LEFT, skipping configured
 *    trusted proxy IPs so a client-spoofed leftmost header cannot bypass rate limits
 *    or forge an isolated subnet IP.
 */
export function extractTrustedClientIp(
  headers: HeaderReader,
  trustedProxiesEnv: string | undefined = process.env.TRUSTED_PROXIES,
): string {
  const trustedProxies = parseTrustedProxies(trustedProxiesEnv);

  const realIp = normalizeIp(headers.get('x-real-ip'));
  if (realIp && !trustedProxies.has(realIp)) {
    return realIp;
  }

  const forwarded = headers.get('x-forwarded-for');
  if (forwarded) {
    const hops = forwarded
      .split(',')
      .map((part) => normalizeIp(part))
      .filter(Boolean);

    // Walk right-to-left: the rightmost non-trusted hop was appended by our trusted proxy
    for (let i = hops.length - 1; i >= 0; i--) {
      if (!trustedProxies.has(hops[i])) {
        return hops[i];
      }
    }

    if (hops.length > 0) {
      return hops[hops.length - 1];
    }
  }

  return realIp || '';
}

export class BoundedRateLimiter {
  private readonly store = new Map<string, { count: number; resetAt: number }>();
  private readonly maxEntries: number;

  constructor(maxEntries = 10_000) {
    this.maxEntries = maxEntries;
  }

  check(key: string, max: number, windowMs: number, now = Date.now()): boolean {
    if (this.store.size >= this.maxEntries) {
      this.evictExpired(now);
      if (this.store.size >= this.maxEntries) {
        // Evict oldest entry to guarantee bounded memory under scan floods
        const oldestKey = this.store.keys().next().value;
        if (oldestKey !== undefined) {
          this.store.delete(oldestKey);
        }
      }
    }

    const entry = this.store.get(key);
    if (!entry || now > entry.resetAt) {
      this.store.set(key, { count: 1, resetAt: now + windowMs });
      return true;
    }

    if (entry.count >= max) return false;
    entry.count++;
    return true;
  }

  evictExpired(now = Date.now()): number {
    let removed = 0;
    for (const [k, v] of this.store.entries()) {
      if (now > v.resetAt) {
        this.store.delete(k);
        removed++;
      }
    }
    return removed;
  }

  get size(): number {
    return this.store.size;
  }
}
