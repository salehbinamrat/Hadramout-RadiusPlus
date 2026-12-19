'use client';

import { useState } from 'react';
import { collectReportRows, isPartialReport, PREVIEW_SIZE, EXPORT_LIMITS, type ReportPage } from './report-pages';
import { Loader2, Download, FileText, Users, CreditCard, Filter, RefreshCw, FileSpreadsheet, BarChart3, TrendingUp, Calendar, HardHat } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { formatWIB, todayWIBStr, firstOfMonthWIBStr } from '@/lib/timezone';
import { apiAdmin } from '@/lib/api';
import { showError } from '@/lib/sweetalert';
import { InstallerFilter } from '@/components/InstallerFilter';
import { INSTALLER_NONE, INSTALLER_UNSET_LABEL, installerApi } from '@/lib/api/installers';

// ── Types ────────────────────────────────────────────────────────────────────
type ReportType = 'invoice' | 'payment' | 'customer' | 'profile' | 'installer';

// Raw numbers kept for Excel; the PDF and preview show the formatted (Rp) twin.
const RAW_NUMBER_COLUMNS = ['المبلغ', 'السعر', 'الإيرادات', 'متأخرة', 'صافي الإيراد', 'الضريبة'];

// ── Helpers ──────────────────────────────────────────────────────────────────
function formatRupiah(n: number): string {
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
    profile: t('laporan.typeProfile') || 'الإيرادات حسب الباقة',
    installer: 'الإيرادات حسب الفني المركّب',
  };

  const INVOICE_STATUSES = [
    { value: 'all', label: t('laporan.statusAll') },
    { value: 'PAID', label: t('laporan.statusPaid') },
    { value: 'PENDING', label: t('laporan.statusPending') },
    { value: 'OVERDUE', label: t('laporan.statusOverdue') },
    { value: 'CANCELLED', label: t('laporan.statusCancelled') },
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
  // '' = semua instalatur, 'none' = belum ditentukan, else installer id
  const [installerId, setInstallerId] = useState('');
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState<'excel' | 'pdf' | null>(null);
  const [report, setReport] = useState<ReportPage | null>(null);
  const [cursors, setCursors] = useState<string[]>([]);
  const [error, setError] = useState('');
  const rows = report?.rows ?? [];
  const summary = report?.summary;
  const partial = report && isPartialReport(report);
  const loaded = Boolean(report);
  const busy = loading || exporting !== null;
  const nextCursor = report?.meta.nextCursor;
  const firstRow = cursors.length * PREVIEW_SIZE;
  const previewRows = rows.slice(0, PREVIEW_SIZE);

  const resetReport = () => {
    setReport(null);
    setCursors([]);
    setError('');
  };

  const readPage = (limit: number, after: string | null) => {
    const params = new URLSearchParams({ type: reportType, dateFrom, dateTo, status, limit: String(limit) });
    if (installerId) params.set('installerId', installerId);
    if (after) params.set('after', after);
    return apiAdmin<ReportPage>(`/api/admin/laporan?${params}`, { cache: 'no-store' });
  };

  const fetchData = async (history: string[] = []) => {
    setLoading(true);
    setError('');
    try {
      const data = await readPage(PREVIEW_SIZE, history.at(-1) ?? null);
      if (history.length && !data.rows.length) {
        throw new Error('تغيّرت بيانات التقرير. أعد عرض البيانات من الصفحة الأولى.');
      }
      setReport(data);
      setCursors(history);
    } catch (err: unknown) {
      setReport(null);
      setCursors([]);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  // Installer name for file names and the PDF header
  const installerName = async (): Promise<string | null> => {
    if (!installerId) return null;
    if (installerId === INSTALLER_NONE) return INSTALLER_UNSET_LABEL;
    try {
      const { installers } = await installerApi.list();
      return installers.find((i) => i.id === installerId)?.name ?? null;
    } catch {
      return null;
    }
  };
  const fileSuffix = (name: string | null) => (name ? `_${name.replace(/[^\p{L}\p{N}]+/gu, '-')}` : '');

  // ── Export Excel ─────────────────────────────────────────────────────────
  const exportExcel = async () => {
    if (!report || !rows.length) return;
    setExporting('excel');
    try {
      const rows = await collectReportRows(report, 'excel', readPage);
      const XLSX = await import('xlsx');
      const ws = XLSX.utils.json_to_sheet(rows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, TYPE_LABELS[reportType]);

      // Auto column width
      const colWidths = Object.keys(rows[0]).map(k => ({
        wch: rows.reduce((width, row) => Math.max(width, String(row[k] ?? '').length), k.length) + 2,
      }));
      ws['!cols'] = colWidths;

      const filename = `Laporan_${TYPE_LABELS[reportType]}${fileSuffix(await installerName())}_${dateFrom}_${dateTo}.xlsx`;
      XLSX.writeFile(wb, filename);
    } catch (err: unknown) {
      showError('تعذر التصدير إلى Excel: ' + (err instanceof Error ? err.message : String(err)));
    } finally {
      setExporting(null);
    }
  };

  // ── Export PDF ───────────────────────────────────────────────────────────
  const exportPdf = async () => {
    if (!report || !rows.length) return;
    setExporting('pdf');
    try {
      const rows = await collectReportRows(report, 'pdf', readPage);
      const { default: jsPDF } = await import('jspdf');
      const { default: autoTable } = await import('jspdf-autotable');

      const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });

      // Header
      doc.setFontSize(16);
      doc.setTextColor(30, 30, 30);
      doc.text(`التقرير ${TYPE_LABELS[reportType]}`, 15, 18);

      doc.setFontSize(10);
      doc.setTextColor(80, 80, 80);
      const instName = await installerName();
      doc.text(`الفترة: ${dateFrom} إلى ${dateTo}${instName ? `   الفني المركّب: ${instName}` : ''}`, 15, 26);
      doc.text(`تاريخ الطباعة: ${formatWIB(new Date())}`, 15, 32);
      doc.text(`إجمالي السجلات: ${rows.length}`, 15, 38);

      // Summary
      if (summary) {
        const summaryText = Object.entries(summary)
          .map(([k, v]) => `${k}: ${typeof v === 'number' && k.toLowerCase().includes('amount') ? formatRupiah(v) : v}`)
          .join('   |   ');
        doc.text(summaryText, 15, 44, { maxWidth: 250 });
      }

      // Exclude raw amount column (keep formatted version)
      const headers = Object.keys(rows[0]).filter(k => !RAW_NUMBER_COLUMNS.includes(k));
      const tableData = rows.map(row => headers.map(h => String(row[h] ?? '-')));

      autoTable(doc, {
        head: [headers],
        body: tableData,
        startY: 52,
        styles: { fontSize: 8, cellPadding: 2 },
        headStyles: { fillColor: [30, 30, 50], textColor: [200, 200, 255] },
        alternateRowStyles: { fillColor: [245, 245, 255] },
        margin: { left: 15, right: 15 },
      });

      const filename = `Laporan_${TYPE_LABELS[reportType]}${fileSuffix(instName)}_${dateFrom}_${dateTo}.pdf`;
      doc.save(filename);
    } catch (err: unknown) {
      showError('تعذر التصدير إلى PDF: ' + (err instanceof Error ? err.message : String(err)));
    } finally {
      setExporting(null);
    }
  };

  // ── Column keys to display in preview table ──────────────────────────────
  const previewColumns = rows.length
    ? Object.keys(rows[0]).filter(k => !RAW_NUMBER_COLUMNS.includes(k))
    : [];

  const statusOptions = reportType === 'customer' ? CUSTOMER_STATUSES : INVOICE_STATUSES;

  return (
    <div className="p-6 space-y-6">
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

        <fieldset disabled={busy} className="grid min-w-0 grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* Report Type */}
          <div>
            <label className="block text-xs font-bold text-brand-500 mb-2">{t('laporan.reportType')}</label>
            <div className="flex gap-2 flex-wrap">
              {(['invoice', 'payment', 'customer', 'profile', 'installer'] as ReportType[]).map((t) => (
                <button
                  key={t}
                  onClick={() => { setReportType(t); setStatus('all'); resetReport(); }}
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
              value={dateFrom}
              onChange={(e) => { setDateFrom(e.target.value); resetReport(); }}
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
              value={dateTo}
              onChange={(e) => { setDateTo(e.target.value); resetReport(); }}
              className="w-full px-3 py-2.5 bg-card border border-border text-foreground rounded-[10px] text-sm focus:border-primary focus:ring-4 focus:ring-primary/15 transition hover:border-primary/40"
            />
          </div>

          {/* Status filter (invoice & customer only) */}
          {/* Installer filter (every report) */}
          <div>
            <label htmlFor="laporan-installer" className="block text-xs font-bold text-brand-500 mb-2">الفني المركّب</label>
            <InstallerFilter id="laporan-installer" value={installerId} onChange={(v) => { setInstallerId(v); resetReport(); }} />
          </div>

          {reportType !== 'payment' && reportType !== 'profile' && reportType !== 'installer' && (
            <div>
              <label className="block text-xs font-bold text-brand-500 mb-2">{t('laporan.statusLabel')}</label>
              <select
                value={status}
                onChange={(e) => { setStatus(e.target.value); resetReport(); }}
                className="w-full px-3 py-2.5 bg-card border border-border text-foreground rounded-[10px] text-sm focus:border-primary focus:ring-4 focus:ring-primary/15 transition hover:border-primary/40"
              >
                {statusOptions.map(s => (
                  <option key={s.value} value={s.value}>{s.label}</option>
                ))}
              </select>
            </div>
          )}
        </fieldset>

        {/* Action buttons */}
        <div className="flex flex-wrap gap-3 mt-5">
          <button
            onClick={() => fetchData()}
            disabled={busy}
            className="flex items-center gap-2 px-5 py-2.5 bg-primary text-white text-sm font-bold rounded-xl disabled:opacity-50 transition"
          >
            {loading
              ? <><Loader2 className="w-4 h-4 animate-spin" />{t('laporan.loading')}</>
              : <><RefreshCw className="w-4 h-4" />{t('laporan.showData')}</>
            }
          </button>

          {loaded && rows.length > 0 && !partial && (
            <>
              <button
                onClick={exportExcel}
                disabled={busy}
                className="flex items-center gap-2 px-5 py-2.5 bg-emerald-600 text-white text-sm font-bold rounded-xl disabled:opacity-50 transition"
              >
                {exporting === 'excel'
                  ? <><Loader2 className="w-4 h-4 animate-spin" />{t('laporan.exporting')}</>
                  : <><FileSpreadsheet className="w-4 h-4" />{t('laporan.exportExcel')}</>
                }
              </button>

              <button
                onClick={exportPdf}
                disabled={busy}
                className="flex items-center gap-2 px-5 py-2.5 bg-rose-600 text-white text-sm font-bold rounded-xl disabled:opacity-50 transition"
              >
                {exporting === 'pdf'
                  ? <><Loader2 className="w-4 h-4 animate-spin" />{t('laporan.exporting')}</>
                  : <><Download className="w-4 h-4" />{t('laporan.exportPdf')}</>
                }
              </button>
            </>
          )}
        </div>
      </div>

      {/* ── Error ── */}
      {error && (
        <div className="p-4 bg-red-500/10 border border-red-500/40 rounded-xl text-sm text-red-600 dark:text-red-400">
          {error}
        </div>
      )}

      {partial && (
        <p role="alert" className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm">
          النتائج جزئية وقد تكون الإجماليات ناقصة. اختر فترة أقصر أو حدّد فنّي التركيب قبل التصدير.
        </p>
      )}
      {summary && !partial && summary.total > EXPORT_LIMITS.pdf && (
        <p role="status" className="text-sm text-muted-foreground">
          يمكن تصدير حتى {formatRupiah(EXPORT_LIMITS.pdf)} صف بصيغة PDF و{formatRupiah(EXPORT_LIMITS.excel)} صف بصيغة Excel. اختر فترة أقصر عند تجاوز الحد.
        </p>
      )}

      {/* ── Summary Cards ── */}
      {loaded && summary && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {reportType === 'invoice' && (
            <>
              <SummaryCard label={t('laporan.totalInvoice')} value={summary.total} icon={<FileText className="w-5 h-5" />} color="cyan" />
              <SummaryCard label={t('laporan.paid')} value={summary.paid ?? 0} icon={<TrendingUp className="w-5 h-5" />} color="green" />
              <SummaryCard label={t('laporan.unpaid')} value={(summary.pending ?? 0) + (summary.overdue ?? 0)} icon={<FileText className="w-5 h-5" />} color="yellow" />
              <SummaryCard label={t('laporan.totalBill')} value={formatRupiah(summary.totalAmount ?? 0)} icon={<CreditCard className="w-5 h-5" />} color="purple" />
            </>
          )}
          {reportType === 'payment' && (
            <>
              <SummaryCard label={t('laporan.totalTransaction')} value={summary.total} icon={<CreditCard className="w-5 h-5" />} color="cyan" />
              <SummaryCard label={t('laporan.totalReceived')} value={formatRupiah(summary.collectedAmount ?? summary.totalAmount ?? 0)} icon={<TrendingUp className="w-5 h-5" />} color="green" />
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
          {reportType === 'installer' && (
            <>
              <SummaryCard label="عدد الفنيين المركّبين" value={summary.total} icon={<HardHat className="w-5 h-5" />} color="cyan" />
              <SummaryCard label="الإيرادات (المدفوعة)" value={formatRupiah(summary.collectedAmount ?? summary.totalAmount ?? 0)} icon={<TrendingUp className="w-5 h-5" />} color="green" />
              <SummaryCard label="متأخرة" value={formatRupiah(summary.outstandingAmount ?? summary.paidAmount ?? 0)} icon={<CreditCard className="w-5 h-5" />} color="yellow" />
            </>
          )}
          {reportType === 'profile' && (
            <>
              <SummaryCard label="عدد الباقات" value={summary.total} icon={<BarChart3 className="w-5 h-5" />} color="cyan" />
              <SummaryCard label="الإيرادات (المدفوعة)" value={formatRupiah(summary.collectedAmount ?? summary.totalAmount ?? 0)} icon={<TrendingUp className="w-5 h-5" />} color="green" />
              <SummaryCard label="متأخرة" value={formatRupiah(summary.outstandingAmount ?? summary.paidAmount ?? 0)} icon={<CreditCard className="w-5 h-5" />} color="yellow" />
            </>
          )}
        </div>
      )}

      {/* ── Data Preview Table ── */}
      {loaded && rows.length > 0 && (
        <div className="bg-card dark:bg-slate-800/60 backdrop-blur border border-border/50 dark:border-slate-700/50 rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-border/50 dark:border-slate-700/50 flex flex-wrap gap-3 items-center justify-between">
            <span className="text-sm font-semibold text-foreground dark:text-slate-300">
              {partial ? 'معاينة جزئية' : 'معاينة البيانات'} · {firstRow + 1} إلى {firstRow + previewRows.length} من {summary?.total}
            </span>
            {(nextCursor || cursors.length > 0) && (
              <nav aria-label="صفحات التقرير" className="flex items-center gap-2 text-sm">
                <button type="button" className="rounded-lg border px-3 py-2 disabled:opacity-50" disabled={busy || !cursors.length}
                  onClick={() => fetchData(cursors.slice(0, -1))}>السابق</button>
                <button type="button" className="rounded-lg border px-3 py-2 disabled:opacity-50" disabled={busy || !nextCursor}
                  onClick={() => nextCursor && fetchData([...cursors, nextCursor])}>التالي</button>
              </nav>
            )}
            {!partial && summary && summary.total <= EXPORT_LIMITS.excel && (
              <span className="text-xs text-muted-foreground">{t('laporan.exportHint')}</span>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="ao-table w-full text-sm">
              <thead>
                <tr className="bg-muted/50 dark:bg-slate-900/60">
                  {previewColumns.map((col) => (
                    <th key={col} className="px-4 py-3 text-left text-xs font-bold text-brand-500 whitespace-nowrap border-b border-slate-700/50">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {previewRows.map((row, i) => (
                  <tr key={i} className={`border-b border-border/30 dark:border-slate-700/30 hover:bg-muted/30 dark:hover:bg-slate-700/30 transition-colors ${i % 2 === 0 ? 'bg-transparent' : 'bg-muted/20 dark:bg-slate-900/20'}`}>
                    {previewColumns.map((col) => (
                      <td key={col} className={`px-4 py-2.5 text-foreground dark:text-slate-300 ${
                        col === 'ملاحظة' ? 'max-w-[200px] truncate' : 'whitespace-nowrap'
                      } ${col === 'Status' ? getStatusClass(String(row[col])) : ''}`}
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
      {!loaded && !loading && (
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
      <p className="text-xl font-bold text-foreground">{value}</p>
    </div>
  );
}

// ── Status translation ──────────────────────────────────────────────────────
const STATUS_TRANSLATIONS: Record<string, string> = {
  PAID: 'مدفوع',
  PENDING: 'غير مدفوع',
  OVERDUE: 'متأخرة',
  completed: 'مكتمل',
  stop: 'متوقف',
  CANCELLED: 'ملغى',
  active: 'نشط',
  isolated: 'معزول',
  stopped: 'متوقف',
  expired: 'منتهي الصلاحية',
  SUCCESS: 'ناجح',
  FAILED: 'فشل',
  PENDING_PAYMENT: 'بانتظار الدفع',
};

function translateStatus(val: unknown): string {
  const s = String(val ?? '-');
  return STATUS_TRANSLATIONS[s] || s;
}

// ── Status helpers ────────────────────────────────────────────────────────────
function getStatusClass(_s: string): string { return ''; }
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
    completed: 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30',
    SUCCESS: 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30',
    FAILED:  'bg-red-500/20 text-red-600 dark:text-red-400 border border-red-500/30',
  };
  return map[s] || 'bg-muted/30 dark:bg-slate-600/30 text-muted-foreground dark:text-slate-300 border border-border/30 dark:border-slate-500/30';
}
