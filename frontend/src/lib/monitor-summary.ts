const STAT_KEYS = ['online', 'offline', 'unknown', 'isolated', 'active', 'stopped', 'total'] as const;

export type MonitorStats = Record<typeof STAT_KEYS[number], number>;

/** Reject incomplete or malformed counters; never turn a missing value into zero. */
export function validMonitorStats(value: unknown): value is MonitorStats {
  if (!value || typeof value !== 'object') return false;
  const stats = value as Record<string, unknown>;
  return STAT_KEYS.every(key => typeof stats[key] === 'number' &&
    Number.isSafeInteger(stats[key]) && (stats[key] as number) >= 0);
}

export interface MonitorPage {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export function validMonitorPage(p: MonitorPage | undefined, rows: number): p is MonitorPage {
  return !!p && [p.page, p.limit, p.total, p.totalPages].every(n => Number.isSafeInteger(n) && n >= 0) &&
    p.page > 0 && p.limit > 0 && p.totalPages === Math.ceil(p.total / p.limit) &&
    p.page <= Math.max(p.totalPages, 1) && rows === Math.min(p.limit, p.total - (p.page - 1) * p.limit);
}

const elapsedUnits = ([
  [86400, 'day'], [3600, 'hour'], [60, 'minute'], [1, 'second'],
] as const).map(([size, unit]) => ({
  size, formatter: new Intl.NumberFormat('ar-YE-u-nu-latn', { style: 'unit', unit, unitDisplay: 'long' }),
}));

export function monitorDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  let remaining = Math.floor(seconds);
  const labels: string[] = [];
  for (const { size, formatter } of elapsedUnits) {
    const n = Math.floor(remaining / size);
    if (n || (size === 1 && !labels.length)) labels.push(formatter.format(n));
    if (labels.length === 2) break;
    remaining %= size;
  }
  return labels.join(' و');
}
