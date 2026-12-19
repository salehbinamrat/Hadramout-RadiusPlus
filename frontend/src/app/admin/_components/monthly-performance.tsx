'use client';

import { useState } from 'react';
import { CalendarDays, MapPin, Wallet, Ticket } from 'lucide-react';
import { SectionCard } from '@/components/ao';
import { reconciles, type Amounts, type MonthlyFinancials } from '@/lib/dashboard-measures';

type Metric = 'collected' | 'voucherSales';
const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const short = new Intl.NumberFormat('ar-YE-u-nu-latn', { notation: 'compact', maximumSignificantDigits: 3 });
const money = (n: number) => number.format(n) + ' ر.ي';
const labels = { collected: 'المقبوضات الخارجية', voucherSales: 'مبيعات الكروت' };
const count = (row: Amounts, metric: Metric) => metric === 'collected' ? row.paymentCount : row.voucherCount;

function DetailTable({ rows, heading, metric, totals }: {
  rows: (Amounts & { label: string })[]; heading: string; metric: Metric; totals: Amounts;
}) {
  return <details className="mt-3 border-t border-border text-xs">
    <summary className="ao-focus min-h-11 cursor-pointer rounded-md py-3 font-semibold text-[#800020] dark:text-rose-200">جدول {heading} · {rows.length}</summary>
    <div className="max-h-60 overflow-auto">
      <table className="w-full text-start tabular-nums">
        <caption className="sr-only">{labels[metric]} حسب {heading} بالريال اليمني</caption>
        <thead className="sticky top-0 bg-muted"><tr className="[&>*]:p-2">
          <th scope="col" className="text-start">{heading}</th>
          <th scope="col">{metric === 'collected' ? 'دفعات' : 'كروت'}</th>
          <th scope="col" className="text-end">المبلغ (ر.ي)</th>
        </tr></thead>
        <tbody>{rows.map((row,i) => <tr key={i} className="border-b border-border [&>*]:p-2">
          <th scope="row" className="text-start font-medium"><bdi>{row.label}</bdi></th>
          <td className="text-center">{number.format(count(row,metric))}</td>
          <td className="text-end"><bdi>{number.format(row[metric])}</bdi></td>
        </tr>)}</tbody>
        <tfoot><tr className="bg-muted font-bold [&>*]:p-2">
          <th scope="row" className="text-start">الإجمالي</th><td className="text-center">{number.format(count(totals,metric))}</td>
          <td className="text-end"><bdi>{number.format(totals[metric])}</bdi></td>
        </tr></tfoot>
      </table>
    </div>
  </details>;
}

export function MonthlyPerformance({ data, month, period, network, pending, onRetry }: {
  data?: MonthlyFinancials | null; month: string; period: string; network: string; pending: boolean; onRetry: () => void;
}) {
  const [selection, setSelection] = useState<Metric>('collected');
  const [day, setDay] = useState<number | null>(null);
  const [expanded, setExpanded] = useState(false);
  const scope = period + ' · ' + network + ' · بتوقيت عدن';
  if (!reconciles(data, month)) return <SectionCard title="الحركة المالية" description={scope} icon={<Wallet/>}>
    <div role="status" className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
      {pending ? 'جارٍ تحميل المبالغ…' : data ? 'التفاصيل لا تطابق الإجمالي. أعد تحميل المبالغ.' : 'تعذّر جلب المقبوضات والمبيعات لهذه الفترة.'}
      {!pending && <button type="button" className="ao-focus min-h-11 rounded-xl border px-4 font-semibold text-[#800020] dark:text-rose-200" onClick={onRetry}>إعادة المحاولة</button>}
    </div>
  </SectionCard>;

  const metric = data.voucherSalesAvailable ? selection : 'collected';
  const { daily, sites, totals, previous } = data;
  const selected = Math.min(day ?? daily.length - 1, daily.length - 1);
  const rows = daily.map(row => ({ ...row, label: row.date }));
  const ranked = sites.map(row => ({...row,label:row.name})).sort((a,b) => b[metric] - a[metric] || a.name.localeCompare(b.name, 'ar'));
  const peak = Math.max(...daily.map(row => row[metric]), 1);
  const barMax = ranked[0]?.[metric] || 1;
  const color = metric === 'collected' ? 'var(--receipts)' : 'var(--sales)';
  const chosen = daily[selected];
  return <section aria-label="الحركة المالية الشهرية" data-monthly={metric}
    className="space-y-4 [--receipts:#941538] [--sales:#08766D] dark:[--receipts:#fda4af] dark:[--sales:#5eead4]">
    <div className="grid gap-4 xl:grid-cols-12">
      <SectionCard title="الحركة المالية" description={scope} icon={<CalendarDays/>} tone="red" className="xl:col-span-8">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="group" aria-label="قيمة الرسم">
          {(['collected', 'voucherSales'] as const).map(key => {
            const visible = key === 'collected' || data.voucherSalesAvailable;
            const active = key === metric;
            const Icon = key === 'collected' ? Wallet : Ticket;
            return <button key={key} type="button" aria-pressed={active} disabled={!visible}
              onClick={() => {setSelection(key);setDay(null);}}
              className="ao-focus min-w-0 rounded-2xl border bg-muted/30 p-3 text-start transition-colors enabled:hover:bg-muted disabled:opacity-75 sm:p-4"
              style={active ? { borderColor: color, backgroundColor: 'color-mix(in srgb, '+color+' 7%, transparent)' } : {}}>
              <span className="flex items-center gap-2 text-sm font-semibold" style={{color: active ? color : undefined}}>
                <Icon aria-hidden className="h-4 w-4"/>{labels[key]}
                {active && <span className="ms-auto rounded-full bg-card px-2 py-1 text-[11px]">معروض</span>}
              </span>
              <span className="mt-1 block break-words text-xl font-extrabold tabular-nums sm:text-2xl" data-value={visible ? totals[key] : undefined}>
                {visible ? <bdi>{money(totals[key])}</bdi> : 'غير متاح'}
              </span>
              <span className="block text-xs text-muted-foreground">
                {visible ? number.format(count(totals,key)) + (key === 'collected' ? ' دفعة مكتملة' : ' كرتًا') : 'خارج نطاق صلاحية الحساب'}
              </span>
            </button>;
          })}
        </div>
        <p className="mt-2 text-xs leading-6 text-muted-foreground">
          {metric === 'collected' ? 'دفعات مكتملة من خارج المحفظة. تُستبعد تسويات الرصيد والخصومات.' :
            'قيمة البيع بالسعر المحفوظ للكرت، وتُعرض مستقلة عن المقبوضات.'}
          {metric === 'voucherSales' && totals.missingPrices > 0 && <strong className="block text-amber-700 dark:text-amber-300">{number.format(totals.missingPrices)} كرتًا بلا سعر موثّق. المبلغ جزئي.</strong>}
        </p>
        <div data-dashboard-chart="daily" className="mt-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold">{metric === 'collected' ? 'التحصيل اليومي' : 'المبيعات اليومية'}</span>
            <span aria-live="polite"><bdi>{chosen.date}</bdi> · <strong className="tabular-nums">{money(chosen[metric])}</strong></span>
          </div>
          <div dir="ltr" className="relative flex h-40 gap-0.5 border-b border-border sm:gap-1 rounded-sm focus-within:outline-2 focus-within:outline-offset-4 focus-within:outline-primary" style={{marginLeft:76}}>
            {[0,0.5,1].map(value => <div key={value} aria-hidden className="absolute inset-x-0 border-t border-dashed border-border"
              style={{ bottom: value * 100 + '%' }}><span dir="rtl" className="absolute right-full mr-2 -translate-y-1/2 whitespace-nowrap text-[11px] tabular-nums text-muted-foreground">{short.format(value * peak)}</span></div>)}
            {daily.map((row,i) => <div key={row.date} aria-hidden className="relative flex min-w-0 flex-1 items-end justify-center">
              <div className="w-full max-w-12 rounded-t-sm" style={{height: 100 * row[metric]/peak+'%', backgroundColor: color,opacity: selected===i ? 1 : .63}}/>
              {selected===i && <span className="absolute inset-0 rounded-t bg-foreground/5 ring-1 ring-inset" style={{color}}/>}
              {(i===0 || i===daily.length-1 || (i%5===4 && daily.length-i>3)) &&
                <span className="absolute top-full mt-2 text-[11px] tabular-nums text-muted-foreground">{i+1}</span>}
            </div>)}
            <input className="absolute inset-0 h-full w-full cursor-pointer opacity-0" aria-label="تحديد اليوم" aria-valuetext={chosen.date+" · "+money(chosen[metric])} type="range"
              min="0" max={daily.length-1} value={selected} onChange={e=>setDay(Number(e.target.value))}/>
          </div>
          <div className="mt-7 flex flex-wrap items-center justify-between gap-1 text-xs text-muted-foreground">
            <span>الفترة المقابلة من الشهر السابق · <bdi>{money(previous[metric])}</bdi></span>
            <span className="flex gap-1">{([-1,1] as const).map(delta=><button key={delta} type="button" disabled={selected+delta<0 || selected+delta>=daily.length}
              className="ao-focus min-h-11 min-w-11 rounded-xl border px-2 font-semibold text-foreground disabled:opacity-40"
              onClick={()=>setDay(selected+delta)}>{delta===-1?'اليوم السابق':'اليوم التالي'}</button>)}</span>
          </div>
          <DetailTable rows={rows} heading="اليوم" metric={metric} totals={totals}/>
        </div>
      </SectionCard>
      <SectionCard title={labels[metric]+' حسب الشبكة'} description={period+' · '+network} icon={<MapPin/>} tone="emerald" className="xl:col-span-4">
        <div data-dashboard-chart="sites">
          <div className="mb-3 rounded-xl bg-muted/60 p-3">
            <p className="text-xs text-muted-foreground">إجمالي النطاق</p>
            <bdi className="mt-1 block text-xl font-extrabold tabular-nums">{money(totals[metric])}</bdi>
          </div>
          {!ranked.length && <p className="py-4 text-sm text-muted-foreground">لا توجد حركة خلال هذه الفترة.</p>}
          <ol className="max-h-80 space-y-4 overflow-auto py-1">
            {ranked.slice(0, expanded ? undefined : 5).map((row,i)=><li key={row.routerId ?? 'unknown'}>
              <div className="flex items-center gap-2 text-xs">
                <span className="text-muted-foreground">{i+1}</span><bdi className="min-w-0 flex-1 break-words font-medium">{row.label}</bdi>
                <bdi className="shrink-0 font-bold tabular-nums">{money(row[metric])}</bdi>
              </div>
              <div className="mt-2 h-2 rounded-full bg-muted" aria-hidden><div className="h-full rounded-full" style={{width:100*row[metric]/barMax+'%',backgroundColor:color}}/></div>
            </li>)}
          </ol>
          {ranked.length>5 && <button type="button" aria-expanded={expanded} className="ao-focus min-h-11 px-2 text-xs font-semibold text-[#800020] dark:text-rose-200" onClick={()=>setExpanded(!expanded)}>{expanded?'عرض أعلى خمس شبكات':'عرض جميع الشبكات ('+ranked.length+')'}</button>}
          <p className="mt-4 text-xs leading-6 text-muted-foreground">{metric==='collected' ? 'تُنسب الدفعة لشبكة المشترك الحالية.' : 'تُنسب المبيعات للشبكة المسجّلة على الكرت.'}</p>
          <DetailTable rows={ranked} heading="الشبكة" metric={metric} totals={totals}/>
        </div>
      </SectionCard>
    </div>
  </section>;
}
