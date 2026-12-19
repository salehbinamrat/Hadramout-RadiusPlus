'use client';

import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { apiAdmin } from '@/lib/api';
import { formatWIB } from '@/lib/timezone';

type Kind = 'pppoe' | 'hotspot';
type Source = {
  routerId: string;
  name: string;
  type: Kind;
  status: 'ready' | 'failed' | 'pending';
  lastReadAt: string | null;
};
export type Freshness = {
  expected: number;
  oldestSampleAt: string | null;
  ready: number;
  pending: number;
  failed: number;
  stale: number;
  observations: Source[];
};
type Report = {
  state: 'complete' | 'partial' | 'failed' | 'empty';
  ready: number;
  total: number;
  failed: number;
  warning: boolean;
  areaLimited: boolean;
  historyUnavailable: boolean;
  closed: number;
  observations: (Source & { active: number | null; needsReview: boolean })[];
};
type Reply = { summary?: Report; error?: string };
type LiveProps = { freshness?: Freshness; error: boolean; onRefresh: () => void };

export function sessionMissing(freshness?: Freshness) {
  return !!freshness && (freshness.ready < freshness.expected || freshness.stale > 0);
}

export function activeCount(value: number | undefined, incomplete: boolean) {
  if (value == null || (!value && incomplete)) return '—';
  return incomplete ? value + ' (جزئي)' : value;
}

function LastRead({ value }: { value: string | null }) {
  return <span className="text-muted-foreground">آخر قراءة موثوقة {value ?
    <time dateTime={value} dir="ltr">{formatWIB(value, 'dd/MM/yyyy HH:mm:ss')}</time> : 'غير متوفرة'}</span>;
}

export function SessionCoverage({ freshness, error, onRefresh }: LiveProps) {
  // Wait for background probes which outlive the initial display budget.
  const pending = !!freshness?.pending && !error;
  useEffect(() => {
    if (!pending) return;
    let retries = 0;
    const timer = window.setInterval(() => {
      if (++retries >= 3) clearInterval(timer);
      if (!document.hidden) onRefresh();
    }, 1500);
    return () => clearInterval(timer);
  }, [pending, onRefresh]);
  if (error) return <p role="alert" className="text-destructive text-sm">تعذّر تحميل الجلسات. أعد المحاولة.</p>;
  if (!freshness?.expected) return null;
  const partial = sessionMissing(freshness);
  const oldest = freshness.oldestSampleAt;
  return (
    <details key={String(partial)} open={partial} dir="rtl" className={partial
      ? 'rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm'
      : 'text-xs text-muted-foreground'} data-testid="session-coverage">
      <summary className="cursor-pointer font-medium">
        {partial && 'بيانات غير مكتملة · '}مصادر محلية جاهزة {freshness.ready} من {freshness.expected}
        {partial && <> · بانتظار القراءة {freshness.pending} · تعذّر {freshness.failed}</>}
        {oldest && <> · أقدم قراءة معروضة <time dateTime={oldest} dir="ltr">{formatWIB(oldest, 'dd/MM/yyyy HH:mm:ss')}</time></>}
      </summary>
      <ul className="mt-2 max-h-48 overflow-auto divide-y divide-border text-xs">
        {freshness.observations.map(r =>
          <li key={r.type + r.routerId} className="flex flex-wrap gap-2 py-2">
            <bdi className="break-all">{r.name}</bdi><bdi>{r.type}</bdi>
            <span>{r.status === 'pending' ? 'قيد القراءة' : r.status === 'ready' ? 'تمت القراءة' : 'تعذّرت القراءة'}</span>
            <LastRead value={r.lastReadAt} />
          </li>)}
      </ul>
    </details>
  );
}

const labels = {
  complete: 'اكتملت المزامنة',
  partial: 'مزامنة جزئية',
  failed: 'تعذّرت جميع القراءات. عدد الجلسات غير معلوم',
  empty: 'لا يوجد راوتر نشط في هذا النطاق',
};

export function SessionSyncPanel({ type, routerId, routers, onRouterChange, ...live }: LiveProps & {
  type: Kind; routerId: string; routers: { id: string; name: string }[]; onRouterChange: (id: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<Report>();
  const [failure, setFailure] = useState('');
  const [target, setTarget] = useState('');
  async function sync(id: string, name: string) {
    if (busy) return;
    setBusy(true);
    setTarget(name);
    setFailure('');
    setReport(undefined);
    const params = new URLSearchParams({ type });
    if (id) params.set('routerId', id);
    let reply: Reply | undefined;
    try {
      reply = await apiAdmin<Reply>('/api/sessions/sync?' + params, { method: 'POST' });
    } catch (error) {
      // 503 and 404 still carry a report and per-device retry targets.
      reply = (error as { body?: Reply } | null)?.body;
    } finally {
      setBusy(false);
    }
    if (reply?.summary && Array.isArray(reply.summary.observations)) setReport(reply.summary);
    else setFailure(reply?.error || 'لم تصل نتيجة موثوقة للمزامنة. تحقّق من الاتصال وأعد المحاولة.');
    live.onRefresh();
  }
  return (
    <>
      <section dir="rtl" className="ao-card space-y-3 p-3 sm:p-4 text-sm" aria-label="مزامنة الجلسات">
        <div className="flex flex-wrap gap-2 items-center">
          <label className="min-w-0 flex-1 flex flex-wrap gap-2 items-center font-medium">
            نطاق العرض والمزامنة
            <select aria-label="نطاق العرض والمزامنة" value={routerId} disabled={busy}
              onChange={e => onRouterChange(e.target.value)}
              className="max-w-full rounded-lg border border-border bg-card p-2 text-xs">
              <option value="">جميع الراوترات النشطة المتاحة</option>
              {routers.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </label>
          <button type="button" disabled={busy} onClick={() => sync(routerId, routers.find(r => r.id === routerId)?.name || 'النطاق المتاح')}
            className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-primary-foreground disabled:opacity-60">
            <RefreshCw size={15} className={busy ? 'animate-spin' : ''} />{busy ? 'جارٍ التحقق' : 'مزامنة الآن'}
          </button>
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {type === 'pppoe' ? 'قراءة مباشرة ومطابقة سجلات RADIUS المؤهلة للإغلاق.' : 'قراءة مباشرة لجلسات هوتسبوت دون تغيير صلاحية البطاقات.'}
          {' '}البحث والتحديد يخصّان القائمة فقط.
        </p>
        {failure && <p role="alert" className="text-destructive">{failure}</p>}
        {report && <div data-testid="sync-report" role="status" className="space-y-2 border-t border-border pt-3">
          <p className="break-words"><strong className={report.state === 'complete' ? 'text-foreground' : 'text-amber-800 dark:text-amber-300'}>{labels[report.state]}</strong> · <bdi>{target}</bdi></p>
          {report.total > 0 && <p>نجحت {report.ready} من {report.total} · تعذّرت {report.failed}
            {type === 'pppoe' && !report.areaLimited && report.ready > 0 && ' · سجلات أُغلقت ' + report.closed}</p>}
          {report.warning && <p>تحتاج مطابقة سجلات المحاسبة إلى مراجعة.</p>}
          {report.areaLimited && <p>قراءة فقط وفق نطاق المنطقة. أعداد الراوتر الكلية محجوبة.</p>}
          {report.historyUnavailable && <p>تعذّر تحديث سجل القراءات أو استرجاعه.</p>}
          <ul className="max-h-64 overflow-auto divide-y divide-border text-xs">
            {report.observations.map(r => <li key={r.routerId} className="flex flex-wrap items-center gap-2 py-2">
              <strong className="break-all"><bdi>{r.name}</bdi></strong>
              {r.status === 'ready' ? <span>{r.active === null ? 'تمت القراءة' : 'جلسات نشطة ' + r.active}{r.needsReview ? ' · راجع المطابقة' : ''}</span> : <span>تعذّرت القراءة</span>}
              <LastRead value={r.lastReadAt} />
              {r.status === 'failed' && <button type="button" disabled={busy} onClick={() => sync(r.routerId, r.name)}
                className="ms-auto rounded-lg border border-border px-3 py-2 font-medium hover:bg-muted">إعادة محاولة لهذا الراوتر</button>}
            </li>)}
          </ul>
        </div>}
      </section>
      <SessionCoverage {...live} />
    </>
  );
}
