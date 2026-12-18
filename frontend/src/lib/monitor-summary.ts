const STAT_KEYS = ['online', 'offline', 'unknown', 'isolated', 'active', 'stopped', 'total'] as const;

export type MonitorStats = Record<typeof STAT_KEYS[number], number>;

/** Reject incomplete or malformed counters; never turn a missing value into zero. */
export function validMonitorStats(value: unknown): value is MonitorStats {
  if (!value || typeof value !== 'object') return false;
  const stats = value as Record<string, unknown>;
  return STAT_KEYS.every(key => typeof stats[key] === 'number' &&
    Number.isSafeInteger(stats[key]) && (stats[key] as number) >= 0);
}
