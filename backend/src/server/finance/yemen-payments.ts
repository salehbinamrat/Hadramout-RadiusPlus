export type SupportedCurrency = 'YER' | 'SAR' | 'USD';

export interface YemenPaymentProvider {
  code: string;
  nameAr: string;
  nameEn: string;
  category: 'bank' | 'ewallet';
  referenceMinLength: number;
  referenceMaxLength: number;
  accountHint: string;
}

export const YEMEN_PAYMENT_PROVIDERS: readonly YemenPaymentProvider[] = [
  {
    code: 'kuraimi',
    nameAr: 'بنك الكريمي الإسلامي',
    nameEn: 'Al-Kuraimi Islamic Bank',
    category: 'bank',
    referenceMinLength: 6,
    referenceMaxLength: 24,
    accountHint: 'رقم الحساب أو رقم المميز (حسابي)',
  },
  {
    code: 'jawali',
    nameAr: 'محفظة جوالي',
    nameEn: 'Jawali Wallet',
    category: 'ewallet',
    referenceMinLength: 6,
    referenceMaxLength: 20,
    accountHint: 'رقم المحفظة اليمني (+967 7XXXXXXXX)',
  },
  {
    code: 'onecash',
    nameAr: 'ون كاش (OneCash)',
    nameEn: 'OneCash Yemen',
    category: 'ewallet',
    referenceMinLength: 6,
    referenceMaxLength: 20,
    accountHint: 'رقم محفظة ون كاش (+967 7XXXXXXXX)',
  },
  {
    code: 'floosak',
    nameAr: 'فلوسك (Floosak)',
    nameEn: 'Floosak Wallet',
    category: 'ewallet',
    referenceMinLength: 6,
    referenceMaxLength: 20,
    accountHint: 'رقم محفظة فلوسك (+967 7XXXXXXXX)',
  },
  {
    code: 'cash_ye',
    nameAr: 'كاش (Cash)',
    nameEn: 'Cash E-Wallet',
    category: 'ewallet',
    referenceMinLength: 6,
    referenceMaxLength: 20,
    accountHint: 'رقم محفظة كاش (+967 7XXXXXXXX)',
  },
  {
    code: 'tadhamon',
    nameAr: 'بنك التضامن',
    nameEn: 'Tadhamon Bank',
    category: 'bank',
    referenceMinLength: 6,
    referenceMaxLength: 24,
    accountHint: 'رقم الحساب البنكي في بنك التضامن',
  },
  {
    code: 'ykb',
    nameAr: 'بنك اليمن والكويت',
    nameEn: 'Yemen Kuwait Bank',
    category: 'bank',
    referenceMinLength: 6,
    referenceMaxLength: 24,
    accountHint: 'رقم الحساب في بنك اليمن والكويت',
  },
  {
    code: 'saba',
    nameAr: 'بنك سبأ الإسلامي',
    nameEn: 'Saba Islamic Bank',
    category: 'bank',
    referenceMinLength: 6,
    referenceMaxLength: 24,
    accountHint: 'رقم الحساب في بنك سبأ الإسلامي',
  },
] as const;

const ARABIC_INDIC_MAP: Record<string, string> = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
  '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
};

/**
 * Converts Arabic-Indic / Persian numerals to ASCII 0-9, strips spaces/dashes,
 * and uppercases alphanumeric transfer reference codes for reliable deduplication.
 */
export function normalizePaymentReference(raw: string): string {
  const ascii = raw.replace(/[٠-٩۰-۹]/g, (ch) => ARABIC_INDIC_MAP[ch] ?? ch);
  return ascii.replace(/[\s\-_]+/g, '').trim().toUpperCase();
}

export interface ReferenceValidationResult {
  valid: boolean;
  normalized: string;
  error?: string;
}

export function validateYemenPaymentReference(
  rawReference: string,
  providerCode?: string,
): ReferenceValidationResult {
  const normalized = normalizePaymentReference(rawReference || '');
  const provider = providerCode
    ? YEMEN_PAYMENT_PROVIDERS.find((p) => p.code === providerCode)
    : undefined;

  const minLen = provider?.referenceMinLength ?? 6;
  const maxLen = provider?.referenceMaxLength ?? 28;

  if (!normalized) {
    return { valid: false, normalized, error: 'رقم المرجع / الحوالة مطلوب.' };
  }
  if (!/^[A-Z0-9]+$/.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: 'رقم المرجع يجب أن يحتوي على أرقام وحروف إنجليزية فقط.',
    };
  }
  if (normalized.length < minLen || normalized.length > maxLen) {
    return {
      valid: false,
      normalized,
      error: `طول رقم المرجع يجب أن يكون بين ${minLen} و ${maxLen} خانة.`,
    };
  }
  return { valid: true, normalized };
}

/**
 * Exchange rates expressed as YER per 1 unit of foreign currency.
 * Example: { SAR: 430, USD: 1620 } means 1 SAR = 430 YER, 1 USD = 1620 YER.
 */
export interface ExchangeRateTable {
  SAR: number;
  USD: number;
}

function assertPositiveFinite(value: number, label: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`Invalid ${label}: must be a positive finite number`);
  }
}

export function convertCurrency(
  amount: number,
  from: SupportedCurrency,
  to: SupportedCurrency,
  rates: ExchangeRateTable,
): number {
  if (!Number.isFinite(amount) || amount < 0) {
    throw new Error('Invalid amount: must be a non-negative finite number');
  }
  assertPositiveFinite(rates.SAR, 'SAR rate');
  assertPositiveFinite(rates.USD, 'USD rate');

  if (from === to) {
    return to === 'YER' ? Math.round(amount) : Math.round(amount * 100) / 100;
  }

  const rateToYer: Record<SupportedCurrency, number> = {
    YER: 1,
    SAR: rates.SAR,
    USD: rates.USD,
  };

  const amountInYer = amount * rateToYer[from];
  const converted = amountInYer / rateToYer[to];

  return to === 'YER'
    ? Math.round(converted)
    : Math.round((converted + Number.EPSILON) * 100) / 100;
}

export function formatMultiCurrency(amount: number, currency: SupportedCurrency): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  if (currency === 'YER') {
    return `${Math.round(safe).toLocaleString('en-US')} ر.ي`;
  }
  const formatted = safe.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return currency === 'SAR' ? `${formatted} ر.س` : `$${formatted}`;
}
