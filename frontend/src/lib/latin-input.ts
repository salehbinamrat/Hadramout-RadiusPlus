/**
 * Hadramout RADIUS — Latin / English Input Policy Helpers
 *
 * Allows English letters (A-Z, a-z), Western digits (0-9), and safe technical
 * punctuation inside an Arabic RTL interface (especially for voucher creation,
 * prefixes, batch codes, usernames, passwords, IP addresses, and ports).
 */

const ARABIC_INDIC_MAP: Record<string, string> = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
  '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
};

/**
 * Converts Arabic-Indic (٠-٩) and Persian (۰-۹) digits into Western/English
 * digits (0-9) while preserving all English letters and other characters.
 */
export function normalizeLatinDigits(value: string): string {
  return value.replace(/[٠-٩۰-۹]/g, (ch) => ARABIC_INDIC_MAP[ch] ?? ch);
}

/**
 * Sanitizes voucher prefix input so admins can freely type English letters
 * (A-Z, a-z), English digits (0-9), and safe separators (-, _, .) without
 * accidentally introducing Arabic letters or spaces that break RADIUS/MikroTik.
 */
export function sanitizeVoucherPrefix(value: string, maxLength = 5): string {
  return normalizeLatinDigits(value)
    .replace(/[^A-Za-z0-9._-]/g, '')
    .slice(0, maxLength);
}

/**
 * Sanitizes batch code / voucher identifier input for English letters,
 * Western digits, and safe separators (-, _, .).
 */
export function sanitizeBatchCode(value: string, maxLength = 64): string {
  return normalizeLatinDigits(value)
    .replace(/[^A-Za-z0-9._-]/g, '')
    .slice(0, maxLength);
}

/**
 * Sanitizes numeric-only inputs (quantity, code length, port) while
 * accepting both English digits and Arabic-Indic keyboard numerals.
 */
export function sanitizeIntegerInput(value: string): string {
  return normalizeLatinDigits(value).replace(/[^0-9]/g, '');
}

/**
 * Reusable props for English/Latin LTR input fields inside Arabic RTL pages.
 */
export const LTR_ENGLISH_INPUT_PROPS = {
  dir: 'ltr' as const,
  lang: 'en',
  spellCheck: false,
  autoCapitalize: 'off',
  autoCorrect: 'off',
} as const;
