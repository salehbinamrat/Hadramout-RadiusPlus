export type HistoricalGaps = {
  missingSalePrices?: number;
  missingCosts?: number;
  missingFees?: number;
  missingStockCosts?: number;
};

const labels = [
  ['missingSalePrices', 'أسعار بيع'],
  ['missingCosts', 'تكاليف المبيعات'],
  ['missingFees', 'عمولات'],
  ['missingStockCosts', 'تكاليف المخزون'],
] as const;

// The same voucher can be missing several fields. Never sum these as distinct vouchers.
export function priceGapNotice(rows: readonly HistoricalGaps[]): string {
  const parts: string[] = [];
  for (const [key, label] of labels) {
    const n = rows.reduce((total, item) => total + (item[key] ?? 0), 0);
    if (n > 0) parts.push(label + ' (' + n + ')');
  }
  return parts.length ? 'المبالغ تشمل القيم الموثّقة فقط. البيانات الناقصة تشمل ' + parts.join('، ') : '';
}

export function unitPriceLabel(price: number | null | undefined, format: (amount: number) => string): string {
  return typeof price === 'number' && Number.isFinite(price) ? format(price) : 'غير موحّد أو غير موثّق';
}
