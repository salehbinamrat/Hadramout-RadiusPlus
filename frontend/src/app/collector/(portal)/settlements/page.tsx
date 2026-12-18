'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { apiAdmin } from '@/lib/api/client';
import { todayWIBStr, getCurrentTimezone } from '@/lib/timezone';
import { createMonitorRequestGate } from '@/lib/monitor-request-gate';
import { validSettlementDay, validSettlementRange, validCalendarDay, formatSettlementDay, formatSettlementInstant } from '@/lib/collector-settlements-display';
import { ChevronDown, RefreshCw, Wallet, CalendarRange } from 'lucide-react';
import { PageHeader, StatusPill, LoadingState, ErrorState, EmptyState, chipClass, ui, fmtRp } from '@/components/collector/ui';
import { PaymentList } from '@/components/collector/PaymentList';
import { cn } from '@/lib/utils';

const fmtDate = formatSettlementDay;

function Confirmation({ by, at }: { by?: string; at?: string }) {
  return by
    ? <StatusPill tone="green">استلمتها الإدارة{at ? ` ${formatSettlementInstant(at, getCurrentTimezone())}` : ''}</StatusPill>
    : <StatusPill tone="amber">لم تستلمها الإدارة بعد</StatusPill>;
}

function Summary({ summary }: { summary: any }) {
  const rows = [
    { label: 'نقدًا', value: summary?.cash_amount },
    { label: 'تحويل', value: summary?.transfer_amount },
    { label: 'خصم', value: summary?.discount_amount },
  ];
  return (
    <div className={cn(ui.card, 'p-4 mb-3 lg:mb-0')}>
      <p className="text-xs text-muted-foreground">إجمالي التسويات · {summary?.invoice_count || 0} فاتورة</p>
      <p className="text-2xl font-extrabold tracking-tight text-foreground">{fmtRp(summary?.total_amount)}</p>
      <dl className="mt-3 grid grid-cols-3 gap-2 border-t border-border pt-3">
        {rows.map((r) => (
          <div key={r.label}>
            <dt className="text-xs text-muted-foreground">{r.label}</dt>
            <dd className="text-sm font-semibold text-foreground">{fmtRp(r.value)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function Payments({ invoices = [] }: { invoices?: any[] }) {
  if (!invoices.length) {
    return <EmptyState icon={<Wallet className="w-5 h-5" />} title="لا توجد مدفوعات" hint="تظهر هنا الفواتير التي سجلت سدادها في هذا اليوم." />;
  }
  return <PaymentList rows={invoices} />;
}

export default function CollectorSettlementsPage() {
  const today = todayWIBStr();
  const dailyGate = useRef(createMonitorRequestGate()).current;
  const rangeGate = useRef(createMonitorRequestGate()).current;
  const detailGate = useRef(createMonitorRequestGate()).current;
  const [mode, setMode] = useState<'daily' | 'range'>('daily');
  const [date, setDate] = useState(today);
  const [dateFrom, setDateFrom] = useState(today.slice(0, 7) + '-01');
  const [dateTo, setDateTo] = useState(today);
  const [loading, setLoading] = useState(true);
  const [daily, setDaily] = useState<{ key: string; value: any } | null>(null);
  const [rangeLoading, setRangeLoading] = useState(false);
  const [range, setRange] = useState<{ key: string; value: any } | null>(null);
  const [expandedRow, setExpandedRow] = useState<string | null>(null);
  const [detail, setDetail] = useState<{ key: string; value: any } | null>(null);
  const [dailyFailure, setDailyFailure] = useState<{ key: string; message: string } | null>(null);
  const [rangeFailure, setRangeFailure] = useState<{ key: string; message: string } | null>(null);
  const [detailFailure, setDetailFailure] = useState<{ key: string; message: string } | null>(null);
  const rangeKey = JSON.stringify([dateFrom, dateTo]);
  const data = daily?.key === date ? daily.value : null;
  const rangeData = range?.key === rangeKey ? range.value : null;
  const dailyError = dailyFailure?.key === date ? dailyFailure.message : null;
  const rangeError = rangeFailure?.key === rangeKey ? rangeFailure.message : null;
  const detailKey = JSON.stringify([rangeKey, expandedRow]);
  const detailError = detailFailure?.key === detailKey ? detailFailure.message : null;

  const resetDetail = useCallback(() => {
    detailGate.invalidate();
    setExpandedRow(null);
    setDetail(null);
    setDetailFailure(null);
  }, [detailGate]);

  const fetchDaily = useCallback(async (d: string) => {
    const request = dailyGate.begin();
    if (request === null) return;
    setLoading(true);
    setDaily(null);
    setDailyFailure(null);
    try {
      if (!validCalendarDay(d)) throw new Error('Invalid day');
      const res = await apiAdmin<any>(`/api/collector/my-settlements?date=${encodeURIComponent(d)}`, { cache: 'no-store' });
      if (!dailyGate.current(request)) return;
      if (!validSettlementDay(res, d)) throw new Error('Invalid daily settlement');
      setDaily({ key: d, value: res });
    } catch {
      if (dailyGate.current(request)) setDailyFailure({ key: d, message: 'تعذر تحميل التسوية اليومية. تحقق من التاريخ وأعد المحاولة.' });
    } finally {
      if (dailyGate.finish(request)) setLoading(false);
    }
  }, [dailyGate]);

  const fetchRange = useCallback(async () => {
    resetDetail();
    const request = rangeGate.begin();
    if (request === null) return;
    setRangeLoading(true);
    setRange(null);
    setRangeFailure(null);
    try {
      if (!validCalendarDay(dateFrom) || !validCalendarDay(dateTo) || dateFrom > dateTo) {
        setRangeFailure({ key: rangeKey, message: 'حدد تاريخ بداية ونهاية صالحين، بحيث لا يسبق تاريخ النهاية تاريخ البداية.' });
        return;
      }
      const res = await apiAdmin<any>(`/api/collector/my-settlements/range?date_from=${encodeURIComponent(dateFrom)}&date_to=${encodeURIComponent(dateTo)}`, { cache: 'no-store' });
      if (!rangeGate.current(request)) return;
      if (!validSettlementRange(res, dateFrom, dateTo)) throw new Error('Invalid settlement range');
      setRange({ key: rangeKey, value: res });
    } catch {
      if (rangeGate.current(request)) setRangeFailure({ key: rangeKey, message: 'تعذر تحميل التسويات للفترة المحددة.' });
    } finally {
      if (rangeGate.finish(request)) setRangeLoading(false);
    }
  }, [dateFrom, dateTo, rangeKey, rangeGate, resetDetail]);

  const loadDetail = async (d: string) => {
    const request = detailGate.begin();
    if (request === null) return;
    const key = JSON.stringify([rangeKey, d]);
    setDetail(null);
    setDetailFailure(null);
    try {
      const res = await apiAdmin<any>(`/api/collector/my-settlements?date=${encodeURIComponent(d)}`, { cache: 'no-store' });
      if (!detailGate.current(request)) return;
      if (!validSettlementDay(res, d)) throw new Error('Invalid settlement detail');
      setDetail({ key, value: res });
    } catch {
      if (detailGate.current(request)) setDetailFailure({ key, message: 'تعذر تحميل تفاصيل اليوم المحدد.' });
    } finally {
      detailGate.finish(request);
    }
  };

  const toggleDay = (d: string) => {
    resetDetail();
    if (expandedRow === d) return;
    setExpandedRow(d);
    void loadDetail(d);
  };
  const changeRange = () => {
    rangeGate.invalidate();
    setRangeLoading(false);
    setRange(null);
    setRangeFailure(null);
    resetDetail();
  };
  const changeMode = (next: 'daily' | 'range') => {
    if (next === mode) return;
    dailyGate.invalidate();
    setDaily(null);
    setDailyFailure(null);
    changeRange();
    setMode(next);
  };

  useEffect(() => {
    if (mode === 'daily') void fetchDaily(date);
    return () => dailyGate.invalidate();
  }, [mode, date, fetchDaily, dailyGate]);

  // Keep the existing explicit range-search button. Load on entry only.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (mode === 'range') void fetchRange(); }, [mode]);
  useEffect(() => () => { rangeGate.invalidate(); detailGate.invalidate(); }, [rangeGate, detailGate]);

  return (
    <div dir="rtl">
      <PageHeader title="تسوياتي" description="الفواتير التي سجلت سدادها حسب اليوم أو الفترة" />

      <div className="flex gap-2 mb-4" role="group" aria-label="طريقة العرض">
        {[{ key: 'daily', label: 'حسب اليوم' }, { key: 'range', label: 'فترة محددة' }].map((m) => (
          <button key={m.key} type="button" aria-pressed={mode === m.key} onClick={() => changeMode(m.key as 'daily' | 'range')} className={chipClass(mode === m.key)}>
            {m.label}
          </button>
        ))}
      </div>

      {mode === 'daily' ? (
        <div>
          <div className="flex gap-2 items-end mb-4">
            <div className="flex-1 sm:flex-none sm:w-56">
              <label htmlFor="day" className="text-xs text-muted-foreground block mb-1">التاريخ</label>
              <input id="day" type="date" value={date} onChange={(e) => { if (e.target.value === date) return; dailyGate.invalidate(); setDaily(null); setDailyFailure(null); setLoading(true); setDate(e.target.value); }} className={ui.input} />
            </div>
            <button type="button" onClick={() => fetchDaily(date)} aria-label="إعادة التحميل" className={ui.iconBtn}>
              <RefreshCw className={cn('w-4 h-4', loading && 'animate-spin')} />
            </button>
          </div>

          {(loading || (!data && !dailyError)) ? (
            <LoadingState label="جارٍ تحميل التسويات..." />
          ) : dailyError ? (
            <ErrorState message={dailyError} onRetry={() => fetchDaily(date)} />
          ) : data ? (
            <div className={cn(loading && 'opacity-60')}>
              <div className="flex items-center gap-x-3 gap-y-2 flex-wrap mb-3">
                <p className="text-sm font-medium text-foreground">{fmtDate(data.date)}</p>
                <Confirmation by={data.confirmation?.confirmed_by} at={data.confirmation?.confirmed_at} />
              </div>
              {/* Wide screens: the day's total beside its payments table. */}
              <div className="lg:grid lg:grid-cols-[320px_minmax(0,1fr)] lg:gap-4 lg:items-start">
                <Summary summary={data.summary} />
                <Payments invoices={data.invoices} />
              </div>
            </div>
          ) : null}
        </div>
      ) : (
        <div>
          <div className="grid grid-cols-2 sm:flex gap-2 items-end mb-4">
            <div className="sm:w-48">
              <label htmlFor="from" className="text-xs text-muted-foreground block mb-1">من</label>
              <input id="from" type="date" value={dateFrom} onChange={(e) => { if (e.target.value === dateFrom) return; changeRange(); setDateFrom(e.target.value); }} className={ui.input} />
            </div>
            <div className="sm:w-48">
              <label htmlFor="to" className="text-xs text-muted-foreground block mb-1">إلى</label>
              <input id="to" type="date" value={dateTo} onChange={(e) => { if (e.target.value === dateTo) return; changeRange(); setDateTo(e.target.value); }} className={ui.input} />
            </div>
            <button type="button" onClick={fetchRange} className={cn(ui.btnPrimary, 'col-span-2')}>
              <CalendarRange className="w-4 h-4" /> عرض
            </button>
          </div>

          {rangeLoading ? (
            <LoadingState label="جارٍ تحميل ملخص التسويات..." />
          ) : rangeError ? (
            <ErrorState message={rangeError} onRetry={fetchRange} />
          ) : rangeData ? (
            rangeData.rows.length === 0 ? (
              <EmptyState icon={<CalendarRange className="w-5 h-5" />} title="لا توجد تسويات خلال هذه الفترة" hint="اختر فترة أخرى." />
            ) : (
              <ul className="space-y-2">
                {rangeData.rows.map((row: any) => {
                  const open = expandedRow === row.date;
                  return (
                    <li key={row.date} className={ui.card}>
                      <button
                        type="button"
                        onClick={() => toggleDay(row.date)}
                        aria-expanded={open}
                        className="w-full text-start p-4 flex items-start gap-3 rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="font-semibold text-foreground">{formatSettlementDay(row.date)}</p>
                          <p className="text-xs text-muted-foreground mt-0.5">
                            {row.invoice_count} فاتورة · نقدًا {fmtRp(row.cash_amount)} · تحويل {fmtRp(row.transfer_amount)}
                          </p>
                          <div className="mt-2"><Confirmation by={row.confirmed_by} at={row.confirmed_at} /></div>
                        </div>
                        <p className="text-sm font-bold text-foreground shrink-0">{fmtRp(row.total_amount)}</p>
                        <ChevronDown className={cn('w-5 h-5 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} aria-hidden />
                      </button>
                      {open && (
                        <div className="border-t border-border p-3">
                          {detail?.key === detailKey ? (
                            <Payments invoices={detail.value.invoices} />
                          ) : detailError ? (
                            <ErrorState message={detailError} onRetry={() => loadDetail(row.date)} />
                          ) : (
                            <LoadingState label="جارٍ تحميل التفاصيل..." />
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )
          ) : null}
        </div>
      )}
    </div>
  );
}
