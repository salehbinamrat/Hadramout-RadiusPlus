/**
 * FreeRADIUS BlastRADIUS (CVE-2024-3596 / RFC 2865) Policy & Secret Redaction Utilities
 * Hadramout RADIUS — Independent implementation following FreeRADIUS 3.2.5+ & Oxidized patterns
 *
 * Defaults preserve full RouterOS v6 compatibility (`no`) while allowing operators on
 * patched RouterOS v7.15.3+ fleets to opt into `auto` or `yes` via explicit environment variables.
 */

export type RadiusMessageAuthPolicy = 'no' | 'auto' | 'yes';

export interface BlastRadiusPolicyConfig {
  requireMessageAuthenticator: RadiusMessageAuthPolicy;
  limitProxyState: RadiusMessageAuthPolicy;
  hardened: boolean;
  recommendationAr: string;
}

function parsePolicyValue(raw: string | undefined): RadiusMessageAuthPolicy {
  const normalized = String(raw || '').trim().toLowerCase();
  if (normalized === 'yes' || normalized === 'true' || normalized === '1') return 'yes';
  if (normalized === 'auto') return 'auto';
  return 'no';
}

/**
 * Resolve FreeRADIUS client directives for BlastRADIUS mitigation without breaking RouterOS v6.
 */
export function resolveBlastRadiusPolicy(
  env: Record<string, string | undefined> = process.env,
): BlastRadiusPolicyConfig {
  const requireMessageAuthenticator = parsePolicyValue(
    env.FREERADIUS_REQUIRE_MESSAGE_AUTHENTICATOR,
  );
  const limitProxyState = parsePolicyValue(env.FREERADIUS_LIMIT_PROXY_STATE);
  const hardened = requireMessageAuthenticator !== 'no';

  const recommendationAr = hardened
    ? `حماية BlastRADIUS مفعّلة (require_message_authenticator=${requireMessageAuthenticator}، limit_proxy_state=${limitProxyState}) — متوافقة مع RouterOS 7.15.3+ وFreeRADIUS 3.2.5+.`
    : 'وضع التوافق الكامل مع RouterOS v6 مفعّل (require_message_authenticator=no). عند ترقية جميع الراوترات إلى RouterOS 7.15.3+ يُوصى بضبط FREERADIUS_REQUIRE_MESSAGE_AUTHENTICATOR=auto عبر شبكة VPN خاصة.';

  return {
    requireMessageAuthenticator,
    limitProxyState,
    hardened,
    recommendationAr,
  };
}

const REDACTED_MARKER = '[REDACTED]';

const SECRET_PATTERNS: RegExp[] = [
  // Key-value pairs in CLI, MikroTik export, RADIUS config, or query strings
  /(\b(?:secret|shared[-_]?secret|password|passwd|passphrase|api[-_]?key|access[-_]?token|auth[-_]?token|private[-_]?key)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;}\]]+)/gi,
  // Bearer / Basic authorization headers
  /(\bAuthorization\s*:\s*(?:Bearer|Basic)\s+)[^\s,;}\]]+/gi,
  // Database / URL credentials (scheme://user:pass@host)
  /([a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:)[^@\s/]+(@)/gi,
];

/**
 * Redact known secret values and common credential patterns from diagnostic output
 * or router configuration snapshots (inspired by Oxidized secret-stripping discipline).
 */
export function redactSensitiveSecrets(
  input: string | null | undefined,
  knownSecrets: Array<string | null | undefined> = [],
): string {
  if (!input) return '';
  let sanitized = String(input);

  // 1. Replace exact known secrets first (minimum length 4 to avoid masking short tokens/numbers)
  const uniqueSecrets = Array.from(
    new Set(
      knownSecrets
        .map((s) => (typeof s === 'string' ? s.trim() : ''))
        .filter((s) => s.length >= 4),
    ),
  ).sort((a, b) => b.length - a.length);

  for (const secret of uniqueSecrets) {
    sanitized = sanitized.split(secret).join(REDACTED_MARKER);
  }

  // 2. Redact structured credential patterns
  sanitized = sanitized.replace(SECRET_PATTERNS[0], `$1${REDACTED_MARKER}`);
  sanitized = sanitized.replace(SECRET_PATTERNS[1], `$1${REDACTED_MARKER}`);
  sanitized = sanitized.replace(SECRET_PATTERNS[2], `$1${REDACTED_MARKER}$2`);

  return sanitized;
}
