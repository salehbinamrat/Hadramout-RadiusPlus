'use client';

import { memo, useId, useState, type PointerEvent } from 'react';

// The dashboard shows up to three series and at most 90 daily positions. Draw
// directly at percentages to avoid per-tab layout measurements and animation.
type Point = { label?: string; date?: string; month?: string; income: number; expense: number; previousIncome?: number };
type TrendProps = { showExpenses?: boolean; data: Point[]; loading: boolean; xKey?: 'label' | 'month'; height: number };
type StatusProps = {
  data: { name: string; value: number }[];
  colors: Record<string, string>;
  loading: boolean;
  centerLabel: string;
  height: number;
};
const amount = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const tick = new Intl.NumberFormat('ar-YE-u-nu-latn', { notation: 'compact', maximumSignificantDigits: 3 });
const percent = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });
const allSeries = [
  { key: 'income', label: 'الإيرادات', color: 'var(--income)', style: 'solid' },
  { key: 'previousIncome', label: 'إيرادات الفترة السابقة', color: 'var(--comparison)', style: 'dashed' },
  { key: 'expense', label: 'المصروفات', color: 'var(--expense)', style: 'dotted' },
] as const;

function Placeholder({ loading, height }: { loading: boolean; height: number }) {
  return <div className="grid place-items-center text-xs text-muted-foreground" style={{ height }}>
    {loading ? 'جارٍ التحميل…' : 'لا توجد بيانات متاحة'}
  </div>;
}

export const RevenueTrendChart = memo(function RevenueTrendChart({ data, showExpenses = false, xKey = 'month', loading, height }: TrendProps) {
  const id = useId();
  const [index, setIndex] = useState<number | null>(null);
  if (loading || !data.length) return <Placeholder height={height} loading={loading} />;
  const comparison = data.every(point => Number.isFinite(point.previousIncome));
  const series = allSeries.filter(s => s.key === 'income' || (s.key === 'expense' ? showExpenses : comparison));
  if (data.some(p => series.some(s => !Number.isFinite(p[s.key])))) {
    return <p role="status">تعذّر عرض اتجاه الإيرادات بسبب قيم غير مكتملة.</p>;
  }
  const last = data.length - 1;
  const active = Math.min(index ?? last, last);
  const current = data[active];
  function selectPosition(e: PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width) setIndex(Math.min(last, Math.max(0, Math.round(last * (e.clientX - rect.left) / rect.width))));
  }
  const values = data.flatMap(p => series.map(s => p[s.key]!));
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  const unit = 10 ** Math.floor(Math.log10((max - min || 4) / 4));
  const step = [1, 2, 2.5, 5, 10].find(n => n * unit * 4 >= max - min) ?? 10;
  const interval = max === min ? 1 : step * unit;
  const lower = Math.floor(min / interval) * interval;
  const upper = max === min ? 4 : Math.ceil(max / interval) * interval;
  const x = (i: number) => last ? i * 100 / last : 50;
  const y = (v: number) => (upper - v) * 100 / (upper - lower);
  const labels = Array.from({ length: Math.round((upper - lower) / interval) + 1 }, (_, i) => lower + i * interval);
  const ticks = [...new Set([0, Math.round(last / 4), Math.round(last / 2), Math.round(last * 3 / 4), last])];
  const reading = current[xKey] + '، ' + series.map(s => s.label + ' ' + amount.format(current[s.key]!) + ' ر.ي').join('، ');

  return <div data-dashboard-chart="trend" className="min-w-0 [--income:#087E73] [--comparison:#9E3052] [--expense:#B56A15] dark:[--income:#2dd4bf] dark:[--comparison:#fda4af] dark:[--expense:#fcd34d]">
    <div className="mb-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 text-xs">
      <bdi className="font-semibold">{current[xKey]}</bdi>
      {series.map(s => <span key={s.key} className="inline-flex items-center gap-1.5">
        <span aria-hidden className="w-4" style={{ borderTopWidth: 3, borderTopColor: s.color, borderTopStyle: s.style }} />
        {s.label} <bdi className="font-semibold tabular-nums">{amount.format(current[s.key]!)}</bdi> ر.ي
      </span>)}
    </div>
    <div dir="ltr" className="relative mb-8 touch-pan-y rounded-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary"
      style={{ height: height - 76, marginLeft: 76, marginRight: 6 }} role="slider" tabIndex={0} aria-label={showExpenses ? 'تفاصيل الإيرادات والمصروفات حسب الفترة' : 'تفاصيل الإيرادات حسب الفترة'}
      aria-valuemin={0} aria-valuemax={last} aria-valuenow={active} aria-valuetext={reading}
      onPointerMove={selectPosition}
      onPointerDown={selectPosition}
      onKeyDown={e => {
        const target: Record<string, number> = {
          ArrowRight: active + 1, ArrowUp: active + 1, ArrowLeft: active - 1, ArrowDown: active - 1,
          Home: 0, End: last, PageDown: active - 7, PageUp: active + 7,
        };
        if (!Object.hasOwn(target, e.key)) return;
        e.preventDefault();
        setIndex(Math.max(0, Math.min(last, target[e.key])));
      }}>
      {labels.map(v => <div key={v} aria-hidden className="absolute w-full border-t border-dashed" style={{ top: y(v) + '%', borderColor: 'rgba(128,140,157,.32)' }}>
        <span dir="rtl" style={{ right: 'calc(100% + 6px)' }} className="absolute -translate-y-1/2 whitespace-nowrap text-[11px] tabular-nums text-muted-foreground">{tick.format(v)}</span>
      </div>)}
      <svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden className="absolute inset-0 overflow-visible">
        {series.map(s => {
          const points = data.map((p, i) => x(i) + ',' + y(p[s.key]!)).join(' ');
          const gradient = id + s.key;
          return <g key={s.key}>
            <defs><linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={s.color} stopOpacity=".21" />
              <stop offset="100%" stopColor={s.color} stopOpacity=".015" />
            </linearGradient></defs>
            {last > 0 && s.key === 'income' && <polygon points={'0,' + y(0) + ' ' + points + ' 100,' + y(0)} fill={'url(#' + gradient + ')'} />}
            <polyline points={points} fill="none" stroke={s.color} strokeWidth="2.5" strokeLinejoin="round"
              strokeDasharray={s.key === 'expense' ? '2 3' : s.key === 'previousIncome' ? '7 4' : undefined} vectorEffect="non-scaling-stroke" />
          </g>;
        })}
      </svg>
      <div aria-hidden className="absolute inset-y-0 border-l border-dotted border-muted-foreground" style={{ left: x(active)+'%' }} />
      {series.map(s => <div key={s.key} aria-hidden className="absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 bg-card"
        style={{ left: x(active)+'%', top: y(current[s.key]!)+'%', borderColor: s.color }} />)}
      {ticks.map(i => <bdi key={i} aria-hidden
        className={'absolute top-full mt-2 whitespace-nowrap text-[11px] text-muted-foreground ' + (i && i !== last && i !== Math.round(last/2) ? 'hidden md:block' : '')}
        style={{ left: x(i)+'%', transform: 'translateX(' + (i === last && last ? -100 : i === 0 && last ? 0 : -50) + '%)' }}>
        {data[i][xKey]}
      </bdi>)}
    </div>
    <details className="mt-2 text-xs">
      <summary className="ao-focus min-h-11 cursor-pointer rounded-md py-3 text-muted-foreground">عرض الأرقام في جدول</summary>
      <div className="max-h-72 overflow-auto">
        <table className="w-full text-start tabular-nums">
          <caption className="sr-only">المبالغ بالريال اليمني حسب الفترة</caption>
          <thead><tr className="[&>*]:p-2">
            <th scope="col" className="text-start">الفترة</th>
            {series.map(s => <th key={s.key} scope="col">{s.label} (ر.ي)</th>)}
          </tr></thead>
          <tbody>{data.map((point, i) => <tr key={point.date || i} className="border-t border-border [&>*]:p-2">
            <th scope="row" className="text-start font-medium">{point[xKey]}</th>
            {series.map(s => <td key={s.key} className="text-center" dir="ltr">{amount.format(point[s.key]!)}</td>)}
          </tr>)}</tbody>
        </table>
      </div>
    </details>
  </div>;
});

export const StatusDonut = memo(function StatusDonut({ data, colors, loading, height, centerLabel }: StatusProps) {
  if (loading || !data.length) return <Placeholder height={height} loading={loading} />;
  if (data.some(d => !Number.isSafeInteger(d.value) || d.value < 0)) return <p role="status">تعذّر عرض توزيع المشتركين.</p>;
  const total = data.reduce((sum, d) => sum + d.value, 0);
  const arcs = data.map((d, i) => {
    const fraction = total ? d.value / total : 0;
    const before = data.slice(0, i).reduce((sum, row) => sum + row.value, 0);
    return { ...d, start: total ? before / total : 0, fraction, color: colors[d.name] ?? ['#64748b', '#0ea5e9', '#6366f1'][i % 3] };
  });
  return <div data-dashboard-chart="status" className="flex flex-col items-center gap-4 sm:flex-row xl:flex-col">
    <div className="relative shrink-0" style={{ width: height, height }}>
      <svg width="100%" height="100%" viewBox="0 0 100 100" aria-hidden>
        <circle cx="50" cy="50" r="42" stroke="var(--muted)" strokeWidth="13" fill="none" />
        {arcs.map(a => a.fraction > 0 && <circle key={a.name} cx="50" cy="50" r="42" fill="none"
          transform="rotate(-90 50 50)" pathLength="100" strokeWidth="13" stroke={a.color}
          strokeDasharray={a.fraction * 100 + ' 100'} strokeDashoffset={-100 * a.start}>
          <title>{a.name} · {amount.format(a.value)} · {percent.format(a.fraction)}</title>
        </circle>)}
      </svg>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
        <bdi className={total >= 100000 ? 'text-base font-bold' : 'text-2xl font-bold'}>{amount.format(total)}</bdi>
        <span className="text-xs text-muted-foreground">{centerLabel}</span>
      </div>
    </div>
    <table className="w-full min-w-0 text-start"><caption className="sr-only">حالات المشتركين وعدد الحسابات والنسبة</caption>
      <tbody className="divide-y divide-border">
      {arcs.map(a => <tr key={a.name} className="text-sm"><th scope="row" className="flex items-center gap-2.5 py-2 text-start font-normal">
        <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: a.color }} />
        <span className="min-w-0 flex-1 break-words">{a.name}</span></th>
        <td className="text-end font-semibold tabular-nums"><bdi>{amount.format(a.value)}</bdi></td>
        <td className="w-14 text-end text-xs tabular-nums text-muted-foreground"><bdi>{percent.format(a.fraction)}</bdi></td>
      </tr>)}
      </tbody></table>
  </div>;
});
