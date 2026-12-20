'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Loader2, RefreshCw, ChevronLeft, ChevronRight, Search, Wallet, AlertTriangle, MapPin, Phone, FileImage } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { apiAdmin } from '@/lib/api';
import { showError, showSuccess } from '@/lib/sweetalert';
import { formatWIB, todayWIBStr } from '@/lib/timezone';
import { cn } from '@/lib/utils';
import { confirmationBody } from './confirmation';

const fmtRp = (v: number) => `${Number(v || 0).toLocaleString('en-US')}`;
const fmtDay = (d: string) => formatWIB(`${d}T12:00:00`, 'EEE, dd MMM yyyy');
const PAGE_SIZE = 50;

interface SettlementInvoice {
  id: string;
  invoiceNumber: string;
  amount: number;
  paymentMethod: string | null;
  paidAt: string | null;
  customerName: string | null;
  customerUsername: string | null;
  customerId: string | null;
  phone: string | null;
  address: string | null;
  areaName: string | null;
  profileName: string | null;
  has_proof: boolean;
  confirmed_by: string | null;
  confirmed_at: string | null;
}

interface SettlementCollector {
  collector_id: string;
  collector_name: string;
  collector_username: string;
  is_active: boolean;
  invoice_count: number;
  total_amount: number;
  cash_amount: number;
  transfer_amount: number;
  invoices: SettlementInvoice[];
}

interface Payment extends SettlementInvoice {
  collectorId: string;
  collectorName: string;
}

interface Unassigned {
  count: number;
  total_amount: number;
  invoices: Array<{ id: string; invoiceNumber: string; amount: number; paymentMethod: string | null; paidAt: string | null; customerName: string | null; customerUsername: string | null }>;
}

const shiftDay = (d: string, delta: number) => {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + delta);
  return t.toISOString().slice(0, 10);
};

const isCash = (m: string | null) => !m || m === 'cash';

function MethodLabel({ method }: { method: string | null }) {
  return (
    <span className={cn('inline-flex rounded-md px-2 py-0.5 text-xs font-medium', isCash(method) ? 'bg-muted text-muted-foreground' : 'bg-info/15 text-info')}>
      {isCash(method) ? 'نقداً' : 'تحويل بنكي'}
    </span>
  );
}

function ConfirmState({ by }: { by: string | null }) {
  return by
    ? <span className="inline-flex rounded-md bg-success/15 px-2 py-0.5 text-xs font-medium text-success" title={`تم الاعتماد ${by}`}>تم الاعتماد</span>
    : <span className="inline-flex rounded-md bg-warning/15 px-2 py-0.5 text-xs font-medium text-warning">قيد الانتظار</span>;
}

function Segmented<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: ReadonlyArray<readonly [T, string]>; label: string }) {
  return (
    <div className="flex rounded-lg border border-border p-0.5" role="group" aria-label={label}>
      {options.map(([key, text]) => (
        <button
          key={key}
          type="button"
          aria-pressed={value === key}
          onClick={() => onChange(key)}
          className={cn('h-8 rounded-md px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', value === key ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

// Setoran: every payment the collectors took in for the period, one row each
// with the customer, the collector, the amount and the method, so finance can
// check them against what was handed over and confirm the ones that match,
// several at a time.
export default function AdminCollectorSettlementsPage() {
  const today = todayWIBStr();
  const [mode, setMode] = useState<'daily' | 'range'>('daily');
  const [date, setDate] = useState(today);
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [data, setData] = useState<SettlementCollector[]>([]);
  const [unassigned, setUnassigned] = useState<Unassigned | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [collectorId, setCollectorId] = useState('');
  const [state, setState] = useState<'all' | 'open' | 'done'>('all');
  const [method, setMethod] = useState<'all' | 'cash' | 'transfer'>('all');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [assignTo, setAssignTo] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const q = mode === 'daily' ? `date=${date}` : `from=${from}&to=${to}`;
    try {
      const [rows, orphans] = await Promise.all([
        apiAdmin<SettlementCollector[]>(`/api/collector/setoran?${q}`),
        apiAdmin<Unassigned>(`/api/collector/setoran/unassigned?${q}`).catch(() => null),
      ]);
      setData(Array.isArray(rows) ? rows : []);
      setUnassigned(orphans);
    } catch (e) {
      setData([]);
      setUnassigned(null);
      setError(e instanceof Error ? e.message : 'فشل تحميل التسويات');
    } finally {
      setLoading(false);
    }
  }, [mode, date, from, to]);

  useEffect(() => { load(); }, [load]);
  // A different period is a different list: start from an empty selection.
  useEffect(() => { setSelected(new Set()); setPage(1); }, [mode, date, from, to]);
  useEffect(() => { setPage(1); }, [search, collectorId, state, method]);

  const payments: Payment[] = useMemo(() => data
    .flatMap((c) => c.invoices.map((i) => ({ ...i, collectorId: c.collector_id, collectorName: c.collector_name || c.collector_username })))
    .sort((a, b) => (b.paidAt || '').localeCompare(a.paidAt || '')), [data]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return payments.filter((p) => {
      if (collectorId && p.collectorId !== collectorId) return false;
      if (state === 'open' && p.confirmed_by) return false;
      if (state === 'done' && !p.confirmed_by) return false;
      if (method === 'cash' && !isCash(p.paymentMethod)) return false;
      if (method === 'transfer' && isCash(p.paymentMethod)) return false;
      if (!q) return true;
      return [p.customerName, p.customerUsername, p.customerId, p.phone, p.invoiceNumber, p.address].some((v) => (v || '').toLowerCase().includes(q));
    });
  }, [payments, search, collectorId, state, method]);

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const shown = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const summary = useMemo(() => {
    const open = payments.filter((p) => !p.confirmed_by);
    return {
      total: payments.reduce((s, p) => s + p.amount, 0),
      count: payments.length,
      cash: payments.filter((p) => isCash(p.paymentMethod)).reduce((s, p) => s + p.amount, 0),
      transfer: payments.filter((p) => !isCash(p.paymentMethod)).reduce((s, p) => s + p.amount, 0),
      open: open.reduce((s, p) => s + p.amount, 0),
      openCount: open.length,
      done: payments.filter((p) => p.confirmed_by).reduce((s, p) => s + p.amount, 0),
    };
  }, [payments]);

  const chosen = useMemo(() => payments.filter((p) => selected.has(p.id)), [payments, selected]);
  const chosenOpen = chosen.filter((p) => !p.confirmed_by);
  const chosenDone = chosen.filter((p) => p.confirmed_by);
  const chosenTotal = chosen.reduce((s, p) => s + p.amount, 0);
  const chosenCash = chosen.filter((p) => isCash(p.paymentMethod)).reduce((s, p) => s + p.amount, 0);

  const allFiltered = filtered.length > 0 && filtered.every((p) => selected.has(p.id));
  const someFiltered = !allFiltered && filtered.some((p) => selected.has(p.id));
  const headRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (headRef.current) headRef.current.indeterminate = someFiltered; }, [someFiltered, filtered.length, selected]);

  const toggle = (id: string) => setSelected((s) => {
    const next = new Set(s);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const toggleAll = () => setSelected((s) => {
    const next = new Set(s);
    if (allFiltered) filtered.forEach((p) => next.delete(p.id)); else filtered.forEach((p) => next.add(p.id));
    return next;
  });

  // `rowKey` is set when one row's own button started it: that row shows the
  // spinner and the ticked rows stay ticked.
  const setConfirmed = async (rows: Payment[], confirm: boolean, rowKey?: string) => {
    if (rows.length === 0) return;
    setBusy(rowKey || (confirm ? 'confirm' : 'undo'));
    try {
      const result = await apiAdmin<{ success: boolean; updated: number }>('/api/collector/setoran/confirm', {
        method: 'POST', body: JSON.stringify(confirmationBody(rows, confirm)),
      });
      if (result?.success !== true || !Number.isInteger(result.updated) || result.updated < 0 || result.updated > rows.length) {
        throw new Error('تعذر التحقق من نتيجة التسوية. حدّث القائمة.');
      }
      showSuccess(confirm ? `تم تأكيد ${result.updated} دفعة` : `تم إلغاء تأكيد ${result.updated} دفعة`);
      if (!rowKey) setSelected(new Set());
      await load();
    } catch (e) {
      showError(e instanceof Error ? e.message : 'تعذر حفظ التأكيد');
    } finally {
      setBusy(null);
    }
  };

  const assign = async (invoiceId: string) => {
    const target = assignTo[invoiceId];
    if (!target) return;
    setBusy(`assign|${invoiceId}`);
    try {
      await apiAdmin('/api/collector/setoran/unassigned', { method: 'POST', body: JSON.stringify({ invoiceId, collectorId: target }) });
      showSuccess('تم تسجيل الدفعة للمحصّل');
      await load();
    } catch (e) {
      showError(e instanceof Error ? e.message : 'فشل التسجيل لدى المحصل');
    } finally {
      setBusy(null);
    }
  };

  const activeCollectors = data.filter((c) => c.is_active);

  // The same action on one payment, as its own button next to the row.
  const rowAction = (p: Payment) => {
    const key = `row|${p.id}`;
    const spinning = busy === key;
    return p.confirmed_by ? (
      <Button type="button" variant="outline" size="sm" className="h-8 text-xs text-destructive" disabled={busy !== null} aria-label={`إلغاء تأكيد ${p.invoiceNumber}`} onClick={() => setConfirmed([p], false, key)}>
        {spinning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'إلغاء التأكيد'}
      </Button>
    ) : (
      <Button type="button" size="sm" className="h-8 text-xs" disabled={busy !== null} aria-label={`تأكيد ${p.invoiceNumber}`} onClick={() => setConfirmed([p], true, key)}>
        {spinning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'تأكيد'}
      </Button>
    );
  };
  const input = 'h-9 rounded-lg border border-input bg-background px-3 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring';
  const checkbox = 'h-4 w-4 shrink-0 rounded border-input accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
  const rangeLabel = mode === 'daily' ? fmtDay(date) : `${fmtDay(from)} إلى ${fmtDay(to)}`;
  const timeOf = (iso: string | null) => (iso ? formatWIB(iso, mode === 'daily' ? 'HH:mm' : 'dd MMM, HH:mm') : '-');

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[1.375rem] sm:text-2xl font-bold text-foreground tracking-tight">تسويات المحصّلين</h1>
        <p className="mt-1 text-sm text-muted-foreground">جميع المدفوعات المستلمة من المحصّلين. حدّد المطابق للتوريد ثم أكّدها.</p>
      </div>

      {/* Period */}
      <div className="card flex flex-wrap items-end gap-3 p-3 sm:p-4">
        <Segmented value={mode} onChange={setMode} label="الفترة" options={[['daily', 'يومي'], ['range', 'نطاق تاريخ']] as const} />

        {mode === 'daily' ? (
          <div className="flex items-end gap-1.5">
            <Button type="button" variant="outline" size="icon" className="h-9 w-9" aria-label="اليوم السابق" onClick={() => setDate(shiftDay(date, -1))}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <div>
              <label htmlFor="settle-date" className="mb-1 block text-xs text-muted-foreground">التاريخ</label>
              <input id="settle-date" type="date" value={date} max={today} onChange={(e) => e.target.value && setDate(e.target.value)} className={input} />
            </div>
            <Button type="button" variant="outline" size="icon" className="h-9 w-9" aria-label="اليوم التالي" disabled={date >= today} onClick={() => setDate(shiftDay(date, 1))}>
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        ) : (
          <div className="flex items-end gap-2">
            <div>
              <label htmlFor="settle-from" className="mb-1 block text-xs text-muted-foreground">من</label>
              <input id="settle-from" type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} className={input} />
            </div>
            <div>
              <label htmlFor="settle-to" className="mb-1 block text-xs text-muted-foreground">إلى</label>
              <input id="settle-to" type="date" value={to} min={from} max={today} onChange={(e) => e.target.value && setTo(e.target.value)} className={input} />
            </div>
          </div>
        )}

        <Button type="button" variant="outline" className="h-9 gap-2 text-xs sm:ml-auto" onClick={load} disabled={loading}>
          <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} /> إعادة التحميل
        </Button>
      </div>

      {loading && data.length === 0 && !error ? (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground" role="status">
          <Loader2 className="h-4 w-4 animate-spin" /> جاري تحميل التسويات...
        </div>
      ) : error ? (
        <div className="card p-6 text-center" role="alert">
          <AlertTriangle className="mx-auto mb-2 h-6 w-6 text-destructive" />
          <p className="text-sm font-semibold text-foreground">تعذر تحميل بيانات التسويات</p>
          <p className="mt-1 text-sm text-muted-foreground">{error}</p>
          <Button type="button" variant="outline" className="mt-3 h-9 text-xs" onClick={load}>حاول مرة أخرى</Button>
        </div>
      ) : (
        <>
          {/* The unconfirmed amount is what needs action, so it leads */}
          <section className="card grid divide-y divide-border sm:grid-cols-3 sm:divide-x sm:divide-y-0" aria-label={`ملخص ${rangeLabel}`}>
            <div className="p-4">
              <p className="text-xs text-muted-foreground">غير مؤكد</p>
              <p className={cn('mt-1 text-2xl font-extrabold tracking-tight', summary.open > 0 ? 'text-warning' : 'text-foreground')}>{fmtRp(summary.open)}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{summary.openCount > 0 ? `${summary.openCount} دفعة قيد الانتظار` : 'لا يوجد ما ينتظر التأكيد'}</p>
            </div>
            <div className="p-4">
              <p className="text-xs text-muted-foreground">تم تأكيدها</p>
              <p className="mt-1 text-xl font-bold text-foreground">{fmtRp(summary.done)}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{summary.count - summary.openCount} دفعة</p>
            </div>
            <div className="p-4">
              <p className="text-xs text-muted-foreground">إجمالي المستلم من المحصّلين</p>
              <p className="mt-1 text-xl font-bold text-foreground">{fmtRp(summary.total)}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">نقدي {fmtRp(summary.cash)} · تحويل {fmtRp(summary.transfer)}</p>
            </div>
          </section>

          {/* Paid invoices that belong to no collector's settlement */}
          {unassigned && unassigned.count > 0 && (
            <section className="card border-warning/40" aria-labelledby="unassigned-title">
              <div className="p-4">
                <h2 id="unassigned-title" className="text-sm font-semibold text-foreground">
                  {unassigned.count} فاتورة مسددة غير مدرجة ضمن توريد أي محصّل ({fmtRp(unassigned.total_amount)})
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  تم تعيينها كمدفوعة من صفحة الفواتير دون اختيار محصل. إذا استلم المحصل المبلغ فقم بتسجيله لديه ليظهر في التوريد.
                </p>
              </div>
              <div className="overflow-x-auto border-t border-border">
                <table className="ao-table w-full min-w-[34rem] text-sm">
                  <thead className="bg-muted/50 text-xs text-muted-foreground">
                    <tr>
                      <th scope="col" className="px-4 py-2 text-left font-medium">المشترك</th>
                      <th scope="col" className="px-4 py-2 text-left font-medium">مدفوعة</th>
                      <th scope="col" className="px-4 py-2 text-right font-medium">المبلغ</th>
                      <th scope="col" className="px-4 py-2 text-left font-medium">تسجيل باسم المحصّل</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {unassigned.invoices.map((inv) => (
                      <tr key={inv.id}>
                        <td className="px-4 py-2.5">
                          <p className="font-medium text-foreground">{inv.customerName || inv.customerUsername || '-'}</p>
                          <p className="text-xs text-muted-foreground">{inv.invoiceNumber}</p>
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-muted-foreground">{inv.paidAt ? formatWIB(inv.paidAt, 'dd MMM, HH:mm') : '-'}</td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right font-semibold text-foreground">{fmtRp(inv.amount)}</td>
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-2">
                            <select
                              aria-label={`المحصّل للفاتورة ${inv.invoiceNumber}`}
                              value={assignTo[inv.id] || ''}
                              onChange={(e) => setAssignTo((s) => ({ ...s, [inv.id]: e.target.value }))}
                              className={cn(input, 'h-8 min-w-[9rem] text-xs')}
                            >
                              <option value="">اختر المحصّل</option>
                              {activeCollectors.map((c) => <option key={c.collector_id} value={c.collector_id}>{c.collector_name || c.collector_username}</option>)}
                            </select>
                            <Button type="button" size="sm" className="h-8 text-xs" disabled={!assignTo[inv.id] || busy === `assign|${inv.id}`} onClick={() => assign(inv.id)}>
                              {busy === `assign|${inv.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'تسجيل'}
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {data.length === 0 ? (
            <div className="card px-6 py-12 text-center">
              <Wallet className="mx-auto mb-3 h-8 w-8 text-muted-foreground/60" />
              <p className="text-sm font-semibold text-foreground">لا يوجد محصّلون نشطون</p>
              <p className="mt-1 text-sm text-muted-foreground">أضف محصّلًا من صفحة إدارة المحصّلين لعرض توريداته هنا.</p>
            </div>
          ) : (
            <section className="space-y-3" aria-label="مدفوعات المحصّلين">
              {/* Collector totals double as the collector filter */}
              <div className="flex flex-wrap gap-2" role="group" aria-label="Filter محصّل">
                {[{ id: '', name: 'جميع المحصّلين', count: payments.length, total: summary.total, open: summary.openCount }, ...data.map((c) => ({
                  id: c.collector_id,
                  name: c.collector_name || c.collector_username,
                  count: c.invoice_count,
                  total: c.total_amount,
                  open: c.invoices.filter((i) => !i.confirmed_by).length,
                }))].map((c) => (
                  <button
                    key={c.id || 'all'}
                    type="button"
                    aria-pressed={collectorId === c.id}
                    onClick={() => setCollectorId(c.id)}
                    className={cn('shrink-0 rounded-xl border px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', collectorId === c.id ? 'border-primary bg-primary/10' : 'border-border hover:bg-muted')}
                  >
                    <span className="block text-xs font-medium text-foreground">{c.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      {c.count} دفعة · {fmtRp(c.total)}{c.open > 0 && <span className="text-warning"> · {c.open} غير مؤكدة</span>}
                    </span>
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <div className="relative w-full sm:w-72">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="بحث في المدفوعات" placeholder="ابحث عن مشترك، المعرّف، الهاتف، العنوان، الفاتورة" className={cn(input, 'w-full pl-9')} />
                </div>
                <Segmented value={state} onChange={setState} label="حالة التأكيد" options={[['all', 'الكل'], ['open', 'قيد الانتظار'], ['done', 'تم']] as const} />
                <Segmented value={method} onChange={setMethod} label="طريقة الدفع" options={[['all', 'الكل'], ['cash', 'نقداً'], ['transfer', 'تحويل بنكي']] as const} />
                <p className="text-xs text-muted-foreground sm:ml-auto">{filtered.length} دفعة</p>
              </div>

              {filtered.length === 0 ? (
                <div className="card px-6 py-12 text-center">
                  <p className="text-sm font-semibold text-foreground">{payments.length === 0 ? 'لا توجد مدفوعات محصّلين في هذه الفترة' : 'لا توجد مدفوعات مطابقة'}</p>
                  <p className="mt-1 text-sm text-muted-foreground">{payments.length === 0 ? 'اختر تاريخاً آخر، أو تحقق مما إذا كانت هناك فواتير مسددة بدون محصّل أعلاه.' : 'عدّل البحث أو الفلتر.'}</p>
                </div>
              ) : (
                <>
                  {/* Tablet and up */}
                  <div className="card hidden overflow-x-auto md:block">
                    <table className="ao-table w-full text-sm">
                      <thead className="border-b border-border bg-muted/50 text-xs text-muted-foreground">
                        <tr>
                          <th scope="col" className="w-10 px-3 py-2.5">
                            <input ref={headRef} type="checkbox" className={checkbox} checked={allFiltered} onChange={toggleAll} aria-label={`تحديد الكل ${filtered.length} دفعة`} />
                          </th>
                          <th scope="col" className="px-3 py-2.5 text-left font-medium">المشترك</th>
                          <th scope="col" className="hidden px-3 py-2.5 text-left font-medium xl:table-cell">العنوان</th>
                          <th scope="col" className="px-3 py-2.5 text-left font-medium">المحصّل</th>
                          <th scope="col" className="px-3 py-2.5 text-left font-medium">Invoice</th>
                          <th scope="col" className="px-3 py-2.5 text-left font-medium">طريقة الدفع</th>
                          <th scope="col" className="px-3 py-2.5 text-right font-medium">المبلغ</th>
                          <th scope="col" className="px-3 py-2.5 text-left font-medium">Status</th>
                          <th scope="col" className="px-3 py-2.5 text-right font-medium">الإجراء</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {shown.map((p) => (
                          <tr key={p.id} className={cn('align-top hover:bg-muted/30', selected.has(p.id) && 'bg-primary/5')}>
                            <td className="px-3 py-3">
                              <input type="checkbox" className={checkbox} checked={selected.has(p.id)} onChange={() => toggle(p.id)} aria-label={`اختيار ${p.invoiceNumber}`} />
                            </td>
                            <td className="min-w-[13rem] px-3 py-3">
                              <p className="font-medium text-foreground">{p.customerName || p.customerUsername || '-'}</p>
                              <p className="text-xs text-muted-foreground">{[p.customerId, p.customerUsername].filter(Boolean).join(' · ')}</p>
                              {p.phone && <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground"><Phone className="h-3 w-3" aria-hidden />{p.phone}</p>}
                              {/* Below xl the address column is hidden, so it folds in here */}
                              {p.address && <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground xl:hidden">{p.address}</p>}
                            </td>
                            <td className="hidden max-w-[16rem] px-3 py-3 xl:table-cell">
                              <p className="line-clamp-2 text-sm text-foreground">{p.address || '-'}</p>
                              <p className="mt-0.5 text-xs text-muted-foreground">{[p.areaName, p.profileName].filter(Boolean).join(' · ')}</p>
                            </td>
                            <td className="whitespace-nowrap px-3 py-3 text-foreground">{p.collectorName}</td>
                            <td className="whitespace-nowrap px-3 py-3">
                              <p className="text-xs text-foreground">{p.invoiceNumber}</p>
                              <p className="text-xs text-muted-foreground">{timeOf(p.paidAt)}</p>
                            </td>
                            <td className="whitespace-nowrap px-3 py-3">
                              <MethodLabel method={p.paymentMethod} />
                              {p.has_proof && <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground"><FileImage className="h-3 w-3" aria-hidden />يوجد إيصال</p>}
                            </td>
                            <td className="whitespace-nowrap px-3 py-3 text-right font-semibold tabular-nums text-foreground">{fmtRp(p.amount)}</td>
                            <td className="px-3 py-3">
                              <ConfirmState by={p.confirmed_by} />
                              {p.confirmed_by && <p className="mt-1 text-xs text-muted-foreground">{p.confirmed_by}</p>}
                            </td>
                            <td className="whitespace-nowrap px-3 py-3 text-right">{rowAction(p)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Phones */}
                  <ul className="space-y-2 md:hidden">
                    {shown.map((p) => (
                      <li key={p.id} className={cn('card p-4', selected.has(p.id) && 'border-primary')}>
                        <div className="flex items-start gap-3">
                          <input type="checkbox" className={cn(checkbox, 'mt-1 h-5 w-5')} checked={selected.has(p.id)} onChange={() => toggle(p.id)} aria-label={`اختيار ${p.invoiceNumber}`} />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0">
                                <p className="truncate font-medium text-foreground">{p.customerName || p.customerUsername || '-'}</p>
                                <p className="truncate text-xs text-muted-foreground">{[p.customerId, p.customerUsername].filter(Boolean).join(' · ')}</p>
                              </div>
                              <p className="shrink-0 font-bold tabular-nums text-foreground">{fmtRp(p.amount)}</p>
                            </div>
                            {p.phone && <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground"><Phone className="h-3 w-3 shrink-0" aria-hidden />{p.phone}</p>}
                            {p.address && <p className="mt-0.5 flex items-start gap-1 text-xs text-muted-foreground"><MapPin className="mt-0.5 h-3 w-3 shrink-0" aria-hidden /><span className="line-clamp-2">{p.address}</span></p>}
                            <p className="mt-1 text-xs text-muted-foreground">{[p.areaName, p.profileName].filter(Boolean).join(' · ')}</p>
                            <div className="mt-2 flex flex-wrap items-center gap-2">
                              <MethodLabel method={p.paymentMethod} />
                              <ConfirmState by={p.confirmed_by} />
                              <span className="text-xs text-muted-foreground">{p.collectorName} · {timeOf(p.paidAt)}</span>
                            </div>
                            <p className="mt-1 text-xs text-muted-foreground">{p.invoiceNumber}{p.has_proof && ' · يوجد إيصال تحويل'}</p>
                            <div className="mt-3">{rowAction(p)}</div>
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>

                  {pages > 1 && (
                    <nav className="flex items-center justify-between gap-3" aria-label="الصفحات">
                      <p className="text-xs text-muted-foreground">{(page - 1) * PAGE_SIZE + 1}-{Math.min(page * PAGE_SIZE, filtered.length)} من {filtered.length}</p>
                      <div className="flex items-center gap-2">
                        <Button type="button" variant="outline" size="icon" className="h-9 w-9" aria-label="الصفحة السابقة" disabled={page === 1} onClick={() => setPage((n) => Math.max(1, n - 1))}><ChevronLeft className="h-4 w-4" /></Button>
                        <span className="text-sm font-medium tabular-nums text-foreground">{page} / {pages}</span>
                        <Button type="button" variant="outline" size="icon" className="h-9 w-9" aria-label="الصفحة التالية" disabled={page === pages} onClick={() => setPage((n) => Math.min(pages, n + 1))}><ChevronRight className="h-4 w-4" /></Button>
                      </div>
                    </nav>
                  )}
                </>
              )}

              {/* Appears with the first tick. Fixed rather than sticky: the admin
                  layout clips overflow-x, which stops sticky from sticking. It floats
                  over the rows, hence the border and shadow, and starts after the
                  sidebar (lg:pl-64 in the layout). */}
              {chosen.length > 0 && (
                <div className="h-24 sm:h-16" aria-hidden />
              )}
              {chosen.length > 0 && (
                <div className="fixed inset-x-3 bottom-3 z-40 flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-card p-3 shadow-lg lg:left-[calc(16rem+0.75rem)]" role="region" aria-label="إجراء للدفعات المحددة">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-foreground">تم تحديد {chosen.length} دفعة · {fmtRp(chosenTotal)}</p>
                    <p className="text-xs text-muted-foreground">نقدي {fmtRp(chosenCash)} · تحويل {fmtRp(chosenTotal - chosenCash)}</p>
                  </div>
                  <Button type="button" variant="outline" className="h-9 text-xs" onClick={() => setSelected(new Set())} disabled={busy !== null}>تفريغ التحديد</Button>
                  {chosenDone.length > 0 && (
                    <Button type="button" variant="outline" className="h-9 text-xs text-destructive" onClick={() => setConfirmed(chosenDone, false)} disabled={busy !== null}>
                      {busy === 'undo' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : `إلغاء تأكيد (${chosenDone.length})`}
                    </Button>
                  )}
                  <Button type="button" className="h-9 text-xs" onClick={() => setConfirmed(chosenOpen, true)} disabled={busy !== null || chosenOpen.length === 0}>
                    {busy === 'confirm' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : `تأكيد ${chosenOpen.length} دفعة`}
                  </Button>
                </div>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
