/**
 * Centralized 64-bit RADIUS Quota, Gigawords & Idempotent Accounting Engine
 * Hadramout RADIUS — P0 Core Engine
 *
 * Pure, deterministic domain logic with BigInt precision (100 MB .. 1 TB+ safe).
 * Unit Standard:
 *  - Binary (IEC): 1 KiB = 1,024 B | 1 MiB = 1,048,576 B | 1 GiB = 1,073,741,824 B | 1 TiB = 1,099,511,627,776 B
 *  - Decimal (SI): 1 KB  = 1,000 B | 1 MB  = 1,000,000 B | 1 GB  = 1,000,000,000 B | 1 TB  = 1,000,000,000,000 B
 *  - RADIUS / MikroTik Gigawords always uses 2^32 = 4,294,967,296 bytes (4 GiB) per Gigaword.
 */

export const UINT32_MODULO = 4294967296n; // 2^32 bytes (4 GiB)
export const BYTES_PER_MIB = 1048576n; // 1024^2
export const BYTES_PER_GIB = 1073741824n; // 1024^3
export const BYTES_PER_TIB = 1099511627776n; // 1024^4
export const BYTES_PER_MB_DECIMAL = 1000000n;
export const BYTES_PER_GB_DECIMAL = 1000000000n;
export const BYTES_PER_TB_DECIMAL = 1000000000000n;

export type VoucherLoginMode = 'username_only' | 'same' | 'different';

export type VoucherExpiryReason =
  | 'DATA_QUOTA_EXCEEDED'
  | 'USAGE_DURATION_EXCEEDED'
  | 'CALENDAR_EXPIRED'
  | 'ADMIN_DISABLED'
  | 'SIMULTANEOUS_LIMIT'
  | 'ROUTER_SCOPE_DENIED'
  | 'INVALID_QUOTA_CONFIG'
  | 'INVALID_CREDENTIAL_CONFIG'
  | 'INVALID_VALIDITY_CONFIG'
  | 'INVALID_ACCOUNT_CONFIG';

export interface AccountingPacketSample {
  sessionKey: string; // acctuniqueid || acctsessionid
  inputOctets?: bigint | number | string | null;
  outputOctets?: bigint | number | string | null;
  inputGigawords?: bigint | number | string | null;
  outputGigawords?: bigint | number | string | null;
  sessionTimeSeconds?: number | string | null;
}

export interface SessionUsageSnapshot {
  inputBytes: bigint;
  outputBytes: bigint;
  totalBytes: bigint;
  sessionTimeSeconds: number;
}

export interface VoucherQuotaInput {
  code: string;
  password?: string | null;
  voucherType?: VoucherLoginMode | string | null;
  status: string;
  now: Date;
  firstLoginAt?: Date | null;
  expiresAt?: Date | null;
  usageQuotaBytes?: bigint | number | string | null;
  /** True when the profile explicitly has a finite data cap (prevents accidental unlimited fallback) */
  isLimitedQuotaProfile?: boolean;
  usageDurationSeconds?: number | null;
  sharedUsers?: number | null;
  activeSessionCount?: number;
  /** Persistent archived consumption from radacct_usage_archive (survives radacct retention pruning) */
  archivedBytes?: bigint | number | string | null;
  archivedDurationSeconds?: number | null;
  /** Optional router scope enforcement */
  assignedRouterNasIps?: string[] | null;
  requestNasIp?: string | null;
  /** Profile speed string (to detect open-speed profiles) */
  speed?: string | null;
  /** Raw samples or an exact aggregation of the persisted unique session rows. */
  sessions: AccountingPacketSample[] | { totalBytes: bigint; totalSessionTimeSeconds: number };
}

export interface MikrotikByteLimitAttrs {
  totalLimitLow: string;
  totalLimitGigawords: string;
}

export interface VoucherAuthorizationDecision {
  allowed: boolean;
  reason?: VoucherExpiryReason;
  replyMessage?: string;
  loginMode: VoucherLoginMode;
  password: string;
  isOpenSpeed: boolean;
  usedBytes: bigint;
  remainingBytes: bigint | null; // null = unlimited
  usedDurationSeconds: number;
  remainingDurationSeconds: number | null; // null = unlimited
  calendarRemainingSeconds: number | null;
  effectiveSessionTimeoutSeconds: number | null;
  mikrotikByteLimits: MikrotikByteLimitAttrs | null;
}

export function normalizeVoucherLoginMode(value: string | null | undefined): VoucherLoginMode {
  const v = String(value || '').trim().toLowerCase();
  if (v === 'username_only' || v === 'username-only' || v === 'user_only' || v === 'no_password') {
    return 'username_only';
  }
  if (v === 'different' || v === 'separate' || v === 'user_pass') {
    return 'different';
  }
  return 'same';
}

/**
 * Detect whether a profile speed specification represents an open/unlimited speed.
 * Open-speed profiles must NOT emit a 0/0 Mikrotik-Rate-Limit attribute.
 */
export function isOpenSpeedProfile(speed: string | null | undefined): boolean {
  if (!speed) return true;
  const s = speed.trim().toLowerCase();
  return (
    s === '' ||
    s === 'unlimited' ||
    s === 'open' ||
    s === 'none' ||
    s === '0' ||
    s === '0/0' ||
    s === '0m/0m' ||
    s === '0k/0k' ||
    s === 'مفتوحة' ||
    s === 'مفتوح' ||
    s === 'غير محدودة' ||
    s === 'غير محدود'
  );
}

/**
 * Safely parse non-negative integer/BigInt values from RADIUS or DB fields.
 */
export function toNonNegativeBigInt(value: bigint | number | string | null | undefined): bigint {
  if (value === null || value === undefined || value === '') return 0n;
  if (typeof value === 'bigint') return value > 0n ? value : 0n;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return 0n;
    return BigInt(Math.floor(value));
  }
  const trimmed = String(value).trim();
  if (!/^\d+$/.test(trimmed)) return 0n;
  return BigInt(trimmed);
}

export function toNonNegativeInt(value: number | string | null | undefined): number {
  if (value === null || value === undefined || value === '') return 0;
  const num = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.floor(num);
}

/**
 * Format 64-bit byte count using unified binary IEC units (GiB/MiB/TiB) with English digits 0-9.
 */
export function formatQuotaBytes(bytes: bigint | number | null | undefined, standard: 'IEC' | 'SI' = 'IEC'): string {
  if (bytes === null || bytes === undefined) return 'غير محدود';
  const b = toNonNegativeBigInt(bytes);
  if (b === 0n) return '0 B';
  const divisor = standard === 'IEC' ? 1024 : 1000;
  const units = standard === 'IEC' ? ['B', 'KiB', 'MiB', 'GiB', 'TiB'] : ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = Number(b);
  let idx = 0;
  while (val >= divisor && idx < units.length - 1) {
    val /= divisor;
    idx++;
  }
  const formatted = val >= 100 ? val.toFixed(0) : val >= 10 ? val.toFixed(1) : val.toFixed(2);
  return `${formatted.replace(/\.00$/, '').replace(/(\.\d)0$/, '$1')} ${units[idx]}`;
}

/**
 * Combine 32-bit RADIUS octets + Gigawords into exact 64-bit BigInt bytes.
 * If octets already exceeds 2^32 (as stored in MariaDB radacct BIGINT columns),
 * and gigawords is 0/omitted, preserves the full 64-bit value directly.
 */
export function combineOctetsAndGigawords(
  octets: bigint | number | string | null | undefined,
  gigawords?: bigint | number | string | null | undefined,
): bigint {
  const low = toNonNegativeBigInt(octets);
  const high = toNonNegativeBigInt(gigawords);
  if (high === 0n) return low;
  // Guard against double-counting if DB already folded gigawords into low
  if (low >= UINT32_MODULO) return low;
  return high * UINT32_MODULO + low;
}

/**
 * Split a 64-bit remaining byte quota into MikroTik RADIUS reply attributes:
 * - Mikrotik-Total-Limit (lower 32 bits)
 * - Mikrotik-Total-Limit-Gigawords (upper 32 bits, when >= 4 GiB)
 */
export function splitMikrotikTotalLimit(remainingBytes: bigint): MikrotikByteLimitAttrs {
  const safe = remainingBytes > 0n ? remainingBytes : 0n;
  const gigawords = safe / UINT32_MODULO;
  const low = safe % UINT32_MODULO;
  return {
    totalLimitLow: low.toString(),
    totalLimitGigawords: gigawords.toString(),
  };
}

/**
 * Convert profile usageDuration + unit into total seconds.
 */
export function durationToSeconds(
  value: number | null | undefined,
  unit: string | null | undefined,
): number | null {
  if (value === null || value === undefined) return null;
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error('Invalid finite usage duration');
  }
  if (value > Math.floor(Number.MAX_SAFE_INTEGER / 2592000)) {
    throw new Error('Usage duration exceeds safe integer range');
  }
  switch ((unit || 'HOURS').toUpperCase()) {
    case 'MINUTES':
      return value * 60;
    case 'HOURS':
      return value * 3600;
    case 'DAYS':
      return value * 86400;
    case 'MONTHS':
      return value * 30 * 86400;
    default:
      throw new Error('Unknown usage duration unit');
  }
}

/**
 * Idempotent high-water-mark aggregation across accounting packets/sessions.
 *
 * Guarantees:
 * - Duplicate packets for the same sessionKey never double-deduct usage.
 * - Out-of-order / stale packets with lower counters never reduce recorded usage.
 * - Reconnects (new sessionKey) accumulate monotonically across sessions.
 */
export function aggregateSessionsIdempotently(
  samples: AccountingPacketSample[],
): {
  perSession: Map<string, SessionUsageSnapshot>;
  totalInputBytes: bigint;
  totalOutputBytes: bigint;
  totalBytes: bigint;
  totalSessionTimeSeconds: number;
} {
  const perSession = new Map<string, SessionUsageSnapshot>();

  for (const sample of samples) {
    const key = (sample.sessionKey || '').trim();
    if (!key) continue;

    const inBytes = combineOctetsAndGigawords(sample.inputOctets, sample.inputGigawords);
    const outBytes = combineOctetsAndGigawords(sample.outputOctets, sample.outputGigawords);
    const duration = toNonNegativeInt(sample.sessionTimeSeconds);

    const prev = perSession.get(key);
    if (!prev) {
      perSession.set(key, {
        inputBytes: inBytes,
        outputBytes: outBytes,
        totalBytes: inBytes + outBytes,
        sessionTimeSeconds: duration,
      });
    } else {
      const nextIn = inBytes > prev.inputBytes ? inBytes : prev.inputBytes;
      const nextOut = outBytes > prev.outputBytes ? outBytes : prev.outputBytes;
      const nextTime = duration > prev.sessionTimeSeconds ? duration : prev.sessionTimeSeconds;
      perSession.set(key, {
        inputBytes: nextIn,
        outputBytes: nextOut,
        totalBytes: nextIn + nextOut,
        sessionTimeSeconds: nextTime,
      });
    }
  }

  let totalInputBytes = 0n;
  let totalOutputBytes = 0n;
  let totalSessionTimeSeconds = 0;

  for (const snap of perSession.values()) {
    totalInputBytes += snap.inputBytes;
    totalOutputBytes += snap.outputBytes;
    totalSessionTimeSeconds += snap.sessionTimeSeconds;
  }

  return {
    perSession,
    totalInputBytes,
    totalOutputBytes,
    totalBytes: totalInputBytes + totalOutputBytes,
    totalSessionTimeSeconds,
  };
}

/**
 * Evaluate full RADIUS voucher authorization decision, returning exact remaining
 * quota, duration, calendar timeout, loginMode/password (supporting username_only,
 * same, and different modes), open-speed detection, and distinct Arabic rejection reasons.
 */
export function evaluateVoucherAuthorization(
  input: VoucherQuotaInput,
): VoucherAuthorizationDecision {
  const loginMode = normalizeVoucherLoginMode(input.voucherType);
  const isOpenSpeed = isOpenSpeedProfile(input.speed);

  // Never reinterpret corrupt explicit credentials as a usable password.
  // The omitted mode is the legacy pure-helper default; stored vouchers have an explicit mode.
  const rawMode = String(input.voucherType ?? 'same').trim().toLowerCase();
  const knownMode = ['same', 'username_only', 'username-only', 'user_only', 'no_password',
    'different', 'separate', 'user_pass'].includes(rawMode);
  const invalidCredentials = !knownMode || !input.code ||
    (loginMode === 'different' && (typeof input.password !== 'string' || !input.password.length || input.password === input.code)) ||
    (loginMode === 'same' && input.password !== null && input.password !== undefined &&
      input.password !== '' && input.password !== input.code);
  const password = loginMode === 'username_only' ? '' :
    loginMode === 'same' ? input.code : (input.password ?? '');

  const aggregated = Array.isArray(input.sessions) ? aggregateSessionsIdempotently(input.sessions) : input.sessions;
  if (typeof aggregated.totalBytes !== 'bigint' || aggregated.totalBytes < 0n ||
      !Number.isSafeInteger(aggregated.totalSessionTimeSeconds) || aggregated.totalSessionTimeSeconds < 0)
    throw new Error('Invalid session usage');
  const archivedBytes = toNonNegativeBigInt(input.archivedBytes);
  const archivedDurationSeconds = toNonNegativeInt(input.archivedDurationSeconds);

  const totalUsedBytes = aggregated.totalBytes + archivedBytes;
  const totalUsedDurationSeconds = aggregated.totalSessionTimeSeconds + archivedDurationSeconds;

  const hasExplicitQuota = input.usageQuotaBytes !== null && input.usageQuotaBytes !== undefined;
  const quotaLimit = hasExplicitQuota ? toNonNegativeBigInt(input.usageQuotaBytes) : null;

  // Reject invalid credentials, corrupt dates and imprecise numeric quotas.
  // A null data cap is unlimited only when the profile explicitly has no limit.
  const invalidValidity = !Number.isFinite(input.now.getTime()) ||
    (input.expiresAt != null && !Number.isFinite(input.expiresAt.getTime())) ||
    (input.usageDurationSeconds != null &&
      (!Number.isSafeInteger(input.usageDurationSeconds) || input.usageDurationSeconds <= 0));
  const normalizedStatus = (input.status || '').toUpperCase();
  const invalidStatus = !['WAITING', 'ACTIVE', 'SOLD', 'EXPIRED', 'DISABLED', 'SUSPENDED', 'BLOCKED'].includes(normalizedStatus);
  // Missing archive rows are valid; malformed persisted values must not become zero usage.
  const archive = input.archivedBytes;
  const invalidArchive = (archive != null && (
    (typeof archive === 'number' && (!Number.isSafeInteger(archive) || archive < 0)) ||
    (typeof archive === 'bigint' && archive < 0n) ||
    (typeof archive === 'string' && !/^\d+$/.test(archive.trim()))
  )) || (input.archivedDurationSeconds != null &&
    (!Number.isSafeInteger(input.archivedDurationSeconds) || input.archivedDurationSeconds < 0));
  const invalidQuota = ((input.isLimitedQuotaProfile || hasExplicitQuota) && (quotaLimit === null || quotaLimit <= 0n)) ||
    (typeof input.usageQuotaBytes === 'number' && !Number.isSafeInteger(input.usageQuotaBytes));
  if (invalidCredentials || invalidValidity || invalidQuota || invalidStatus || invalidArchive) {
    return {
      allowed: false,
      reason: invalidCredentials ? 'INVALID_CREDENTIAL_CONFIG' : invalidValidity ? 'INVALID_VALIDITY_CONFIG' : invalidStatus ? 'INVALID_ACCOUNT_CONFIG' : 'INVALID_QUOTA_CONFIG',
      replyMessage: invalidCredentials ? 'بيانات الكرت غير مكتملة أو غير متطابقة' :
        invalidValidity ? 'خطأ في إعداد صلاحية الكرت - يرجى مراجعة الإدارة' :
          invalidStatus ? 'حالة الكرت غير صالحة - يرجى مراجعة الإدارة' :
            'خطأ في إعداد رصيد البيانات للكرت - يرجى مراجعة الإدارة',
      loginMode,
      password,
      isOpenSpeed,
      usedBytes: totalUsedBytes,
      remainingBytes: 0n,
      usedDurationSeconds: totalUsedDurationSeconds,
      remainingDurationSeconds: null,
      calendarRemainingSeconds: null,
      effectiveSessionTimeoutSeconds: 0,
      mikrotikByteLimits: null,
    };
  }

  const remainingBytes =
    quotaLimit !== null && quotaLimit > 0n
      ? quotaLimit > totalUsedBytes
        ? quotaLimit - totalUsedBytes
        : 0n
      : null;

  const durationLimit =
    input.usageDurationSeconds !== null &&
    input.usageDurationSeconds !== undefined &&
    input.usageDurationSeconds > 0
      ? Math.floor(input.usageDurationSeconds)
      : null;

  const remainingDurationSeconds =
    durationLimit !== null
      ? Math.max(0, durationLimit - totalUsedDurationSeconds)
      : null;

  const calendarRemainingSeconds = input.expiresAt
    ? Math.max(0, Math.floor((input.expiresAt.getTime() - input.now.getTime()) / 1000))
    : null;

  // 0. Router scope enforcement (when voucher is restricted to specific NAS IP(s))
  if (
    input.assignedRouterNasIps &&
    (!input.requestNasIp || !input.assignedRouterNasIps.includes(input.requestNasIp.trim()))
  ) {
    return {
      allowed: false,
      reason: 'ROUTER_SCOPE_DENIED',
      replyMessage: 'هذا الكرت غير مصرح باستخدامه على هذا الراوتر',
      loginMode,
      password,
      isOpenSpeed,
      usedBytes: totalUsedBytes,
      remainingBytes,
      usedDurationSeconds: totalUsedDurationSeconds,
      remainingDurationSeconds,
      calendarRemainingSeconds,
      effectiveSessionTimeoutSeconds: 0,
      mikrotikByteLimits: null,
    };
  }

  // 1. Admin disabled / suspended
  if (normalizedStatus === 'DISABLED' || normalizedStatus === 'SUSPENDED' || normalizedStatus === 'BLOCKED') {
    return {
      allowed: false,
      reason: 'ADMIN_DISABLED',
      replyMessage: 'تم إيقاف الكرت إدارياً - يرجى التواصل مع الإدارة',
      loginMode,
      password,
      isOpenSpeed,
      usedBytes: totalUsedBytes,
      remainingBytes,
      usedDurationSeconds: totalUsedDurationSeconds,
      remainingDurationSeconds,
      calendarRemainingSeconds,
      effectiveSessionTimeoutSeconds: 0,
      mikrotikByteLimits: null,
    };
  }

  // 2. Already expired status or calendar expiry passed
  // RADIUS Session-Timeout has whole-second precision. Never omit the limit
  // just because the finite remaining calendar validity rounds down to zero.
  if (normalizedStatus === 'EXPIRED' || calendarRemainingSeconds === 0) {
    return {
      allowed: false,
      reason: 'CALENDAR_EXPIRED',
      replyMessage: 'انتهت صلاحية الكرت',
      loginMode,
      password,
      isOpenSpeed,
      usedBytes: totalUsedBytes,
      remainingBytes,
      usedDurationSeconds: totalUsedDurationSeconds,
      remainingDurationSeconds,
      calendarRemainingSeconds: 0,
      effectiveSessionTimeoutSeconds: 0,
      mikrotikByteLimits: null,
    };
  }

  // 3. Data quota exhausted
  if (remainingBytes !== null && remainingBytes <= 0n) {
    return {
      allowed: false,
      reason: 'DATA_QUOTA_EXCEEDED',
      replyMessage: 'نفد رصيد البيانات لهذا الكرت',
      loginMode,
      password,
      isOpenSpeed,
      usedBytes: totalUsedBytes,
      remainingBytes: 0n,
      usedDurationSeconds: totalUsedDurationSeconds,
      remainingDurationSeconds,
      calendarRemainingSeconds,
      effectiveSessionTimeoutSeconds: 0,
      mikrotikByteLimits: null,
    };
  }

  // 4. Actual usage duration exhausted
  if (remainingDurationSeconds !== null && remainingDurationSeconds <= 0) {
    return {
      allowed: false,
      reason: 'USAGE_DURATION_EXCEEDED',
      replyMessage: 'انتهت مدة الاستخدام المسموحة لهذا الكرت',
      loginMode,
      password,
      isOpenSpeed,
      usedBytes: totalUsedBytes,
      remainingBytes,
      usedDurationSeconds: totalUsedDurationSeconds,
      remainingDurationSeconds: 0,
      calendarRemainingSeconds,
      effectiveSessionTimeoutSeconds: 0,
      mikrotikByteLimits: null,
    };
  }

  // 5. Simultaneous-Use limit
  const maxSessions = input.sharedUsers && input.sharedUsers > 0 ? input.sharedUsers : null;
  if (
    maxSessions !== null &&
    typeof input.activeSessionCount === 'number' &&
    input.activeSessionCount >= maxSessions
  ) {
    return {
      allowed: false,
      reason: 'SIMULTANEOUS_LIMIT',
      replyMessage: 'تم تجاوز عدد الأجهزة المسموح بها لهذا الكرت',
      loginMode,
      password,
      isOpenSpeed,
      usedBytes: totalUsedBytes,
      remainingBytes,
      usedDurationSeconds: totalUsedDurationSeconds,
      remainingDurationSeconds,
      calendarRemainingSeconds,
      effectiveSessionTimeoutSeconds: 0,
      mikrotikByteLimits: null,
    };
  }

  // Compute effective Session-Timeout = min(calendarRemaining, usageDurationRemaining)
  const timeoutCandidates: number[] = [];
  if (calendarRemainingSeconds !== null && calendarRemainingSeconds > 0) {
    timeoutCandidates.push(calendarRemainingSeconds);
  }
  if (remainingDurationSeconds !== null && remainingDurationSeconds > 0) {
    timeoutCandidates.push(remainingDurationSeconds);
  }
  const effectiveSessionTimeoutSeconds =
    timeoutCandidates.length > 0 ? Math.min(...timeoutCandidates) : null;

  const mikrotikByteLimits =
    remainingBytes !== null ? splitMikrotikTotalLimit(remainingBytes) : null;

  return {
    allowed: true,
    loginMode,
    password,
    isOpenSpeed,
    usedBytes: totalUsedBytes,
    remainingBytes,
    usedDurationSeconds: totalUsedDurationSeconds,
    remainingDurationSeconds,
    calendarRemainingSeconds,
    effectiveSessionTimeoutSeconds,
    mikrotikByteLimits,
  };
}

export type ProfileUsageUnit = 'MINUTES' | 'HOURS' | 'DAYS';

/** Existing numeric zero means unlimited only at this storage boundary. */
export function storedUsageDurationToSeconds(value: number | null, unit: string): number | null {
  return durationToSeconds(value === 0 ? null : value, unit);
}
export interface ParsedProfileUsageDuration {
  duration: number | null;
  unit: ProfileUsageUnit;
}

export function parseProfileUsageDuration(value: unknown, unit: unknown): ParsedProfileUsageDuration | null {
  const cleanUnit = unit === undefined || unit === null || unit === '' ? 'HOURS' : unit;
  if (cleanUnit !== 'MINUTES' && cleanUnit !== 'HOURS' && cleanUnit !== 'DAYS') return null;
  if (value === undefined || value === null || value === '') return { duration: null, unit: cleanUnit };
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+$/.test(value.trim()))) return null;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 2147483647) return null;
  return { duration: parsed === 0 ? null : parsed, unit: cleanUnit };
}
