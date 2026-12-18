/**
 * Arabic-Indic / Persian Digits Normalization Utility
 * Hadramout RADIUS — RTL + English Digits (0-9) Standard
 *
 * Converts Arabic-Indic (٠-٩) and Extended Arabic-Indic (۰-۹) digits to
 * standard ASCII English digits (0-9) for vouchers, prices, IP/MAC addresses,
 * and technical inputs while preserving RTL Arabic labels.
 */

const ARABIC_INDIC = '٠١٢٣٤٥٦٧٨٩';
const PERSIAN_INDIC = '۰۱۲۳۴۵۶۷۸۹';

export function toEnglishDigits(input: string | number | null | undefined): string {
  if (input === null || input === undefined) return '';
  return String(input).replace(/[٠-٩۰-۹]/g, (ch) => {
    const arIdx = ARABIC_INDIC.indexOf(ch);
    if (arIdx !== -1) return String(arIdx);
    const faIdx = PERSIAN_INDIC.indexOf(ch);
    if (faIdx !== -1) return String(faIdx);
    return ch;
  });
}

export function formatTechnicalNumber(value: number | bigint | string, decimals?: number): string {
  const normalized = toEnglishDigits(String(value));
  const num = Number(normalized);
  if (!Number.isFinite(num)) return normalized;
  if (typeof decimals === 'number') {
    return num.toLocaleString('en-US', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  }
  return num.toLocaleString('en-US');
}
