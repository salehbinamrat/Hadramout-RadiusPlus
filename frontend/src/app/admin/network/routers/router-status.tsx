import { useEffect, useState } from 'react';
import { apiAdmin } from '@/lib/api';

type Device = { id: string; type: string; isActive: boolean };
type Status = {
  source: 'RouterOS';
  state: 'ready' | 'partial' | 'failed' | 'unreachable' | 'disabled' | 'unsupported';
  checkedAt: string;
  reachable: boolean | null;
  identity: string | null;
  uptime: string | null;
  latencyMs: number | null;
  lastSuccessfulAt: string | null;
  ageMs: number | null;
  ttlMs: number;
  health: { severity: string; reasons: string[] };
};
type Results = Record<string, Status>;
const clock = new Intl.DateTimeFormat('ar-YE-u-nu-latn', {
  dateStyle: 'short', timeStyle: 'medium', timeZone: 'Asia/Aden',
});
const supported = (router: Device) => router.isActive && router.type === 'mikrotik';

export function useRouterStatus(routers?: Device[]) {
  const [revision, setRevision] = useState(0);
  const [response, setResponse] = useState<{ devices: Device[]; revision: number; receivedAt: number; results: Results }>();
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!routers) return;
    const routerIds = routers.filter(supported).map(r => r.id);
    if (!routerIds.length) return;
    const controller = new AbortController();
    const accept = (results: Results) => {
      if (controller.signal.aborted) return;
      const receivedAt = Date.now();
      setNow(receivedAt);
      setResponse({ devices: routers, revision, receivedAt, results });
    };
    apiAdmin<{ statusMap: Results }>('/api/network/routers/status', {
      method: 'POST', signal: controller.signal, body: JSON.stringify({ routerIds }),
    }).then(data => accept(data.statusMap ?? {}), () => accept({}));
    const timer = setInterval(() => setNow(Date.now()), 15000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [routers, revision]);

  const active = response && response.devices === routers && response.revision === revision ? response : null;
  const eligible = routers?.filter(supported) ?? [];
  const pending = eligible.length > 0 && !active;
  const elapsed = active ? Math.max(0, now - active.receivedAt) : 0;
  const view = (router: Device) => {
    const reading = active?.results[router.id];
    const age = reading?.ageMs == null ? null : reading.ageMs + elapsed;
    const stale = !!reading && age != null && age > reading.ttlMs;
    const expired = !!reading && elapsed > reading.ttlMs;
    const state = !router.isActive ? 'disabled' : !supported(router) ? 'unsupported'
      : pending ? 'pending' : !reading?.state ? 'missing' : expired || (stale && reading.state === 'ready')
      ? 'stale' : reading.state;
    return { state, age, stale, reading, expired } as const;
  };
  const confirmed = eligible.filter(r => view(r).state === 'ready').length;
  const total = pending ? 'جارٍ الفحص' : !eligible.length ? '—'
    : eligible.every(r => view(r).state === 'missing') ? 'غير متاح' : `${confirmed} / ${eligible.length}`;
  return { view, total, pending, available: !!eligible.length, refresh: () => setRevision(n => n + 1) };
}

type View = ReturnType<ReturnType<typeof useRouterStatus>['view']>;
const labels = {
  ready: 'قراءة مكتملة', partial: 'قراءة جزئية', failed: 'تعذّرت القراءة', unreachable: 'تعذّر الوصول',
  unsupported: 'الفحص غير مدعوم', disabled: 'معطّل', pending: 'جارٍ الفحص', missing: 'لا تتوفر قراءة', stale: 'قراءة قديمة',
};

export function ProbeBadge({ state, reading }: View) {
  const tone = state === 'ready' && reading?.health?.severity === 'healthy'
    ? 'bg-green-500/15 text-green-700 dark:text-green-300'
    : state === 'unreachable' || state === 'failed' ? 'bg-red-500/15 text-red-700 dark:text-red-300'
    : ['disabled', 'pending', 'unsupported'].includes(state) ? 'bg-muted text-muted-foreground'
    : 'bg-amber-500/15 text-amber-800 dark:text-amber-200';
  return <span className={`rounded-lg px-3 py-1 text-xs font-bold ${tone}`}>{labels[state]}</span>;
}

export function ProbeDetails({ state, reading, stale, age, expired }: View) {
  if (state === 'missing') return <p role="status" className="mt-3 text-muted-foreground">تعذّر تحميل حالة RouterOS. أعد الفحص.</p>;
  if (!reading?.state) return null;
  const { lastSuccessfulAt, reachable, latencyMs, health } = reading;
  return <div className="mt-4 border-t border-border pt-3 text-sm">
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
      <span>{reading.source} · {expired ? 'آخر فحص' : reachable === true ? 'تم الاتصال' :
        reachable === false ? 'تعذر الاتصال' : 'الاتصال غير مؤكّد'}</span>
      {latencyMs != null && <span>زمن الاتصال {latencyMs} ملّي ثانية</span>}
      {reading.identity && <span>الهوية <bdi>{reading.identity}</bdi></span>}
      {reading.uptime && <span>مدة التشغيل <bdi>{reading.uptime}</bdi></span>}
    </div>
    <p className="mt-1">{lastSuccessfulAt && age != null
      ? <>آخر قراءة مكتملة <time dateTime={lastSuccessfulAt}>{clock.format(new Date(lastSuccessfulAt))}</time> بتوقيت عدن
        {' · '}{age < 60000 ? 'قبل أقل من دقيقة' : `منذ ${Math.floor(age / 60000)} دقيقة`}{stale && ' · قديمة'}</>
      : 'لا توجد قراءة مكتملة متاحة.'}</p>
    {health?.reasons.map(reason => <p key={reason} className="mt-1 text-amber-800 dark:text-amber-200">{reason}</p>)}
    {state === 'stale' && <p>حدّث الفحص للتأكد من حالة الاتصال الحالية.</p>}
  </div>;
}
