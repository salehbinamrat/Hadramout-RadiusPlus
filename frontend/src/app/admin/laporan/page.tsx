'use client';

import { useState, useEffect, useRef } from 'react';
import { Loader2, Download, FileText, Users, CreditCard, Filter, RefreshCw, FileSpreadsheet, BarChart3, TrendingUp, Calendar, HardHat } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { formatWIB, todayWIBStr, firstOfMonthWIBStr } from '@/lib/timezone';
import { apiAdmin } from '@/lib/api';
import { saveReportExcel, saveReportPdf, type ReportField, type ReportRow } from '@/lib/report-export';
import { collectReportRows, EXPORT_LIMITS, PREVIEW_SIZE, reportSummaryFields, type ReportSummary } from './report-pages';
import { InstallerFilter } from '@/components/InstallerFilter';

// ── Types ────────────────────────────────────────────────────────────────────
type ReportType = 'invoice' | 'payment' | 'customer' | 'profile' | 'installer';

interface ReportQuery {
  type: ReportType;
  params: string;
  label: string;
  filename: string;
  filters: ReportField[];
}
interface ReportPage {
  success: boolean;
  type: ReportType;
  rows: ReportRow[];
  summary: ReportSummary;
  meta: {
    page: number; limit: number; total: number; totalPages: number;
    hasMore: boolean; truncated: boolean; snapshot: string;
  };
}
type Result = ReportPage & { query: ReportQuery };

function visibleColumns(rows: ReportRow[]) {
  const keys = Object.keys(rows[0] ?? {});
  const twins: Record<string, string> = { 'معلّقة': 'المعلّقة', 'متأخرة': 'المتأخرات' };
  return keys.filter(key => !keys.includes((twins[key] ?? key) + ' (ر.ي)'));
}

async function readPage(query: ReportQuery, page: number, limit: number, signal: AbortSignal, expected?: ReportPage['meta']) {
  const params = new URLSearchParams(query.params);
  params.set('page', String(page));
  params.set('limit', String(limit));
  if (expected) params.set('snapshot', expected.snapshot);
  const data = await apiAdmin<ReportPage>(`/api/admin/laporan?${params}`, { signal, cache: 'no-store' });
  signal.throwIfAborted();
  const meta = data?.meta;
  if (!data?.success || data.type !== query.type || !data.summary || !Array.isArray(data.rows) ||
      !meta?.snapshot || data.summary.total !== meta.total || meta.truncated !== false || meta.page !== page || meta.limit !== limit ||
      !Number.isSafeInteger(meta.total) || meta.total < 0 ||
      (meta.total > 0 && meta.totalPages !== Math.ceil(meta.total / limit)) ||
      data.rows.length !== Math.min(limit, meta.total - (page - 1) * limit) ||
      meta.hasMore !== (page * limit < meta.total) ||
      (expected && (meta.total !== expected.total || meta.snapshot !== expected.snapshot))) {
    throw new Error('تغيّر التقرير أو لم تكتمل صفوفه. أعد عرض البيانات.');
  }
  if (query.type === 'payment') {
    const { collectedAmount, internalAmount, settledAmount } = data.summary;
    if (collectedAmount == null || internalAmount == null || !Number.isSafeInteger(settledAmount) ||
        collectedAmount + internalAmount !== settledAmount) {
      throw new Error('تعذّر مطابقة المقبوض الخارجي مع التسويات. حدّث التقرير وأعد المحاولة.');
    }
  }
  return data;
}

// ── Helpers ──────────────────────────────────────────────────────────────────
function formatNumber(n: number): string {
  return `${n.toLocaleString('en-US')}`;
}

function todayStr(): string {
  return todayWIBStr();
}

function firstOfMonthStr(): string {
  return firstOfMonthWIBStr();
}

// ── Main Component ───────────────────────────────────────────────────────────
export default function LaporanPage() {
  const { t } = useTranslation();

  const TYPE_LABELS: Record<ReportType, string> = {
    invoice: t('laporan.typeInvoice'),
    payment: t('laporan.typePayment'),
    customer: t('laporan.typeCustomer'),
    profile: 'الفواتير حسب الباقة',
    installer: 'الفواتير حسب الفني المركّب',
  };

  const INVOICE_STATUSES = [
    { value: 'all', label: t('laporan.statusAll') },
    { value: 'PAID', label: t('laporan.statusPaid') },
    { value: 'PENDING', label: 'معلّقة' },
    { value: 'OVERDUE', label: t('laporan.statusOverdue') },
    { value: 'CANCELLED', label: t('laporan.statusCancelled') },
  ];

  const PAYMENT_STATUSES = [
    { value: 'completed', label: 'التسويات المكتملة' },
    { value: 'all', label: 'جميع محاولات الدفع' },
  ];

  const CUSTOMER_STATUSES = [
    { value: 'all', label: t('laporan.statusAll') },
    { value: 'active', label: t('laporan.statusActive') },
    { value: 'isolated', label: t('laporan.statusIsolated') },
    { value: 'stop', label: t('laporan.statusStopped') },
    { value: 'expired', label: t('laporan.statusExpired') },
  ];

  const [reportType, setReportType] = useState<ReportType>('invoice');
  const [dateFrom, setDateFrom] = useState(firstOfMonthStr());
  const [dateTo, setDateTo] = useState(todayStr());
  const [status, setStatus] = useState('all');
  const [installerId, setInstallerId] = useState('');

  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState<'loading' | 'excel' | 'pdf' | null>(null);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  const invalidate = () => {
    request.current?.abort();
    setResult(null);
    setBusy(null);
    setError('');
  };

  const statusOptions = reportType === 'customer' ? CUSTOMER_STATUSES
    : reportType === 'payment' ? PAYMENT_STATUSES : INVOICE_STATUSES;
  const captureQuery = (): ReportQuery => {
    const params = new URLSearchParams({ type: reportType, dateFrom, dateTo, status });
    if (installerId) params.set('installerId', installerId);
    const installer = document.querySelector<HTMLSelectElement>('#laporan-installer');
    const installerName = installer?.value === installerId ? installer.selectedOptions[0]?.text : installerId;
    const suffix = installerId ? '_' + (installerName || installerId).replace(/[^\p{L}\p{N}]+/gu, '-') : '';
    return {
      type: reportType, params: params.toString(), label: TYPE_LABELS[reportType],
      filename: `Laporan_${TYPE_LABELS[reportType]}${suffix}_${dateFrom}_${dateTo}`,
      filters: [
        { label: 'من', value: dateFrom }, { label: 'إلى', value: dateTo },
        { label: 'بتوقيت عدن', value: reportType === 'payment' ? 'تاريخ الدفع' : reportType === 'customer' ? 'تاريخ التسجيل' : 'تاريخ إصدار الفاتورة' },
        { label: 'الحالة', value: statusOptions.find(item => item.value === status)?.label ?? status },
        { label: 'الفني', value: installerName || 'جميع الفنيين' },
      ],
    };
  };

  const run = async (mode: NonNullable<typeof busy>, work: (signal: AbortSignal) => Promise<void>) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(mode);
    setError('');
    try {
      await work(controller.signal);
    } catch (err) {
      if (!controller.signal.aborted) {
        setResult(null);
        setError(err instanceof Error ? err.message : 'تعذّر إكمال التقرير. أعد عرض البيانات.');
      }
    } finally {
      if (!controller.signal.aborted) setBusy(null);
    }
  };

  const fetchData = (page = 1, previous?: Result) => {
    const query = previous?.query ?? captureQuery();
    if (!previous) setResult(null);
    return run('loading', async signal => {
      if (!dateFrom || !dateTo || dateFrom > dateTo) throw new Error('حدّد فترة صحيحة للتقرير.');
      const data = await readPage(query, page, PREVIEW_SIZE, signal, previous?.meta);
      if (!signal.aborted) setResult({ ...data, query });
    });
  };

  const exportAll = (format: 'excel' | 'pdf') => {
    if (!result || busy) return;
    const { query, meta, summary } = result;
    return run(format, async signal => {
      const records = await collectReportRows(result, format,
        (limit, _after, page) => readPage(query, page, limit, signal, meta));
      const details = [
        { label: 'التقرير', value: query.label }, ...query.filters,
        { label: 'وقت التصدير', value: formatWIB(new Date(), 'yyyy-MM-dd HH:mm') },
        ...reportSummaryFields(query.type, summary),
      ];
      if (format === 'excel') return saveReportExcel(records, details, query.filename, signal);
      const columns = visibleColumns(records);
      return saveReportPdf({
        title: query.label, summary: details, headers: columns.map(key => key === 'Status' ? 'الحالة' : key),
        rows: records.map(row => columns.map(key => key === 'Status' ? translateStatus(row[key]) : String(row[key] ?? '-'))),
      }, query.filename, signal);
    });
  };

  const loading = busy === 'loading';
  const loaded = result !== null;
  const rows = result?.rows ?? [];
  const summary = result?.summary;
  const previewColumns = visibleColumns(rows);
  return (
    <div className="min-w-0 p-3 sm:p-6 space-y-6">
      {/* ── Header ── */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-[1.375rem] sm:text-2xl font-bold text-foreground flex items-center gap-3 tracking-tight">
            <span aria-hidden className="ao-gradient-primary hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white shadow-sm sm:inline-flex"><BarChart3 className="h-5 w-5" /></span>
            {t('laporan.title')}
          </h1>
          <p className="text-sm text-slate-400 mt-1">{t('laporan.subtitle')}</p>
        </div>
      </div>

      {/* ── Filter Card ── */}
      <div className="bg-card dark:bg-slate-800/60 backdrop-blur border border-border rounded-2xl p-6 ">
        <div className="flex items-center gap-2 mb-5">
          <Filter className="w-4 h-4 text-primary" />
          <span className="text-sm font-semibold text-foreground dark:text-slate-300">{t('laporan.filterTitle')}</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* Report Type */}
          <div>
            <label className="block text-xs font-bold text-brand-500 mb-2">{t('laporan.reportType')}</label>
            <div className="flex gap-2 flex-wrap">
              {(['invoice', 'payment', 'customer', 'profile', 'installer'] as ReportType[]).map((t) => (
                <button
                  key={t}
                  onClick={() => { setReportType(t); setStatus(t === 'payment' ? 'completed' : 'all'); invalidate(); }}
                  className={`px-3 py-2 rounded-lg text-xs font-bold transition border ${
                    reportType === t
                      ? 'bg-primary border-violet-500 text-primary-foreground '
                      : 'bg-muted/80 dark:bg-slate-900/80 border-border dark:border-slate-600 text-muted-foreground dark:text-slate-400 hover:border-border'
                  }`}
                >
                  {t === 'invoice' && <FileText className="w-3.5 h-3.5 inline mr-1" />}
                  {t === 'payment' && <CreditCard className="w-3.5 h-3.5 inline mr-1" />}
                  {t === 'customer' && <Users className="w-3.5 h-3.5 inline mr-1" />}
                  {t === 'profile' && <BarChart3 className="w-3.5 h-3.5 inline mr-1" />}
                  {t === 'installer' && <HardHat className="w-3.5 h-3.5 inline mr-1" />}
                  {TYPE_LABELS[t]}
                </button>
              ))}
            </div>
          </div>

          {/* Date From */}
          <div>
            <label className="block text-xs font-bold text-brand-500 mb-2">
              <Calendar className="w-3.5 h-3.5 inline mr-1" />{t('laporan.dateFrom')}
            </label>
            <input
              type="date"
              aria-label={t('laporan.dateFrom')}
              value={dateFrom}
              onChange={(e) => { setDateFrom(e.target.value); invalidate(); }}
              className="w-full px-3 py-2.5 bg-card border border-border text-foreground rounded-[10px] text-sm focus:border-primary focus:ring-4 focus:ring-primary/15 transition hover:border-primary/40"
            />
          </div>

          {/* Date To */}
          <div>
            <label className="block text-xs font-bold text-brand-500 mb-2">
              <Calendar className="w-3.5 h-3.5 inline mr-1" />{t('laporan.dateTo')}
            </label>
            <input
              type="date"
              aria-label={t('laporan.dateTo')}
              value={dateTo}
              onChange={(e) => { setDateTo(e.target.value); invalidate(); }}
              className="w-full px-3 py-2.5 bg-card border border-border text-foreground rounded-[10px] text-sm focus:border-primary focus:ring-4 focus:ring-primary/15 transition hover:border-primary/40"
            />
          </div>

          {/* Status filter (invoice & customer only) */}
          {/* Installer filter (every report) */}
          <div>
            <label htmlFor="laporan-installer" className="block text-xs font-bold text-brand-500 mb-2">الفني المركّب</label>
            <InstallerFilter id="laporan-installer" value={installerId} onChange={(v) => { setInstallerId(v); invalidate(); }} />
          </div>

          {reportType !== 'profile' && reportType !== 'installer' && (
            <div>
              <label className="block text-xs font-bold text-brand-500 mb-2">{t('laporan.statusLabel')}</label>
              <select
                aria-label={t('laporan.statusLabel')}
                value={status}
                onChange={(e) => { setStatus(e.target.value); invalidate(); }}
                className="w-full px-3 py-2.5 bg-card border border-border text-foreground rounded-[10px] text-sm focus:border-primary focus:ring-4 focus:ring-primary/15 transition hover:border-primary/40"
              >
                {statusOptions.map(s => (
                  <option key={s.value} value={s.value}>{s.label}</option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Action buttons */}
        <div className="flex flex-wrap gap-3 mt-5">
          <button
            onClick={() => fetchData()}
            disabled={!!busy}
            className="flex items-center gap-2 px-5 py-2.5 bg-primary text-white text-sm font-bold rounded-xl disabled:opacity-50 transition"
          >
            {loading
              ? <><Loader2 className="w-4 h-4 animate-spin" />{t('laporan.loading')}</>
              : <><RefreshCw className="w-4 h-4" />{t('laporan.showData')}</>
            }
          </button>

          {loaded && rows.length > 0 && (
            <>
              <button
                onClick={() => exportAll('excel')}
                disabled={!!busy || result.meta.total > EXPORT_LIMITS.excel}
                className="flex items-center gap-2 px-5 py-2.5 bg-emerald-600 text-white text-sm font-bold rounded-xl disabled:opacity-50 transition"
              >
                {busy === 'excel'
                  ? <><Loader2 className="w-4 h-4 animate-spin" />{t('laporan.exporting')}</>
                  : <><FileSpreadsheet className="w-4 h-4" />{t('laporan.exportExcel')}</>
                }
              </button>

              <button
                onClick={() => exportAll('pdf')}
                disabled={!!busy || result.meta.total > EXPORT_LIMITS.pdf}
                className="flex items-center gap-2 px-5 py-2.5 bg-rose-600 text-white text-sm font-bold rounded-xl disabled:opacity-50 transition"
              >
                {busy === 'pdf'
                  ? <><Loader2 className="w-4 h-4 animate-spin" />{t('laporan.exporting')}</>
                  : <><Download className="w-4 h-4" />{t('laporan.exportPdf')}</>
                }
              </button>
              {result.meta.total > EXPORT_LIMITS.pdf && (
                <p className="text-sm text-muted-foreground">
                  حدّ PDF هو {formatNumber(EXPORT_LIMITS.pdf)} صف، وحدّ Excel هو {formatNumber(EXPORT_LIMITS.excel)} صف. اختر فترة أقصر للتصدير عند تجاوز الحد.
                </p>
              )}
            </>
          )}
        </div>
      </div>

      {/* ── Error ── */}
      {error && (
        <div role="alert" className="p-4 bg-red-500/10 border border-red-500/40 rounded-xl text-sm text-red-600 dark:text-red-400">
          {error}
        </div>
      )}

      {result && (
        <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground" aria-live="polite">
          <strong className="text-foreground">{result.query.label}</strong>
          {result.query.filters.map(field => (
            <span key={field.label}>{field.label} <bdi>{field.value}</bdi></span>
          ))}
        </div>
      )}

      {/* ── Summary Cards ── */}
      {loaded && summary && (
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4">
          {['invoice', 'profile', 'installer'].includes(reportType) && (
            <>
              <SummaryCard label={reportType === 'invoice' ? t('laporan.totalInvoice') : reportType === 'profile' ? 'عدد الباقات' : 'عدد الفنيين المركّبين'} value={summary.total} icon={<FileText className="w-5 h-5" />} color="cyan" />
              <SummaryCard label={`مدفوعة (${summary.paid ?? 0}) · ر.ي`} value={formatNumber(summary.paidAmount ?? 0)} icon={<TrendingUp className="w-5 h-5" />} color="green" />
              <SummaryCard label={`معلّقة (${summary.pending ?? 0}) · ر.ي`} value={formatNumber(summary.pendingAmount ?? 0)} icon={<CreditCard className="w-5 h-5" />} color="yellow" />
              <SummaryCard label={`متأخرة (${summary.overdue ?? 0}) · ر.ي`} value={formatNumber(summary.overdueAmount ?? 0)} icon={<CreditCard className="w-5 h-5" />} color="red" />
              <SummaryCard label={`ملغاة (${summary.cancelled ?? 0}) · ر.ي`} value={formatNumber(summary.cancelledAmount ?? 0)} icon={<FileText className="w-5 h-5" />} color="purple" />
              <SummaryCard label={(reportType === 'invoice' ? 'إجمالي الفواتير بما فيها الملغاة' : 'إجمالي الفواتير دون الملغاة') + ' · ر.ي'} value={formatNumber(summary.totalAmount ?? 0)} icon={<CreditCard className="w-5 h-5" />} color="purple" />
            </>
          )}
          {reportType === 'payment' && (
            <>
              <SummaryCard label="المقبوض الخارجي · ر.ي" value={formatNumber(summary.collectedAmount!)} icon={<TrendingUp className="w-5 h-5" />} color="green" />
              <SummaryCard label="التسويات الداخلية · ر.ي" value={formatNumber(summary.internalAmount!)} icon={<CreditCard className="w-5 h-5" />} color="purple" />
              <SummaryCard label="إجمالي التسويات · ر.ي" value={formatNumber(summary.settledAmount!)} icon={<BarChart3 className="w-5 h-5" />} color="cyan" />
              <SummaryCard label={status === 'all' ? 'عدد المحاولات' : 'عدد التسويات'} value={summary.total} icon={<FileText className="w-5 h-5" />} color="cyan" />
              <p className="col-span-full text-sm text-muted-foreground">
                يجمع إجمالي التسويات المقبوض الخارجي والتسويات الداخلية. يُحتسب شحن المحفظة من الخارج مرة واحدة، ويُسجّل الإنفاق من الرصيد والخصم كتسويات داخلية.
              </p>
            </>
          )}
          {reportType === 'customer' && (
            <>
              <SummaryCard label={t('laporan.totalCustomer')} value={summary.total} icon={<Users className="w-5 h-5" />} color="cyan" />
              <SummaryCard label={t('laporan.active')} value={summary.active ?? 0} icon={<TrendingUp className="w-5 h-5" />} color="green" />
              <SummaryCard label={t('laporan.isolated')} value={summary.isolated ?? 0} icon={<Users className="w-5 h-5" />} color="yellow" />
              <SummaryCard label={t('laporan.stoppedExpired')} value={(summary.stopped ?? 0) + (summary.expired ?? 0)} icon={<Users className="w-5 h-5" />} color="red" />
            </>
          )}
        </div>
      )}

      {/* ── Data Preview Table ── */}
      {loaded && rows.length > 0 && (
        <div className="bg-card dark:bg-slate-800/60 backdrop-blur border border-border/50 dark:border-slate-700/50 rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-border/50 dark:border-slate-700/50 flex flex-wrap gap-3 items-center justify-between">
            <span className="text-sm font-semibold text-foreground dark:text-slate-300">
              {t('laporan.previewData', { count: String(rows.length), total: String(result.meta.total) })}
            </span>
            <span className="text-xs text-slate-500">{t('laporan.exportHint')}</span>
          </div>
          <nav aria-label="صفحات التقرير" className="px-4 py-3 flex items-center justify-between gap-2 text-sm">
            <button className="rounded-lg border px-3 py-2 disabled:opacity-40" disabled={!!busy || result.meta.page <= 1} onClick={() => fetchData(result.meta.page - 1, result)}>السابق</button>
            <span aria-live="polite">صفحة {result.meta.page} من {result.meta.totalPages}</span>
            <button className="rounded-lg border px-3 py-2 disabled:opacity-40" disabled={!!busy || !result.meta.hasMore} onClick={() => fetchData(result.meta.page + 1, result)}>التالي</button>
          </nav>
          <div className="overflow-x-auto">
            <table className="ao-table w-full text-sm">
              <thead>
                <tr className="bg-muted/50 dark:bg-slate-900/60">
                  {previewColumns.map((col) => (
                    <th key={col} className="px-4 py-3 text-start text-xs font-bold text-brand-500 whitespace-nowrap border-b border-slate-700/50">
                      {col === 'Status' ? 'الحالة' : col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, i) => (
                  <tr key={i} className={`border-b border-border/30 dark:border-slate-700/30 hover:bg-muted/30 dark:hover:bg-slate-700/30 transition-colors ${i % 2 === 0 ? 'bg-transparent' : 'bg-muted/20 dark:bg-slate-900/20'}`}>
                    {previewColumns.map((col) => (
                      <td key={col} className={`px-4 py-2.5 text-foreground dark:text-slate-300 ${
                        col === 'ملاحظة' ? 'max-w-[200px] truncate' : 'whitespace-nowrap'
                      }`}
                        title={col === 'ملاحظة' ? String(row[col] ?? '') : undefined}
                      >
                        {col === 'Status'
                          ? <span className={`px-2 py-0.5 rounded-full text-xs font-bold ${getStatusBadge(String(row[col]))}`}>{translateStatus(row[col])}</span>
                          : String(row[col] ?? '-')
                        }
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── Empty state ── */}
      {loaded && rows.length === 0 && (
        <div className="text-center py-16 text-slate-500">
          <FileText className="w-12 h-12 mx-auto mb-3 opacity-30" />
          <p className="text-sm">{t('laporan.noData')}</p>
        </div>
      )}

      {/* ── Initial state ── */}
      {!loaded && !loading && !error && (
        <div className="text-center py-16 text-slate-500">
          <BarChart3 className="w-12 h-12 mx-auto mb-3 opacity-20" />
          <p className="text-sm">اختر عوامل التصفية ثم اضغط <strong className="text-slate-400">{t('laporan.showData')}</strong></p>
        </div>
      )}
    </div>
  );
}

// ── Summary Card Component ───────────────────────────────────────────────────
function SummaryCard({ label, value, icon, color }: { label: string; value: React.ReactNode; icon: React.ReactNode; color: string }) {
  const colorMap: Record<string, string> = {
    cyan:   'text-brand-500 border-brand-500/30 ',
    green:  'text-emerald-600 dark:text-emerald-400 border-emerald-500/30',
    yellow: 'text-amber-400 border-amber-500/30',
    purple: 'text-primary border-border',
    red:    'text-rose-400 border-rose-500/30',
  };
  return (
    <div className={`bg-card dark:bg-slate-800/60 backdrop-blur border rounded-xl p-4 ${colorMap[color] || colorMap.cyan}`}>
      <div className={`flex items-center gap-2 mb-2 ${colorMap[color]?.split(' ')[0]}`}>
        {icon}
        <span className="text-xs font-bold opacity-80">{label}</span>
      </div>
      <p className="break-words text-lg sm:text-xl font-bold text-foreground">{value}</p>
    </div>
  );
}

// ── Status translation ──────────────────────────────────────────────────────
const STATUS_TRANSLATIONS: Record<string, string> = {
  PAID: 'مدفوع',
  PENDING: 'معلّقة',
  OVERDUE: 'متأخرة عن السداد',
  CANCELLED: 'ملغى',
  active: 'نشط',
  isolated: 'معزول',
  stop: 'متوقف',
  stopped: 'متوقف',
  expired: 'منتهي الصلاحية',
  SUCCESS: 'ناجح',
  COMPLETED: 'مكتملة',
  REVERSED: 'معكوسة',
  FAILED: 'فشل',
  PENDING_PAYMENT: 'بانتظار الدفع',
};

function translateStatus(val: unknown): string {
  const s = String(val ?? '-');
  return STATUS_TRANSLATIONS[s] || STATUS_TRANSLATIONS[s.toUpperCase()] || s;
}

// ── Status helpers ────────────────────────────────────────────────────────────
function getStatusBadge(s: string): string {
  const map: Record<string, string> = {
    PAID:    'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30',
    paid:    'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30',
    PENDING: 'bg-amber-500/20 text-amber-400 border border-amber-500/30',
    pending: 'bg-amber-500/20 text-amber-400 border border-amber-500/30',
    OVERDUE: 'bg-red-500/20 text-red-600 dark:text-red-400 border border-red-500/30',
    overdue: 'bg-red-500/20 text-red-600 dark:text-red-400 border border-red-500/30',
    CANCELLED: 'bg-slate-500/20 text-slate-400 border border-slate-500/30',
    active:  'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30',
    isolated: 'bg-red-500/20 text-red-600 dark:text-red-400 border border-red-500/30',
    stopped: 'bg-slate-500/20 text-slate-400 border border-slate-500/30',
    expired: 'bg-amber-500/20 text-amber-400 border border-amber-500/30',
    SUCCESS: 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30',
    FAILED:  'bg-red-500/20 text-red-600 dark:text-red-400 border border-red-500/30',
  };
  return map[s] || map[s.toUpperCase() === 'COMPLETED' ? 'SUCCESS' : s.toUpperCase()] || 'bg-muted/30 dark:bg-slate-600/30 text-muted-foreground dark:text-slate-300 border border-border/30 dark:border-slate-500/30';
}
