/**
 * Asia/Aden (UTC+3, no DST) Period & Revenue Helpers — Hadramout RADIUS
 *
 * Guarantees deterministic half-open [startUtc, endExclusiveUtc) boundaries in
 * Asia/Aden time and strict YYYY-MM validation (months 01..12 only).
 */

export const ADEN_TIMEZONE = 'Asia/Aden';
export const ADEN_OFFSET_HOURS = 3;
export const ADEN_OFFSET_MS = ADEN_OFFSET_HOURS * 60 * 60 * 1000;

const MONTH_NAMES_AR = [
  'يناير',
  'فبراير',
  'مارس',
  'أبريل',
  'مايو',
  'يونيو',
  'يوليو',
  'أغسطس',
  'سبتمبر',
  'أكتوبر',
  'نوفمبر',
  'ديسمبر',
];

export interface AdenMonthRange {
  valid: true;
  year: number;
  month: number; // 1..12
  monthKey: string; // YYYY-MM
  periodLabel: string;
  startUtc: Date;
  endExclusiveUtc: Date;
  isCurrentMonth: boolean;
}

export interface InvalidMonthRange {
  valid: false;
  error: string;
}

/**
 * Returns the current YYYY-MM string in Asia/Aden (UTC+3).
 */
export function getAdenMonthKey(now: Date = new Date()): string {
  const shifted = new Date(now.getTime() + ADEN_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth() + 1;
  return `${year}-${String(month).padStart(2, '0')}`;
}

/**
 * Returns the UTC Date corresponding to 00:00:00.000 Asia/Aden on `now`'s Aden calendar date.
 */
export function startOfAdenDayUtc(now: Date = new Date()): Date {
  const shifted = new Date(now.getTime() + ADEN_OFFSET_MS);
  const midnightAdenAsUtc = Date.UTC(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth(),
    shifted.getUTCDate(),
    0,
    0,
    0,
    0,
  );
  return new Date(midnightAdenAsUtc - ADEN_OFFSET_MS);
}

/**
 * Parses an optional `month` query param (YYYY-MM) into a half-open UTC range
 * [startUtc, endExclusiveUtc) anchored strictly to Asia/Aden (UTC+3).
 */
export function parseAdenMonthRange(
  monthParam: string | null | undefined,
  now: Date = new Date(),
): AdenMonthRange | InvalidMonthRange {
  const currentMonthKey = getAdenMonthKey(now);

  let year: number;
  let month: number; // 1..12

  if (monthParam !== null && monthParam !== undefined && monthParam !== '') {
    const trimmed = monthParam.trim();
    const match = /^(\d{4})-(\d{2})$/.exec(trimmed);
    if (!match) {
      return { valid: false, error: 'صيغة الشهر غير صالحة. استخدم YYYY-MM (مثال: 2026-03).' };
    }
    year = Number.parseInt(match[1], 10);
    month = Number.parseInt(match[2], 10);
    if (year < 2000 || year > 2100 || month < 1 || month > 12) {
      return { valid: false, error: 'رقم الشهر يجب أن يكون بين 01 و 12.' };
    }
  } else {
    const [y, m] = currentMonthKey.split('-').map(Number);
    year = y;
    month = m;
  }

  const startUtc = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0) - ADEN_OFFSET_MS);
  const endExclusiveUtc = new Date(Date.UTC(year, month, 1, 0, 0, 0, 0) - ADEN_OFFSET_MS);
  const monthKey = `${year}-${String(month).padStart(2, '0')}`;

  return {
    valid: true,
    year,
    month,
    monthKey,
    periodLabel: `${MONTH_NAMES_AR[month - 1]} ${year}`,
    startUtc,
    endExclusiveUtc,
    isCurrentMonth: monthKey === currentMonthKey,
  };
}

/**
 * Combines disjoint service revenue streams without double counting.
 */
export function combineComprehensiveRevenue(streams: {
  hotspotVoucherRevenue: number;
  broadbandInvoiceRevenue: number;
  otherServiceRevenue?: number;
}) {
  const hotspot = Math.max(0, Math.round(Number(streams.hotspotVoucherRevenue) || 0));
  const broadband = Math.max(0, Math.round(Number(streams.broadbandInvoiceRevenue) || 0));
  const other = Math.max(0, Math.round(Number(streams.otherServiceRevenue) || 0));
  return {
    hotspot,
    broadband,
    other,
    total: hotspot + broadband + other,
  };
}

/**
 * Formats currency with English numerals and Hadramout default currency (YER / ر.ي).
 */
export function formatHadramoutCurrency(amount: number, currencySymbol = 'ر.ي'): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  return `${new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(safe)} ${currencySymbol}`;
}

/** Include the current millisecond, without counting future-dated records.
 * A future reporting month has an empty interval. */
export function dashboardPeriodEnd(period: AdenMonthRange, now: Date) {
  return new Date(Math.max(+period.startUtc, Math.min(+period.endExclusiveUtc, +now + 1)));
}
