// Both the database aggregates and the individual export rows use these buckets.
const codes = {
  'cat-income-pppoe': 'pppoe',
  'cat-income-hotspot': 'hotspot',
  'cat-income-instalasi': 'install',
} as const;
type Kind = typeof codes[keyof typeof codes];
const historical = new Map<string, Kind>([
  ['سداد الاشتراكات', 'pppoe'], ['مدفوعات PPPoE', 'pppoe'],
  ['سداد كروت الإنترنت', 'hotspot'], ['مدفوعات الهوتسبوت', 'hotspot'],
  ['رسوم التركيب', 'install'],
]);

export const legacyIncomeLabels = [...historical.keys()];

type Entry = { categoryId: string; type: string; amount: number; count?: number };

export function ledgerSummary(entries: Entry[], labels: Map<string, string>) {
  const stats = {
    totalIncome: 0, totalExpense: 0, balance: 0, incomeCount: 0, expenseCount: 0,
    pppoeIncome: 0, pppoeCount: 0, hotspotIncome: 0, hotspotCount: 0,
    installIncome: 0, installCount: 0, otherIncome: 0, otherCount: 0,
  };
  for (const { categoryId, type, amount, count = 1 } of entries) {
    if (type === 'EXPENSE') {
      stats.totalExpense += amount;
      stats.expenseCount += count;
      continue;
    }
    if (type !== 'INCOME') throw new Error('Unexpected ledger type');
    stats.incomeCount += count;
    stats.totalIncome += amount;
    // A renamed standard category retains its ID. Only non-standard historical
    // IDs may fall back to known labels. Never infer from free-text descriptions.
    const key = Object.hasOwn(codes, categoryId)
      ? codes[categoryId as keyof typeof codes]
      : categoryId.startsWith('cat-income-') ? 'other' : historical.get(labels.get(categoryId) ?? '') ?? 'other';
    stats[`${key}Income`] += amount;
    stats[`${key}Count`] += count;
  }
  stats.balance = stats.totalIncome - stats.totalExpense;
  return stats;
}
