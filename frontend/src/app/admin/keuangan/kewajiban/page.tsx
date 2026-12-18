'use client';

import { useState, type FormEvent, type ReactNode } from 'react';
import { AlertTriangle, Download, FileText, Loader2, Plus, Settings2, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { apiAdmin } from '@/lib/api';
import { buildQueryKey, useApiQuery, useQueryClient } from '@/lib/api/hooks';
import { showConfirm, showError, showSuccess } from '@/lib/sweetalert';
import { formatWIB, nowWIB } from '@/lib/timezone';

type AdjustmentType = 'WRITE_OFF' | 'INTERCONNECTION' | 'NON_TELECOM' | 'OTHER_REVENUE';
type RevenueBasis = 'ISSUED' | 'COLLECTED';

interface Figures {
  invoiceRevenue: number;
  ledgerRevenue: number;
  otherRevenue: number;
  ppn: number;
  writeOff: number;
  interconnection: number;
  nonTelecom: number;
  gross: number;
  base: number;
  bhp: number;
  uso: number;
  pphFinal: number;
}

interface Adjustment {
  id: string;
  month: number;
  type: AdjustmentType;
  amount: number;
  description: string;
  invoiceNumber: string | null;
  ignored: string | null;
}

interface Category {
  id: string;
  name: string;
  counted: boolean;
  ledgerAmount: number;
}

interface Settings {
  configured: boolean;
  bhpRate: number;
  usoRate: number;
  pphFinalRate: number;
  revenueBasis: RevenueBasis;
  npwp: string;
  licenseNumber: string;
}

interface Report {
  year: number;
  settings: Settings;
  months: (Figures & { month: number })[];
  total: Figures;
  adjustments: Adjustment[];
  categories: Category[];
}

const API = '/api/keuangan/kewajiban';
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const ADJUSTMENT_LABELS: Record<AdjustmentType, string> = {
  WRITE_OFF: 'ديون معدومة غير قابلة للتحصيل',
  INTERCONNECTION: 'الربط البيني مع مشغلين آخرين',
  NON_TELECOM: 'إيرادات غير متعلقة بالاتصالات',
  OTHER_REVENUE: 'إيرادات خارج اللوحة',
};
const BASIS_LABELS: Record<RevenueBasis, string> = {
  ISSUED: 'تاريخ إصدار الفاتورة',
  COLLECTED: 'تم استلام الدفعة',
};

const rupiah = (n: number) => `${new Intl.NumberFormat('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(Math.round(Number(n) || 0))} ر.ي`;
const deductions = (f: Figures) => f.writeOff + f.interconnection + f.nonTelecom;

type AdjustmentForm = { type: AdjustmentType; month: string; amount: string; description: string; invoiceNumber: string };

/**
 * Kewajiban BHP & USO: the base and the amounts for one book year, the deductions
 * billing cannot know, and the file the finance staff works from. Nothing here
 * touches a customer invoice: both levies are the ISP's own cost.
 */
export default function KewajibanPage() {
  const queryClient = useQueryClient();
  const currentYear = Number(formatWIB(nowWIB(), 'yyyy'));
  const [year, setYear] = useState(currentYear);
  const [form, setForm] = useState<AdjustmentForm | null>(null);
  const [saving, setSaving] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [exporting, setExporting] = useState<'excel' | 'pdf' | null>(null);

  const query = useApiQuery<Report>(API, { params: { year: String(year) }, placeholderData: 'keepPreviousData' });
  const report = query.data;
  const refresh = () => queryClient.invalidateQueries({ queryKey: buildQueryKey(API) });

  const saveAdjustment = async (ev: FormEvent) => {
    ev.preventDefault();
    if (!form) return;
    setSaving(true);
    try {
      await apiAdmin(`${API}/adjustments`, {
        method: 'POST',
        body: JSON.stringify({ ...form, year, month: Number(form.month), amount: Number(form.amount.replace(/\D/g, '')) }),
      });
      setForm(null);
      refresh();
      await showSuccess('تم تسجيل التسوية بنجاح.');
    } catch (err) {
      await showError(err instanceof Error ? err.message : 'تعذر حفظ التسوية.');
    } finally {
      setSaving(false);
    }
  };

  const removeAdjustment = async (a: Adjustment) => {
    if (!(await showConfirm(`سيتم حذف "${a.description}" (${rupiah(a.amount)}) من الحساب.`, 'حذف التسوية؟', 'حذف'))) return;
    try {
      await apiAdmin(`${API}/adjustments?id=${encodeURIComponent(a.id)}`, { method: 'DELETE' });
      refresh();
    } catch (err) {
      await showError(err instanceof Error ? err.message : 'تعذر حذف التسوية.');
    }
  };

  const exportRows = (r: Report) => {
    const row = (label: string, f: Figures) => ({
      'الفترة': label,
      'إجمالي الإيرادات': f.gross,
      'الخصومات': deductions(f),
      'وعاء الحساب (BHP & USO)': f.base,
      PPN: f.ppn,
      BHP: f.bhp,
      USO: f.uso,
      ...(r.settings.pphFinalRate > 0 ? { 'PPh Final': f.pphFinal } : {}),
    });
    return [...r.months.map((m) => row(MONTHS[m.month - 1], m)), row(`الإجمالي ${r.year}`, r.total)];
  };

  const exportExcel = async () => {
    if (!report) return;
    setExporting('excel');
    try {
      const XLSX = await import('xlsx');
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(exportRows(report)), 'الملخص');
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(report.adjustments.map((a) => ({
          'الشهر': MONTHS[a.month - 1],
          'النوع': ADJUSTMENT_LABELS[a.type],
          'المبلغ': a.amount,
          'البيان': a.description,
          'رقم الفاتورة': a.invoiceNumber ?? '',
          'ملاحظات': a.ignored ?? '',
        }))),
        'التسويات',
      );
      XLSX.writeFile(wb, `Kewajiban_BHP_USO_${report.year}.xlsx`);
    } catch (err) {
      await showError('فشل تصدير ملف Excel: ' + (err instanceof Error ? err.message : String(err)));
    } finally {
      setExporting(null);
    }
  };

  const exportPdf = async () => {
    if (!report) return;
    setExporting('pdf');
    try {
      const { default: jsPDF } = await import('jspdf');
      const { default: autoTable } = await import('jspdf-autotable');
      const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
      const { settings } = report;

      doc.setFontSize(15);
      doc.text(`BHP & USO Obligations Summary ${report.year}`, 15, 18);
      doc.setFontSize(9);
      doc.text(
        [
          `Tax ID: ${settings.npwp || '-'}   License: ${settings.licenseNumber || '-'}`,
          `Revenue Basis: ${settings.revenueBasis}, Excl. VAT   BHP ${settings.bhpRate}%   USO ${settings.usoRate}%`,
          `Printed: ${formatWIB(new Date())}`,
        ],
        15,
        25,
      );

      const rows = exportRows(report);
      const headers = Object.keys(rows[0]);
      autoTable(doc, {
        head: [headers],
        body: rows.map((r) => Object.values(r).map((v) => (typeof v === 'number' ? rupiah(v) : v))),
        startY: 40,
        styles: { fontSize: 8, cellPadding: 2 },
        columnStyles: Object.fromEntries(headers.slice(1).map((_, i) => [i + 1, { halign: 'right' as const }])),
        margin: { left: 15, right: 15 },
      });
      doc.save(`Kewajiban_BHP_USO_${report.year}.pdf`);
    } catch (err) {
      await showError('فشل تصدير ملف PDF: ' + (err instanceof Error ? err.message : String(err)));
    } finally {
      setExporting(null);
    }
  };

  if (query.isError && !report) {
    return (
      <div className="mx-auto max-w-md rounded-xl border border-border bg-card p-6 text-center">
        <AlertTriangle className="mx-auto h-6 w-6 text-destructive" />
        <p className="mt-2 text-sm text-foreground">تعذر تحميل تقرير الالتزامات.</p>
        <Button size="sm" variant="outline" className="mt-3" onClick={() => query.refetch()}>حاول مرة أخرى</Button>
      </div>
    );
  }

  if (!report) {
    return (
      <div className="flex justify-center p-10">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-label="جاري تحميل التقرير" />
      </div>
    );
  }

  const { settings, total } = report;
  const showPph = settings.pphFinalRate > 0;
  const years = Array.from({ length: 6 }, (_, i) => currentYear - i);

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[1.375rem] sm:text-2xl font-bold text-foreground tracking-tight">الالتزامات والرسوم التنظيمية (BHP & USO)</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            تُدفع من إيرادات مزود الخدمة ولا تُضاف إلى فواتير المشتركين. تستحق السنة المالية {report.year} في 30 أبريل {report.year + 1}.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={String(year)} onValueChange={(v) => setYear(Number(v))}>
            <SelectTrigger className="w-28" aria-label="السنة المالية"><SelectValue /></SelectTrigger>
            <SelectContent>
              {years.map((y) => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button size="sm" variant="outline" onClick={() => setSettingsOpen(true)}>
            <Settings2 className="mr-1.5 h-4 w-4" /> الإعدادات
          </Button>
          <Button size="sm" variant="outline" onClick={exportExcel} disabled={!!exporting}>
            {exporting === 'excel' ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Download className="mr-1.5 h-4 w-4" />} Excel
          </Button>
          <Button size="sm" variant="outline" onClick={exportPdf} disabled={!!exporting}>
            {exporting === 'pdf' ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <FileText className="mr-1.5 h-4 w-4" />} PDF
          </Button>
        </div>
      </header>

      {!settings.configured && (
        <p className="rounded-xl border border-border bg-card px-4 py-3 text-sm text-foreground">
          تعتمد الأرقام أدناه على النسب الافتراضية. افتح الإعدادات لمراجعة النسب والفئات وحفظها لتفعيل التذكير السنوي في أبريل.
        </p>
      )}

      <dl className="grid gap-px overflow-hidden rounded-xl border border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="وعاء الاحتساب" value={total.base} note={`${rupiah(total.gross)} مطروحًا منها ${rupiah(deductions(total))}`} />
        <Stat label={`BHP ${settings.bhpRate}%`} value={total.bhp} note="التقدير المستحق للدفع" />
        <Stat label={`USO ${settings.usoRate}%`} value={total.uso} note="التقدير المستحق للدفع" />
        <Stat label="الضريبة المحصّلة (VAT)" value={total.ppn} note="لا تدخل في وعاء الاحتساب" />
      </dl>

      <Panel title={`الملخص الشهري ${report.year}`} aside={<span className="text-xs text-muted-foreground">الأساس: {BASIS_LABELS[settings.revenueBasis]}</span>}>
        <div className="overflow-x-auto">
          <table className="ao-table w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted-foreground">
                <th scope="col" className="px-4 py-2 font-medium">الشهر</th>
                {['إجمالي الإيرادات', 'الخصومات', 'الوعاء', 'الضريبة', 'BHP', 'USO', ...(showPph ? ['ضريبة الدخل'] : [])].map((h) => (
                  <th key={h} scope="col" className="px-4 py-2 text-right font-medium">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {report.months.map((m) => (
                <FigureRow key={m.month} label={MONTHS[m.month - 1]} figures={m} showPph={showPph} />
              ))}
            </tbody>
            <tfoot className="border-t-2 border-border">
              <FigureRow label={`الإجمالي ${report.year}`} figures={total} showPph={showPph} strong />
            </tfoot>
          </table>
        </div>
        <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">
          يُحسب إجمالي BHP وUSO من إجمالي الوعاء السنوي، لذا قد يختلف بشكل طفيف عن مجموع الأعمدة الشهرية بسبب التقريب.
        </p>
      </Panel>

      <Panel
        title="التسويات المالية"
        aside={
          <Button size="sm" variant="outline" onClick={() => setForm({ type: 'WRITE_OFF', month: String(year === currentYear ? Number(formatWIB(nowWIB(), 'M')) : 12), amount: '', description: '', invoiceNumber: '' })}>
            <Plus className="mr-1.5 h-4 w-4" /> إضافة
          </Button>
        }
      >
        {report.adjustments.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted-foreground">
            لا توجد تسويات مسجلة لعام {report.year}. يمكنك هنا تسجيل الديون المعدومة وتكاليف الربط البيني والإيرادات غير المتعلقة بالاتصالات.
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {report.adjustments.map((a) => (
              <li key={a.id} className="flex items-start gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="break-words text-sm font-medium text-foreground">{a.description}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {[MONTHS[a.month - 1], ADJUSTMENT_LABELS[a.type], a.invoiceNumber].filter(Boolean).join(' · ')}
                  </p>
                  {a.ignored && <p className="mt-1 text-xs text-destructive">غير محتسب. {a.ignored}</p>}
                </div>
                <span className={`shrink-0 text-sm font-semibold tabular-nums ${a.ignored ? 'text-muted-foreground line-through' : 'text-foreground'}`}>
                  {a.type === 'OTHER_REVENUE' ? '+' : '-'}{rupiah(a.amount)}
                </span>
                <button
                  type="button"
                  aria-label={`حذف ${a.description}`}
                  onClick={() => removeAdjustment(a)}
                  className="-m-1 rounded p-2 text-muted-foreground hover:text-destructive focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <p className="text-xs text-muted-foreground">
        هذه أداة مساعدة للحساب التقديري؛ يُرجى مطابقة الأرقام مع اللوائح والإشعارات التنظيمية الرسمية قبل السداد.
      </p>

      <AdjustmentDialog form={form} saving={saving} onChange={setForm} onSubmit={saveAdjustment} onClose={() => setForm(null)} />
      {settingsOpen && <SettingsDialog report={report} onClose={() => setSettingsOpen(false)} onSaved={refresh} />}
    </div>
  );
}

function Stat({ label, value, note }: { label: string; value: number; note: string }) {
  return (
    <div className="min-w-0 bg-card p-4">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 break-words text-lg font-bold tabular-nums text-foreground">{rupiah(value)}</dd>
      <dd className="mt-0.5 text-xs text-muted-foreground">{note}</dd>
    </div>
  );
}

function FigureRow({ label, figures, showPph, strong }: { label: string; figures: Figures; showPph: boolean; strong?: boolean }) {
  const cells = [figures.gross, deductions(figures), figures.base, figures.ppn, figures.bhp, figures.uso, ...(showPph ? [figures.pphFinal] : [])];
  return (
    <tr className={strong ? 'font-semibold text-foreground' : 'text-foreground'}>
      <th scope="row" className="whitespace-nowrap px-4 py-2 text-left font-medium">{label}</th>
      {cells.map((value, i) => (
        <td key={i} className="whitespace-nowrap px-4 py-2 text-right tabular-nums">{rupiah(value)}</td>
      ))}
    </tr>
  );
}

function Panel({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="min-w-0 overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
        <h2 className="min-w-0 truncate text-sm font-semibold text-foreground">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

function AdjustmentDialog({ form, saving, onChange, onSubmit, onClose }: {
  form: AdjustmentForm | null;
  saving: boolean;
  onChange: (form: AdjustmentForm) => void;
  onSubmit: (ev: FormEvent) => void;
  onClose: () => void;
}) {
  const writeOff = form?.type === 'WRITE_OFF';
  return (
    <Dialog open={!!form} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>إضافة تسوية مالية</DialogTitle>
          <DialogDescription>
            {writeOff
              ? 'تبقى الفاتورة مسجلة كغير مدفوعة، ويُؤخذ مبلغها بدون الضريبة.'
              : 'أدخل المبلغ بدون الضريبة.'}
          </DialogDescription>
        </DialogHeader>
        {form && (
          <form id="adjustment-form" onSubmit={onSubmit} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="adj-type">النوع</Label>
                <Select value={form.type} onValueChange={(v) => onChange({ ...form, type: v as AdjustmentType })}>
                  <SelectTrigger id="adj-type"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {(Object.keys(ADJUSTMENT_LABELS) as AdjustmentType[]).map((t) => <SelectItem key={t} value={t}>{ADJUSTMENT_LABELS[t]}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="adj-month">الشهر</Label>
                <Select value={form.month} onValueChange={(v) => onChange({ ...form, month: v })}>
                  <SelectTrigger id="adj-month"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {MONTHS.map((m, i) => <SelectItem key={m} value={String(i + 1)}>{m}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            {writeOff ? (
              <div className="space-y-1.5">
                <Label htmlFor="adj-invoice">رقم الفاتورة</Label>
                <Input id="adj-invoice" required value={form.invoiceNumber} onChange={(e) => onChange({ ...form, invoiceNumber: e.target.value })} />
              </div>
            ) : (
              <div className="space-y-1.5">
                <Label htmlFor="adj-amount">المبلغ</Label>
                <Input id="adj-amount" required inputMode="numeric" value={form.amount} onChange={(e) => onChange({ ...form, amount: e.target.value })} />
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="adj-description">البيان</Label>
              <Input id="adj-description" required maxLength={255} value={form.description} onChange={(e) => onChange({ ...form, description: e.target.value })} />
            </div>
          </form>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>إلغاء</Button>
          <Button type="submit" form="adjustment-form" disabled={saving}>
            {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />} حفظ
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SettingsDialog({ report, onClose, onSaved }: { report: Report; onClose: () => void; onSaved: () => void }) {
  const { settings, categories } = report;
  const [bhpRate, setBhpRate] = useState(String(settings.bhpRate));
  const [usoRate, setUsoRate] = useState(String(settings.usoRate));
  const [pphFinalRate, setPphFinalRate] = useState(String(settings.pphFinalRate));
  const [revenueBasis, setRevenueBasis] = useState<RevenueBasis>(settings.revenueBasis);
  const [npwp, setNpwp] = useState(settings.npwp);
  const [licenseNumber, setLicenseNumber] = useState(settings.licenseNumber);
  const [counted, setCounted] = useState(() => new Set(categories.filter((c) => c.counted).map((c) => c.id)));
  const [saving, setSaving] = useState(false);

  const toggle = (id: string, on: boolean) => {
    const next = new Set(counted);
    if (on) next.add(id);
    else next.delete(id);
    setCounted(next);
  };

  const save = async (ev: FormEvent) => {
    ev.preventDefault();
    setSaving(true);
    try {
      const rate = (value: string) => Number(value.replace(',', '.'));
      await apiAdmin(`${API}/settings`, {
        method: 'PUT',
        body: JSON.stringify({
          bhpRate: rate(bhpRate),
          usoRate: rate(usoRate),
          pphFinalRate: rate(pphFinalRate),
          revenueBasis,
          ledgerCategoryIds: [...counted],
          npwp,
          licenseNumber,
        }),
      });
      onSaved();
      onClose();
      await showSuccess('تم حفظ الإعدادات.');
    } catch (err) {
      await showError(err instanceof Error ? err.message : 'تعذر حفظ الإعدادات.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>إعدادات الالتزامات والرسوم (BHP & USO)</DialogTitle>
          <DialogDescription>تُطبق النسب على جميع السنوات المعروضة في هذه الصفحة.</DialogDescription>
        </DialogHeader>
        <form id="settings-form" onSubmit={save} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <RateField id="rate-bhp" label="BHP (%)" value={bhpRate} onChange={setBhpRate} />
            <RateField id="rate-uso" label="USO (%)" value={usoRate} onChange={setUsoRate} />
            <RateField id="rate-pph" label="PPh Final (%)" value={pphFinalRate} onChange={setPphFinalRate} />
          </div>
          <p className="text-xs text-muted-foreground">
            أدخل نسبة ضريبة الدخل النهائية فقط إذا كانت مطبقة؛ القيمة 0 تخفي العمود.
          </p>
          <div className="space-y-1.5">
            <Label htmlFor="basis">أساس احتساب الإيرادات</Label>
            <Select value={revenueBasis} onValueChange={(v) => setRevenueBasis(v as RevenueBasis)}>
              <SelectTrigger id="basis"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="ISSUED">{BASIS_LABELS.ISSUED}</SelectItem>
                <SelectItem value="COLLECTED">{BASIS_LABELS.COLLECTED}</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">اتبع طريقة المحاسبة المعتمدة لدى شركتك، وراجع المحاسب عند الحاجة.</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="npwp">الرقم الضريبي</Label>
              <Input id="npwp" maxLength={32} value={npwp} onChange={(e) => setNpwp(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="license">رقم الترخيص</Label>
              <Input id="license" maxLength={100} value={licenseNumber} onChange={(e) => setLicenseNumber(e.target.value)} />
            </div>
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-foreground">فئات الإيرادات المحتسبة</legend>
            <p className="text-xs text-muted-foreground">
              تُحتسب مدفوعات الفواتير مرة واحدة تلقائيًا. تمثل المبالغ هنا إجمالي كل فئة في سجل المعاملات لعام {report.year} شاملةً الضريبة.
            </p>
            {categories.map((c) => (
              <label key={c.id} className="flex items-center gap-2 text-sm text-foreground">
                <Checkbox checked={counted.has(c.id)} onCheckedChange={(v) => toggle(c.id, v === true)} />
                <span className="min-w-0 flex-1 truncate">{c.name}</span>
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{rupiah(c.ledgerAmount)}</span>
              </label>
            ))}
          </fieldset>
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>إلغاء</Button>
          <Button type="submit" form="settings-form" disabled={saving}>
            {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />} حفظ
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RateField({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (value: string) => void }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} required inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}
