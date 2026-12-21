// Shared by financial lists and exports. Reject malformed input before Prisma
// can interpret a negative take, an impossible date or an unbounded filter.
export function listWindow(params: URLSearchParams, max = 200, defaultLimit = 50) {
  const invalid = (error: string) => ({ ok: false as const, error });
  const positive = (raw: string) => /^[1-9]\d{0,8}$/.test(raw) ? Number(raw) : NaN;
  const page = positive(params.get('page') ?? '1');
  const limit = positive(params.get('limit') ?? String(defaultLimit));
  if (!Number.isSafeInteger(page) || page > 1000000) return invalid('رقم الصفحة غير صالح.');
  if (!Number.isSafeInteger(limit) || limit > max) return invalid(`عدد النتائج يجب أن يكون بين 1 و${max}.`);
  const month = params.get('month');
  if (month && !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month)) return invalid('الشهر غير صالح.');
  const start = params.get('startDate'), end = params.get('endDate');
  const validDay = (s: string) => /^[1-9]\d{3}-\d{2}-\d{2}$/.test(s) &&
    Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10) === s;
  if ((start || end) && (!start || !end || !validDay(start) || !validDay(end) || start > end)) {
    return invalid('حدّد تاريخ بداية ونهاية صالحين بالترتيب.');
  }
  const due = params.get('due');
  if (due && due !== 'next7' && due !== 'past') return invalid('نافذة الاستحقاق غير صالحة.');
  const snapshot = params.get('snapshot');
  if (snapshot && (!Number.isFinite(Date.parse(snapshot)) || new Date(snapshot).toISOString() !== snapshot ||
      Date.parse(snapshot) > Date.now() || Date.now() - Date.parse(snapshot) > 3600000)) {
    return invalid('انتهت صلاحية العرض. أعد تحميل الصفحة الأولى.');
  }
  const after = params.get('after');
  if (after && (after.length > 191 || !snapshot)) return invalid('مؤشر الصفحة غير صالح.');
  return { ok: true as const, page, limit, skip: (page - 1) * limit, after,
    at: snapshot ? new Date(snapshot) : new Date(), continuing: !!snapshot };
}
