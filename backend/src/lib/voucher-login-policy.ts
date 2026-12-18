/**
 * Voucher Login Policy & Credential Normalization
 * Hadramout RADIUS — P0 Login Modes
 *
 * Rules:
 * - Supports 3 real modes: 'username_only' / 'username-only', 'same', 'different'
 * - Normalizes Arabic-Indic (٠-٩) and Persian (۰-۹) digits in USERNAME/PREFIX only
 * - Preserves PASSWORD verbatim (never trims whitespace or changes character case)
 */

export type VoucherLoginMode = 'username_only' | 'username-only' | 'same' | 'different';

const ARABIC_INDIC_ZERO = 0x0660;
const PERSIAN_ZERO = 0x06f0;

/**
 * Convert Arabic-Indic (٠-٩) and Eastern Arabic/Persian (۰-۹) digits to ASCII 0-9.
 */
export function normalizeArabicNumerals(raw: string): string {
  if (typeof raw !== 'string') return '';
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code >= ARABIC_INDIC_ZERO && code <= ARABIC_INDIC_ZERO + 9) {
      out += String(code - ARABIC_INDIC_ZERO);
    } else if (code >= PERSIAN_ZERO && code <= PERSIAN_ZERO + 9) {
      out += String(code - PERSIAN_ZERO);
    } else {
      out += raw[i];
    }
  }
  return out;
}

/**
 * Convert Arabic-Indic (٠-٩) and Eastern Arabic/Persian (۰-۹) digits to ASCII 0-9 and trim.
 * Applied ONLY to usernames/voucher codes, never to passwords.
 */
export function normalizeVoucherUsername(raw: string): string {
  return normalizeArabicNumerals(raw).trim();
}

export interface ResolvedVoucherCredentials {
  ok: boolean;
  username?: string;
  password?: string;
  error?: string;
}

/**
 * Resolve & validate voucher login credentials without altering password case or spaces.
 */
export function resolveVoucherCredentials(
  mode: VoucherLoginMode,
  rawUsername: string,
  rawPassword?: string | null,
): ResolvedVoucherCredentials {
  const username = normalizeVoucherUsername(rawUsername);
  if (!username) {
    return { ok: false, error: 'أدخل اسم المستخدم.' };
  }

  if (mode === 'username-only' || mode === 'username_only') {
    // Username-only does not force an unannounced password; empty password is valid in RADIUS authorize
    return { ok: true, username, password: '' };
  }

  if (mode !== 'same' && mode !== 'different') {
    return { ok: false, error: 'نمط تسجيل الدخول غير صالح.' };
  }

  if (typeof rawPassword !== 'string' || rawPassword.length === 0) {
    return { ok: false, error: 'أدخل كلمة المرور.' };
  }

  if (mode === 'same' && rawPassword !== username) {
    return { ok: false, error: 'يجب أن يتطابق اسم المستخدم وكلمة المرور.' };
  }

  if (mode === 'different' && rawPassword === username) {
    return { ok: false, error: 'يجب أن تختلف كلمة المرور عن اسم المستخدم.' };
  }

  // Return rawPassword untouched (preserve whitespace and case)
  return { ok: true, username, password: rawPassword };
}
