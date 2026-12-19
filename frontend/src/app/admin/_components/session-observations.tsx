'use client';

import { useState } from 'react';
import { Activity } from 'lucide-react';
import { SectionCard } from '@/components/ao';
import { addReading, sessionSegments, type SessionPoint } from '@/lib/dashboard-measures';

const time = new Intl.DateTimeFormat('ar-YE-u-nu-latn', {
  timeZone: 'Asia/Aden', hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit',
});
const fmt = new Intl.NumberFormat('en-US');
const display = (n: number | null) => n == null ? 'غير متاح' : fmt.format(n);
const services = [
  { id: 'pppoe', label: 'PPPoE', key: 'pppoeAccounts', color: 'var(--line-pppoe)' },
  { id: 'hotspot', label: 'هوتسبوت', key: 'hotspotAccounts', color: 'var(--line-hotspot)' },
] as const;

export function SessionObservations({ reading, network }: { reading: SessionPoint | null; network: string }) {
  // Each server reading has its own timestamp. Newer data replaces a partial
  // response for the same instant. Scope changes remount the chart.
  const [points, setPoints] = useState<SessionPoint[]>([]);
  const last = points.at(-1);
  if (reading && Number.isFinite(reading.at) && (!last || reading.at > last.at ||
      (reading.at === last.at && services.some(s => last[s.id] !== reading[s.id] || last[s.key] !== reading[s.key])))) {
    setPoints(addReading(points, reading));
  }
  const first = points[0];
  const max = Math.max(1, ...points.flatMap(p => [p.pppoe ?? 0, p.hotspot ?? 0]));
  const x = (index: number) => last && last.at !== first.at ? 100 * (points[index].at - first.at)/(last.at - first.at) : 50;
  const y = (v: number) => 100 - 100 * v/max;
  return <SectionCard title="رصد الجلسات" icon={<Activity/>} tone="emerald" className="xl:col-span-5"
    description={network + ' · آخر 15 دقيقة منذ فتح اللوحة · توقيت عدن'}>
    <div className="[--line-pppoe:#941538] [--line-hotspot:#08766D] dark:[--line-pppoe:#fda4af] dark:[--line-hotspot:#5eead4]" data-dashboard-chart="sessions">
      <div className="grid grid-cols-2 gap-2">
        {services.map(s => <div key={s.id} className="rounded-xl bg-muted/60 p-3 text-xs" data-service={s.id}>
          <div className="flex items-center gap-1.5 font-bold" style={{color:s.color}}>
            <span aria-hidden className="w-5 border-t-[3px]" style={{borderColor:s.color,borderStyle:s.id==='hotspot'?'dashed':'solid'}}/>{s.label}
          </div>
          <div className="mt-2 flex flex-wrap gap-3">
            {(['حسابات','جلسات'] as const).map((name,i)=><div key={name}>
              <p className="text-muted-foreground">{name}</p>
              <bdi className="text-lg font-bold tabular-nums">{last ? display(last[i===0 ? s.key : s.id]) : '—'}</bdi>
            </div>)}
          </div>
        </div>)}
      </div>
      {first && last && <div className="relative mb-9 mt-6 me-2 ms-12 h-32" dir="ltr">
        {[0, max].map(value=><div key={value} className="absolute w-full border-t border-dashed border-border" style={{top:y(value)+'%'}}>
          <span className="absolute right-full me-2 -translate-y-1/2 text-[11px] text-muted-foreground">{fmt.format(value)}</span>
        </div>)}
        <svg className="absolute inset-0 overflow-visible" width="100%" height="100%" aria-hidden>
          {services.map(s => <g key={s.id} stroke={s.color} fill={s.color} data-line={s.id}>
            {sessionSegments(points,s.id).map(segment=><g key={segment[0]} data-segment={segment.length}>
              {segment.slice(1).map((i,j)=><line key={i} x1={x(segment[j])+'%'} y1={y(points[segment[j]][s.id]!)+'%'}
                x2={x(i)+'%'} y2={y(points[i][s.id]!)+'%'} strokeWidth={2.5} strokeDasharray={s.id==='hotspot'?'6 3':undefined}/>)}
              {segment.map(i=><circle key={i} cx={x(i)+'%'} cy={y(points[i][s.id]!)+'%'} r={s.id==='hotspot'?2.5:4}>
                <title>{s.label+' · '+time.format(points[i].at)+' · '+display(points[i][s.id])}</title>
              </circle>)}
            </g>)}
          </g>)}
        </svg>
        <div className="absolute top-full mt-2 flex w-full justify-between text-[11px] tabular-nums text-muted-foreground">
          <span>{time.format(first.at)}</span>{points.length>1 && <span>{time.format(last.at)}</span>}
        </div>
      </div>}
      <p className="mt-2 text-xs leading-5 text-muted-foreground" role="status">
        {!last ? 'بانتظار أول قراءة.' : (last.pppoe===null || last.hotspot===null) ? 'القراءة غير مكتملة. ينقطع الخط عند غياب الرصد.' :
          'الخطوط للجلسات. قد يفتح الحساب أكثر من جلسة.'}
      </p>
      <details className="mt-2 border-t border-border text-xs">
        <summary className="ao-focus min-h-11 cursor-pointer rounded-md py-3 font-semibold text-[#800020] dark:text-rose-200">جدول الرصد · {points.length}</summary>
        <div className="max-h-56 overflow-auto">
          <table className="w-full tabular-nums">
            <caption className="sr-only">عدد الحسابات والجلسات في كل قراءة</caption>
            <thead><tr className="bg-muted [&>*]:p-1.5"><th>الوقت</th><th>الخدمة</th><th>حسابات</th><th>جلسات</th></tr></thead>
            <tbody>{points.slice().reverse().map(p=>services.map(s=><tr key={p.at+s.id} className="border-b border-border text-center [&>*]:p-1.5">
              <th scope="row"><bdi>{time.format(p.at)}</bdi></th><td>{s.label}</td><td>{display(p[s.key])}</td><td>{display(p[s.id])}</td>
            </tr>))}</tbody>
          </table>
        </div>
      </details>
    </div>
  </SectionCard>;
}
