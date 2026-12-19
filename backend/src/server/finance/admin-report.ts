// Unpaged clients (including older Android builds) expect at most 5,000
// records. Explicit page sizes use the same bounded requests as web exports.
export function parseReportPage(params: URLSearchParams) {
  const raw = params.get('limit');
  const after = params.get('after');
  if (raw !== null && (!/^[1-9]\d*$/.test(raw) || Number(raw) > 1000)) return null;
  if (after !== null && (!after.trim() || after.length > 191)) return null;
  return { limit: raw === null ? 5000 : Number(raw), after };
}
