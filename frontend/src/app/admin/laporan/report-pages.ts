export interface ReportSummary {
  total: number;
  paid?: number;
  pending?: number;
  overdue?: number;
  active?: number;
  isolated?: number;
  stopped?: number;
  expired?: number;
  totalAmount?: number;
  paidAmount?: number;
  collectedAmount?: number;
  outstandingAmount?: number;
}

export interface ReportPage {
  rows: Record<string, unknown>[];
  summary: ReportSummary;
  meta: { limit: number; truncated: boolean; nextCursor?: string | null };
}

export const PREVIEW_SIZE = 100;
// Both libraries assemble a complete document in browser memory. Never
// silently save a prefix when a report needs a smaller date range.
export const EXPORT_LIMITS = { pdf: 10_000, excel: 50_000 };
const EXPORT_PAGE_SIZE = 1_000;

export function isPartialReport(page: ReportPage) {
  // Older servers and capped grouped reports have no continuation cursor.
  return page.meta.truncated && !('nextCursor' in page.meta);
}

export async function collectReportRows(
  preview: ReportPage,
  format: keyof typeof EXPORT_LIMITS,
  readPage: (limit: number, after: string | null) => Promise<ReportPage>,
) {
  const total = preview.summary.total;
  const limit = EXPORT_LIMITS[format];
  if (total > limit) throw new Error(`حدّ التصدير ${limit.toLocaleString('en-US')} صف. اختر فترة أقصر.`);
  if (isPartialReport(preview)) throw new Error('النتائج غير مكتملة. اختر فترة أقصر.');
  if (!preview.meta.truncated && preview.rows.length === total) return preview.rows;

  // Restart from the beginning even if the user has browsed to a later page.
  const rows: ReportPage['rows'] = [];
  const cursors = new Set<string>();
  let cursor: string | null = null;
  const changed = 'تغيّرت نتائج التقرير أو لم تصل جميع الصفوف. أعد عرض البيانات قبل التصدير.';
  do {
    const page = await readPage(EXPORT_PAGE_SIZE, cursor);
    if (isPartialReport(page) || !page.rows.length || rows.length + page.rows.length > total ||
        Object.entries(preview.summary).some(([key, value]) =>
          page.summary[key as keyof ReportSummary] !== value)) {
      throw new Error(changed);
    }
    rows.push(...page.rows);
    cursor = page.meta.nextCursor ?? null;
    if (cursor) {
      if (cursors.has(cursor) || rows.length === total) throw new Error(changed);
      cursors.add(cursor);
    }
  } while (cursor);

  if (rows.length !== total) throw new Error(changed);
  return rows;
}
