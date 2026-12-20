// Validate explicit calendar keys before accessing settlement data.
// No duration cap or change to financial calculations/timezone boundaries.
export function validSettlementCalendarDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(value + 'T00:00:00Z');
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value;
}
export function readSettlementDay(params: URLSearchParams): { ok: true; day: string | null } | { ok: false } {
  const values = params.getAll('date');
  if (values.length === 0) return { ok: true, day: null };
  if (values.length !== 1 || !validSettlementCalendarDay(values[0])) return { ok: false };
  return { ok: true, day: values[0] };
}
export function readSettlementRange(params: URLSearchParams): { dateFrom: string; dateTo: string } | null {
  const from = params.getAll('date_from');
  const to = params.getAll('date_to');
  if (from.length !== 1 || to.length !== 1) return null;
  const dateFrom = from[0], dateTo = to[0];
  if (!validSettlementCalendarDay(dateFrom) || !validSettlementCalendarDay(dateTo) || dateFrom > dateTo) return null;
  return { dateFrom, dateTo };
}

// Administration accepts either one date or a complete, bounded from/to pair.
export function settlementPeriod(params: URLSearchParams, today: string) {
  if (params.has('from') || params.has('to')) {
    if (params.has('date') || params.getAll('from').length !== 1 || params.getAll('to').length !== 1) return null;
    const first = params.get('from'), last = params.get('to');
    if (!validSettlementCalendarDay(first) || !validSettlementCalendarDay(last) || first > last ||
        Date.parse(last) - Date.parse(first) >= 93 * 86_400_000) return null;
    return { first, last, isRange: true };
  }
  const date = readSettlementDay(params);
  if (!date.ok) return null;
  const day = date.day ?? today;
  return validSettlementCalendarDay(day) ? { first: day, last: day, isRange: false } : null;
}

type Stamp = { confirmedBy: string; confirmedAt: Date };
type Settled = { paidAt: Date | null; settlementConfirmedById: string | null; settlementConfirmedAt: Date | null };

export function paymentStamp(row: Settled, legacy?: Stamp | null): Stamp | null {
  if (row.settlementConfirmedAt && row.settlementConfirmedById) {
    return { confirmedAt: row.settlementConfirmedAt, confirmedBy: row.settlementConfirmedById };
  }
  // A day marker cannot confirm a later receipt.
  return legacy && row.paidAt && row.paidAt <= legacy.confirmedAt ? legacy : null;
}

export function dayStamp(rows: (Settled & { paymentMethod: string | null })[], legacy?: Stamp | null) {
  let latest: Stamp | null = null;
  for (const row of rows) {
    if (row.paymentMethod === 'discount') continue;
    const stamp = paymentStamp(row, legacy);
    if (!stamp) return null;
    if (!latest || latest.confirmedAt < stamp.confirmedAt) latest = stamp;
  }
  return latest;
}
