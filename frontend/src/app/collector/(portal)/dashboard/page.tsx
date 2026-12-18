'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import { apiAdmin } from '@/lib/api/client';
import { createMonitorRequestGate } from '@/lib/monitor-request-gate';
import { validCollectorSummary, collectorSummaryKey, collectorPaidPercent, type CollectorSummary as Summary } from '@/lib/collector-dashboard-summary';
import { ChevronLeft, ChevronRight, Receipt, UserX, Wallet, Banknote, Smartphone, BadgePercent, CalendarCheck } from 'lucide-react';
import { ScopeFilter, scopeQuery, type ScopeValue } from '@/components/collector/ScopeFilter';
import { PageHeader, IconBox, ErrorState, ui, fmtRp, toneText } from '@/components/collector/ui';
import { cn } from '@/lib/utils';
import { StatCard } from '@/components/ao';
import { CircleCheck, CircleAlert } from 'lucide-react';

const thisMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

const shiftMonth = (period: string, delta: number) => {
  const [y, m] = period.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

const monthLabel = (period: string) => {
  const [y, m] = period.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('ar-YE-u-nu-latn-ca-gregory', { month: 'long', year: 'numeric' });
};

export default function CollectorDashboardPage() {
  const [result, setResult] = useState<{ key:string; data:Summary } | null>(null);
  const gate = useRef(createMonitorRequestGate()).current;
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<{ key:string; message:string } | null>(null);
  const [period, setPeriod] = useState(thisMonth);
  const [scope, setScope] = useState<ScopeValue>({ areaId: '', routerId: '' });

  const key = collectorSummaryKey(period, scope.areaId, scope.routerId);
  const loadData = useCallback(async () => {
    const request = gate.begin();
    if (request === null) return;
    setLoading(true);
    setFailure(null);
    try {
      const res = await apiAdmin<{ summary: Summary }>(`/api/collector/dashboard?period=${period}${scopeQuery(scope)}`, { cache: 'no-store' });
      if (!gate.current(request)) return;
      if (!validCollectorSummary(res.summary, period)) throw new Error('Invalid summary');
      setResult({ key, data: res.summary });
    } catch {
      if (!gate.current(request)) return;
      setResult(null);
      setFailure({ key, message: 'تعذر تحميل ملخص التحصيل للفترة والنطاق المحددين.' });
    } finally {
      if (gate.finish(request)) setLoading(false);
    }
  }, [period, scope, key, gate]);

  useEffect(() => { void loadData(); return () => gate.invalidate(); }, [loadData, gate]);

  const month = monthLabel(period);
  const isCurrent = period === thisMonth();
  const s = result?.key === key ? result.data : null;
  const error = failure?.key === key ? failure.message : null;
  // Share of this month's billing already paid, by amount (real figures only).
  const paidShare = s ? collectorPaidPercent(s.bill_paid_amount, s.bill_amount) : 0;

  return (
    <div dir="rtl">
      <PageHeader
        title="ملخص التحصيل"
        description="فواتير المشتركين والتحصيلات حسب الشهر"
        actions={
          <>
            <button type="button" aria-label="الشهر السابق" onClick={() => setPeriod((p) => shiftMonth(p, -1))} className={ui.iconBtn}>
              <ChevronRight className="w-4 h-4" />
            </button>
            <div className="flex-1 sm:flex-none min-w-[9.5rem] text-center text-sm font-semibold text-foreground capitalize" aria-live="polite">{month}</div>
            <button type="button" aria-label="الشهر التالي" onClick={() => setPeriod((p) => shiftMonth(p, 1))} className={ui.iconBtn}>
              <ChevronLeft className="w-4 h-4" />
            </button>
            {!isCurrent && (
              <button type="button" onClick={() => setPeriod(thisMonth())} className={cn(ui.btnSecondary, 'px-3')}>
                الشهر الحالي
              </button>
            )}
          </>
        }
      />

      <ScopeFilter value={scope} onChange={setScope} />

      {error && !s ? (
        <ErrorState message={error} onRetry={loadData} />
      ) : !s ? (
        <div className={cn(ui.card, 'h-56 animate-pulse')} aria-label="جارٍ تحميل الملخص" />
      ) : (
        <>
        <div className={cn('mb-4 grid grid-cols-2 gap-3 xl:grid-cols-4 transition-opacity', loading && 'opacity-60')}>
          <StatCard title="غير مسددة" value={fmtRp(s.unpaid_amount)} hint={`${s.unpaid_count} فاتورة`} icon={<CircleAlert />} tone="red" href="/collector/billing" />
          <StatCard title="مسددة" value={fmtRp(s.bill_paid_amount)} hint={`${s.bill_paid_count} من ${s.bill_count} فاتورة`} icon={<CircleCheck />} tone="emerald" />
          <StatCard title="تحصيلاتي" value={fmtRp(s.total_amount)} hint={`${s.invoice_count} عملية`} icon={<Wallet />} tone="violet" href="/collector/settlements" />
          <StatCard title="المشتركون المعزولون" value={s.isolir_count.toLocaleString('en-US')} hint="حاليًا" icon={<UserX />} tone="amber" href="/collector/isolir" />
        </div>
        <div className={cn('grid gap-4 lg:grid-cols-5 lg:items-start transition-opacity', loading && 'opacity-60')}>
          {/* Focal point: what is still to collect this month. */}
          <section className={cn(ui.card, 'ao-hero p-4 sm:p-5 lg:col-span-3 [&>*]:relative')} aria-labelledby="billing-title">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 id="billing-title" className="text-sm font-semibold text-foreground capitalize">فواتير {month}</h3>
                <p className="text-xs text-muted-foreground mt-0.5">الفواتير المستحقة في الشهر المحدد ضمن نطاق عملك</p>
              </div>
              <IconBox tone="blue"><Receipt className="w-5 h-5" /></IconBox>
            </div>

            <div className="mt-4">
              <p className="text-xs font-medium text-muted-foreground">غير مسددة</p>
              <p className={cn('text-2xl sm:text-3xl font-semibold tabular-nums tracking-tight', s.unpaid_amount > 0 ? toneText('red') : 'text-foreground')}>
                {fmtRp(s.unpaid_amount)}
              </p>
              <p className="text-sm text-muted-foreground">{s.unpaid_count} فاتورة</p>
            </div>

            {s.bill_count > 0 ? (
              <div className="mt-4">
                <div className="h-2 rounded-full bg-muted overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={paidShare} aria-label="نسبة قيمة الفواتير المسددة">
                  <div className="h-full rounded-full bg-emerald-600 dark:bg-emerald-400" style={{ width: `${paidShare}%` }} />
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
                  <div>
                    <dt className="text-xs text-muted-foreground">مسددة ({paidShare}%)</dt>
                    <dd className={cn('font-semibold', toneText('green'))}>{fmtRp(s.bill_paid_amount)} <span className="font-normal text-muted-foreground">· {s.bill_paid_count}</span></dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">إجمالي الفواتير</dt>
                    <dd className="font-semibold text-foreground">{fmtRp(s.bill_amount)} <span className="font-normal text-muted-foreground">· {s.bill_count}</span></dd>
                  </div>
                </dl>
              </div>
            ) : (
              <p className="mt-4 text-sm text-muted-foreground">لا توجد فواتير مستحقة في الشهر المحدد.</p>
            )}

            <div className="mt-5 flex flex-col sm:flex-row gap-2">
              <Link href="/collector/billing" className={cn(ui.btnPrimary, 'sm:flex-1')}>عرض الفواتير</Link>
              <Link href="/collector/isolir" className={cn(ui.btnSecondary, 'sm:flex-1')}>
                <UserX className="w-4 h-4" /> {s.isolir_count} مشترك معزول حاليًا
              </Link>
            </div>
          </section>

          {/* Collections: a breakdown list, not four equal tiles. */}
          <section className={cn(ui.card, 'p-5 lg:col-span-2')} aria-labelledby="collect-title">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 id="collect-title" className="text-sm font-semibold text-foreground">تحصيلاتي</h3>
                <p className="text-xs text-muted-foreground mt-0.5 capitalize">{month}</p>
              </div>
              <IconBox tone="green"><Wallet className="w-5 h-5" /></IconBox>
            </div>
            <p className="mt-3 text-2xl font-bold tabular-nums tracking-tight text-foreground">{fmtRp(s.total_amount)}</p>
            <p className="text-sm text-muted-foreground">{s.invoice_count} عملية</p>

            <ul className="mt-4 divide-y divide-border border-t border-border">
              {isCurrent && (
                <li className="flex items-center gap-3 py-3">
                  <IconBox tone="blue" size="sm"><CalendarCheck className="w-4 h-4" /></IconBox>
                  <span className="flex-1 text-sm text-foreground">اليوم <span className="text-muted-foreground">· {s.today_count} عملية</span></span>
                  <span className="text-sm font-semibold text-foreground">{fmtRp(s.today_amount)}</span>
                </li>
              )}
              <li className="flex items-center gap-3 py-3">
                <IconBox tone="slate" size="sm"><Banknote className="w-4 h-4" /></IconBox>
                <span className="flex-1 text-sm text-foreground">نقدًا</span>
                <span className="text-sm font-semibold text-foreground">{fmtRp(s.cash_amount)}</span>
              </li>
              <li className="flex items-center gap-3 py-3">
                <IconBox tone="slate" size="sm"><Smartphone className="w-4 h-4" /></IconBox>
                <span className="flex-1 text-sm text-foreground">تحويل</span>
                <span className="text-sm font-semibold text-foreground">{fmtRp(s.transfer_amount)}</span>
              </li>
              <li className="flex items-center gap-3 py-3">
                <IconBox tone="slate" size="sm"><BadgePercent className="w-4 h-4" /></IconBox>
                <span className="flex-1 text-sm text-foreground">خصم</span>
                <span className="text-sm font-semibold text-foreground">{fmtRp(s.discount_amount)}</span>
              </li>
            </ul>
            <Link href="/collector/settlements" className={cn(ui.btnSecondary, 'mt-2 w-full')}>عرض التحصيلات اليومية</Link>
          </section>
        </div>
        </>
      )}
    </div>
  );
}
