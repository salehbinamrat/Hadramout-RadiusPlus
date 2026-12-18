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
