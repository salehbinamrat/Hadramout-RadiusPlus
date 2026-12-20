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
  internalAmount?: number;
  settledAmount?: number;
  outstandingAmount?: number;
  pendingAmount?: number;
  overdueAmount?: number;
  cancelled?: number;
  cancelledAmount?: number;
}

const summaryLabels: Record<string, string> = {
  invoiceCount: 'إجمالي الفواتير', cancelledAmount: 'الملغى (ر.ي)',
  total: 'عدد السجلات', paid: 'مدفوعة', pending: 'معلّقة', overdue: 'متأخرة', cancelled: 'ملغاة',
  active: 'نشط', isolated: 'معزول', stopped: 'متوقف', expired: 'منتهي الصلاحية',
  totalAmount: 'الإجمالي (ر.ي)', paidAmount: 'المدفوع (ر.ي)', collectedAmount: 'المقبوض الخارجي (ر.ي)',
  internalAmount: 'التسويات الداخلية (ر.ي)', settledAmount: 'إجمالي التسويات (ر.ي)',
  outstandingAmount: 'غير المدفوع (ر.ي)', pendingAmount: 'المعلّق (ر.ي)', overdueAmount: 'المتأخر (ر.ي)',
};

// Invoice cohorts keep a compatibility alias for paidAmount. It must not
// appear on the export as a receipt measured by payment date.
export function reportSummaryFields(type: string, summary: ReportSummary) {
  return Object.entries(summary)
    .filter(([key, value]) => summaryLabels[key] && typeof value === 'number' &&
      !(key === 'collectedAmount' && type !== 'payment') &&
      !(key === 'totalAmount' && type === 'payment'))
    .map(([key, value]) => ({ label: summaryLabels[key], value }));
}

export interface ReportPage {
  rows: Record<string, unknown>[];
  summary: ReportSummary;
  meta: {
    limit: number; truncated: boolean; nextCursor?: string | null;
    page?: number; total?: number; totalPages?: number; hasMore?: boolean; snapshot?: string;
  };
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
  readPage: (limit: number, after: string | null, page: number) => Promise<ReportPage>,
) {
  const total = preview.summary.total;
  const limit = EXPORT_LIMITS[format];
  if (total > limit) throw new Error(`حدّ التصدير ${limit.toLocaleString('en-US')} صف. اختر فترة أقصر.`);
  if (isPartialReport(preview)) throw new Error('النتائج غير مكتملة. اختر فترة أقصر.');
  const paged = Boolean(preview.meta.snapshot) && !('nextCursor' in preview.meta);
  if (!paged && !preview.meta.truncated && preview.rows.length === total) return preview.rows;

  // Restart from the beginning even if the user has browsed to a later page.
  const rows: ReportPage['rows'] = [];
  const cursors = new Set<string>();
  let cursor: string | null = null;
  let pageNumber = 1;
  const changed = 'تغيّرت نتائج التقرير أو لم تصل جميع الصفوف. أعد عرض البيانات قبل التصدير.';
  do {
    const page = await readPage(EXPORT_PAGE_SIZE, cursor, pageNumber);
    const meta = page.meta;
    if (preview.meta.snapshot && meta.snapshot !== preview.meta.snapshot) throw new Error(changed);
    if (paged && (
      meta.truncated !== false ||
      meta.page !== pageNumber || meta.limit !== EXPORT_PAGE_SIZE || meta.total !== total ||
      meta.totalPages !== Math.ceil(total / EXPORT_PAGE_SIZE) ||
      meta.hasMore !== (rows.length + EXPORT_PAGE_SIZE < total) ||
      page.rows.length !== Math.min(EXPORT_PAGE_SIZE, total - rows.length)
    )) throw new Error(changed);
    if (isPartialReport(page) || !page.rows.length || rows.length + page.rows.length > total ||
        Object.entries(preview.summary).some(([key, value]) =>
          page.summary[key as keyof ReportSummary] !== value)) {
      throw new Error(changed);
    }
    rows.push(...page.rows);
    if (paged) {
      pageNumber++;
      continue;
    }
    cursor = meta.nextCursor ?? null;
    if (cursor) {
      if (cursors.has(cursor) || rows.length === total) throw new Error(changed);
      cursors.add(cursor);
    }
  } while (paged ? rows.length < total : cursor);

  if (rows.length !== total) throw new Error(changed);
  return rows;
}
