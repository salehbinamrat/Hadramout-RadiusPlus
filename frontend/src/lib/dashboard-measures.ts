export type Amounts = {
  collected: number;
  paymentCount: number;
  voucherSales: number;
  voucherCount: number;
  missingPrices: number;
};

export type MonthlyFinancials = {
  monthKey: string;
  previousMonthKey: string;
  currency: 'YER';
  timezone: 'Asia/Aden';
  voucherSalesAvailable: boolean;
  totals: Amounts;
  previous: Amounts;
  daily: Array<Amounts & { date: string }>;
  sites: Array<Amounts & { routerId: string | null; name: string }>;
};

const fields = ['collected', 'paymentCount', 'voucherSales', 'voucherCount', 'missingPrices'] as const;

function valid(row: Amounts) {
  return !!row && fields.every(key => Number.isFinite(row[key]) && row[key] >= 0 &&
    (key === 'collected' || key === 'voucherSales' || Number.isSafeInteger(row[key])));
}

// The header and both detail views must describe exactly the same result.
// Never fill a missing day or a missing network with an invented zero.
export function reconciles(data: MonthlyFinancials | null | undefined, month: string): data is MonthlyFinancials {
  if (!data || data.monthKey !== month || data.currency !== 'YER' || data.timezone !== 'Asia/Aden' ||
      !valid(data.totals) || !valid(data.previous) || !Array.isArray(data.daily) || !Array.isArray(data.sites) ||
      !data.daily.length || data.daily.length > 31 || typeof data.voucherSalesAvailable !== 'boolean') return false;
  if (!data.daily.every((row, i) => valid(row) && row.date === month + '-' + String(i + 1).padStart(2, '0')) ||
      !data.sites.every(row => valid(row) && typeof row.name === 'string' && !!row.name.trim())) return false;
  return [data.daily, data.sites].every(rows => fields.every(key => {
    const sum = rows.reduce((total, row) => total + row[key], 0);
    return Math.abs(sum - data.totals[key]) < 0.000001;
  }));
}

export type SessionPoint = {
  at: number;
  hotspot: number | null;
  pppoe: number | null;
  hotspotAccounts: number | null;
  pppoeAccounts: number | null;
};

export function addReading(history: SessionPoint[], reading: SessionPoint): SessionPoint[] {
  if (!Number.isFinite(reading.at)) return history;
  const last = history.at(-1);
  if (last && last.at > reading.at) return history;
  const next = last?.at === reading.at ? history.slice(0, -1) : history;
  return [...next, reading].filter(row => reading.at - row.at <= 15 * 60_000).slice(-60);
}

export function sessionSegments(points: SessionPoint[], type: 'pppoe' | 'hotspot') {
  const segments: number[][] = [];
  for (const [i, point] of points.entries()) {
    if (point[type] == null) continue;
    // Normal display refresh is 30 s. A suspended tab must not draw a bridge.
    if (!i || points[i - 1][type] == null || point.at - points[i - 1].at > 45_000) segments.push([]);
    segments[segments.length - 1].push(i);
  }
  return segments;
}
