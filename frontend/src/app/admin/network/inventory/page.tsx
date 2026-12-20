'use client';

import { Suspense, useEffect, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import { Antenna, Cable, Monitor, Plus, RefreshCw, Wifi, X } from 'lucide-react';
import { apiAdmin } from '@/lib/api';

const endpoint = '/api/network/inventory';
const kinds = { ANTENNA: 'هوائي سلبي', AP: 'نقطة وصول', CLIENT: 'جهاز طرفي' };
const icons = { ANTENNA: Antenna, AP: Wifi, CLIENT: Monitor };
const statuses = { ONLINE: 'متصل', OFFLINE: 'مفصول', UNKNOWN: 'غير محدّد' };
type Kind = keyof typeof kinds;
type Status = keyof typeof statuses;
type Locator = { id: string; name: string };
type Device = Locator & {
  assetTag: string; kind: Kind; version: number;
  areaId: string; areaName: string; routerId: string; routerName: string;
  port: string; linkType: string; capacityMbps: number | null;
  apTag: string | null; customerUsername: string | null; lastSeenAt: string | null;
  reading: null | { observedAt: string; status: Status; source: 'MANUAL';
    frequencyMHz: number | null; signalDbm: number | null; connectedClients: number | null };
};
type Inventory = {
  success: boolean; page: number; totalPages: number; total: number; linkedAccounts: number | null;
  devices: Device[]; routers: Locator[]; areas: Locator[]; canManage: boolean; canLink: boolean;
};
type Action = { method: 'POST' } | { method: 'PUT' | 'PATCH'; device: Device };
const input = 'mt-1 block min-w-0 w-full rounded-lg border border-border px-3 py-2 bg-background text-sm disabled:opacity-70';
const button = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-border px-3 py-2 text-sm font-semibold disabled:opacity-50';
const primary = button + ' bg-primary text-primary-foreground';
const muted = 'text-sm text-muted-foreground';
const clock = new Intl.DateTimeFormat('ar-YE-u-nu-latn', { timeZone: 'Asia/Aden', dateStyle: 'short', timeStyle: 'medium' });
const when = (value: string | null) => value ? clock.format(new Date(value)) : 'غير متاح';
const measure = (value: number | null, unit = '') => value == null ? 'غير متاح' : <bdi dir="ltr">{value} {unit}</bdi>;
function integer(value: string) {
  if (!value) return null;
  const normalized = value.replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 1632))
    .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 1776)).replace('−', '-');
  if (!/^-?\d+$/.test(normalized)) throw new Error('أدخل رقمًا صحيحًا أو اترك القياس فارغًا.');
  return Number(normalized);
}

function SelectOptions({ values }: { values: Locator[] }) {
  return values.map(v => <option key={v.id} value={v.id}>{v.name} · {v.id}</option>);
}

function Editor({ action, list, routerId, areaId, onClose, onSaved }: {
  action: Action; list: Inventory; routerId: string; areaId: string; onClose: () => void; onSaved: (tag: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const lock = useRef(false);
  const d = action.method !== 'POST' ? action.device : null;
  const [kind, setKind] = useState<Kind>(d?.kind ?? 'AP');
  const [status, setStatus] = useState<Status | ''>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current || !list.canManage) return;
    const form = new FormData(event.currentTarget);
    const get = (key: string) => String(form.get(key) ?? '').trim();
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const identity = d ? { id: d.id, version: d.version } : {};
      const body = action.method === 'PATCH' ? {
        ...identity, observedAt: new Date(get('time') + '+03:00').toISOString(), status,
        signalDbm: integer(get('signalDbm')), frequencyMHz: integer(get('frequencyMHz')),
        connectedClients: integer(get('connectedClients')),
      } : {
        ...identity, kind, assetTag: d?.assetTag ?? get('assetTag'), name: get('name'),
        routerId: get('routerId'), areaId: get('areaId'), port: get('port'),
        linkType: get('linkType'), capacityMbps: integer(get('capacityMbps')),
        apTag: get('apTag') || null,
        ...(list.canLink && kind === 'CLIENT' ? { customerUsername: get('customerUsername') || null } : {}),
      };
      const res = await apiAdmin<{ success: boolean; device: Pick<Device, 'id' | 'version' | 'assetTag'> }>(
        endpoint, { method: action.method, body: JSON.stringify(body) },
      );
      if (res?.success !== true || !res.device?.id || res.device.version !== (d?.version ?? 0) + 1 ||
          res.device.assetTag !== (d?.assetTag ?? get('assetTag').toUpperCase()) || (d && res.device.id !== d.id)) {
        throw new Error('تعذّر تأكيد الحفظ. حدّث الجرد قبل إعادة المحاولة.');
      }
      onSaved(res.device.assetTag);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'تعذّر تأكيد الحفظ.');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return <dialog ref={dialog} aria-labelledby="inventory-title"
    onCancel={e => { e.preventDefault(); if (!busy) onClose(); }}
    className="m-auto max-h-[90dvh] w-[94vw] max-w-xl rounded-2xl border border-border bg-card p-5 text-foreground shadow-xl backdrop:bg-black/50">
    <form onSubmit={save}>
      <header className="mb-4 flex items-center justify-between gap-3">
        <h2 id="inventory-title" className="text-lg font-bold">
          {action.method === 'PATCH' ? 'تسجيل قراءة يدوية' : d ? 'تعديل الجهاز أو نقله' : 'تسجيل جهاز'} {d && <bdi>{d.assetTag}</bdi>}
        </h2>
        <button type="button" className={button} disabled={busy} onClick={onClose} aria-label="إغلاق"><X size={16}/></button>
      </header>
      <fieldset disabled={busy} className="grid min-w-0 gap-4 text-sm sm:grid-cols-2 [&>label]:min-w-0">
        {action.method === 'PATCH' ? <>
          <p className={'sm:col-span-2 ' + muted}>أدخل ما تحقّقت منه فقط. تحل هذه القراءة محل السابقة. لا تُجرى اتصالات بالأجهزة.</p>
          <label>وقت القراءة بتوقيت عدن<input className={input} type="datetime-local" name="time" step="1" required dir="ltr"
            defaultValue={new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 19)}/></label>
          <label>الحالة<select className={input} required value={status} onChange={e => setStatus(e.target.value as Status)}>
            <option value="">اختر الحالة</option>
            {Object.entries(statuses).map(([v, label]) => <option value={v} key={v}>{label}</option>)}
          </select></label>
          {status !== 'OFFLINE' && <>
            <label>التردد (MHz)<input className={input} inputMode="numeric" name="frequencyMHz" dir="ltr"/></label>
            <label>الإشارة (dBm)<input className={input} name="signalDbm" dir="ltr" placeholder="-65"/></label>
            {kind === 'AP' && <label>عدد المتصلين<input className={input} inputMode="numeric" name="connectedClients" dir="ltr"/></label>}
          </>}
        </> : <>
          <label>معرّف العهدة الثابت<input className={input} name="assetTag" maxLength={64} dir="ltr" required
            pattern={String.raw`[a-zA-Z0-9][a-zA-Z0-9._:\-]{0,63}`} placeholder="AP-001" disabled={!!d} defaultValue={d?.assetTag}/></label>
          <label>نوع الجهاز<select className={input} disabled={!!d} value={kind} onChange={e => setKind(e.target.value as Kind)}>
            {Object.entries(kinds).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
          </select></label>
          <label className="sm:col-span-2">اسم الجهاز<input className={input} name="name" maxLength={120} required defaultValue={d?.name}/></label>
          <label>الراوتر<select className={input} name="routerId" required defaultValue={d?.routerId ?? routerId}>
            <option value="">اختر الراوتر</option><SelectOptions values={list.routers}/>
          </select></label>
          <label>منطقة الموقع<select className={input} name="areaId" required defaultValue={d?.areaId ?? areaId}>
            <option value="">اختر المنطقة</option><SelectOptions values={list.areas}/>
          </select></label>
          <label>منفذ الراوتر<input className={input} name="port" maxLength={80} required dir="ltr" defaultValue={d?.port} placeholder="ether1"/></label>
          <label>نوع الوصلة<input className={input} name="linkType" maxLength={48} required defaultValue={d?.linkType} list="links"/>
            <datalist id="links">{['إيثرنت', 'ألياف', 'لاسلكي'].map(t => <option key={t}>{t}</option>)}</datalist>
          </label>
          <label>السعة (Mbps) · اختياري<input className={input} inputMode="numeric" name="capacityMbps" dir="ltr" defaultValue={d?.capacityMbps ?? ''}/></label>
          {kind === 'CLIENT' && <>
            <label>معرّف نقطة الوصول<input className={input} name="apTag" dir="ltr" defaultValue={d?.apTag ?? ''} placeholder="اتصال مباشر عند تركه فارغًا"/></label>
            {list.canLink && <label>اسم مستخدم المشترك · اختياري<input className={input} autoComplete="off" name="customerUsername" dir="ltr" defaultValue={d?.customerUsername ?? ''}/></label>}
            <p className={'sm:col-span-2 ' + muted}>طابق الراوتر والمنطقة لحساب المشترك، والمنفذ أيضًا لنقطة الوصول. اترك الحقول الاختيارية فارغة لفصل الارتباط.</p>
          </>}
          {d && <p className={'sm:col-span-2 ' + muted}>عند تغيير مسار الاتصال تُمسح قراءة الموقع السابق ويبقى المعرّف ثابتًا.</p>}
        </>}
      </fieldset>
      {error && <p role="alert" className="mt-4 text-sm text-destructive">{error}</p>}
      <div className="mt-5 flex gap-3">
        <button className={primary} type="submit" disabled={busy}>{busy ? 'جارٍ الحفظ…' : 'حفظ'}</button>
        <button className={button} type="button" disabled={busy} onClick={onClose}>إلغاء</button>
      </div>
    </form>
  </dialog>;
}

function DeviceCard({ d, list, edit }: { d: Device; list: Inventory; edit: (a: Action) => void }) {
  const Icon = icons[d.kind];
  const r = d.reading;
  return <article className="min-w-0 rounded-xl border border-border bg-card p-4 [overflow-wrap:anywhere]">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        <Icon size={22} className="shrink-0 text-primary"/>
        <div><h2 className="font-semibold">{d.name}</h2><p className={muted}>{kinds[d.kind]} · <bdi>{d.assetTag}</bdi></p></div>
      </div>
      {r && <span className={'rounded-lg px-3 py-1 text-sm ' + (r.status === 'OFFLINE' ? 'bg-destructive/10 text-destructive' : 'bg-muted')}>
        آخر قراءة · {statuses[r.status]}
      </span>}
    </header>
    <div className="mt-4 grid gap-4 border-t border-border pt-4 text-sm sm:grid-cols-2">
      <section className="min-w-0 space-y-1.5">
        <p className="font-semibold">{d.areaName} · {d.routerName}</p>
        <p className={muted}>معرّف الراوتر <bdi>{d.routerId}</bdi></p>
        <p>المنفذ <bdi>{d.port}</bdi> · {d.linkType}</p>
        <p>السعة {measure(d.capacityMbps, 'Mbps')}</p>
        {d.kind === 'CLIENT' && <>
          <p>نقطة الوصول <bdi>{d.apTag ?? 'ربط مباشر بالمنفذ'}</bdi></p>
          {list.canLink && <p>الحساب <bdi>{d.customerUsername ?? 'لا يوجد ربط مطابق'}</bdi></p>}
        </>}
      </section>
      <section className="min-w-0 space-y-1.5">
        {d.kind === 'ANTENNA' ? <p className={muted}>هوائي سلبي مسجّل يدويًا، لا يوفّر قياسات اتصال.</p> : <>
          <p className="font-semibold">{r ? 'قراءة يدوية · ' + when(r.observedAt) : 'لا توجد قراءة مسجّلة'}</p>
          <p>آخر ظهور موثّق · {when(d.lastSeenAt)}</p>
          <p>التردد {measure(r?.frequencyMHz ?? null, 'MHz')}</p>
          <p>الإشارة {measure(r?.signalDbm ?? null, 'dBm')}</p>
          {d.kind === 'AP' && <p>عدد المتصلين {measure(r?.connectedClients ?? null)}</p>}
        </>}
      </section>
    </div>
    {list.canManage && <footer className="mt-4 flex flex-wrap gap-2">
      <button className={button} onClick={() => edit({ method: 'PUT', device: d })}>تعديل أو نقل</button>
      {d.kind !== 'ANTENNA' && <button className={button} onClick={() => edit({ method: 'PATCH', device: d })}>تسجيل قراءة</button>}
    </footer>}
  </article>;
}

function InventoryList({ initialRouter }: { initialRouter: string }) {
  const [filters, setFilters] = useState({ areaId: '', routerId: initialRouter, kind: '', q: '' });
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [tick, setTick] = useState(0);
  const [data, setData] = useState<Inventory | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [action, setAction] = useState<Action | null>(null);
  const reload = () => { setError(''); setData(null); setTick(t => t + 1); };
  const filter = (next: Partial<typeof filters>) => {
    setPage(1); setFilters(v => ({ ...v, ...next })); setNotice(''); setError(''); setData(null);
  };

  useEffect(() => {
    const abort = new AbortController();
    const params = new URLSearchParams({ ...filters, page: String(page), limit: '20' });
    apiAdmin<Inventory>(endpoint + '?' + params, { signal: abort.signal, cache: 'no-store' }).then(res => {
      if (abort.signal.aborted) return;
      if (res?.success !== true || res.page !== page || !Array.isArray(res.devices) ||
          !Array.isArray(res.areas) || !Array.isArray(res.routers) || !Number.isInteger(res.total) ||
          !Number.isInteger(res.totalPages) || res.devices.some(d => !Object.hasOwn(kinds, d.kind))) {
        throw Error('لم يؤكّد الخادم بيانات الجرد.');
      }
      if (page > 1 && page > res.totalPages) { setPage(Math.max(1, res.totalPages)); return; }
      setData(res);
    }).catch(e => {
      if (!abort.signal.aborted) setError(e instanceof Error ? e.message : 'تعذّر تحميل الجرد.');
    });
    return () => abort.abort();
  }, [filters, page, tick]);

  return <main dir="rtl" className="min-w-0 space-y-5 text-foreground">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="flex items-center gap-2 text-xl font-bold"><Cable size={24}/>جرد أجهزة الشبكة</h1>
        <p className={muted}>سجلات يدوية وفق صلاحياتك. الأوقات بتوقيت عدن.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button className={button} onClick={reload}><RefreshCw size={16}/>تحديث</button>
        {data?.canManage && <button className={primary} onClick={() => setAction({ method: 'POST' })}><Plus size={16}/>تسجيل جهاز</button>}
      </div>
    </header>
    <form className="grid min-w-0 gap-3 rounded-xl border border-border bg-card p-4 text-sm sm:grid-cols-2 xl:grid-cols-4 [&>label]:min-w-0"
      onSubmit={e => { e.preventDefault(); filter({ q: query.trim() }); }}>
      <label>بحث بالاسم أو المعرّف أو المنفذ<span className="flex gap-1">
        <input className={input} maxLength={100} type="search" value={query} onChange={e => setQuery(e.target.value)}/>
        <button type="submit" className={button + ' mt-1 shrink-0'}>بحث</button>
      </span></label>
      <label>الراوتر<select className={input} value={filters.routerId} onChange={e => filter({ routerId: e.target.value })}>
        <option value="">كل الراوترات</option><SelectOptions values={data?.routers ?? []}/>
      </select></label>
      <label>منطقة الموقع<select className={input} value={filters.areaId} onChange={e => filter({ areaId: e.target.value })}>
        <option value="">كل المناطق</option><SelectOptions values={data?.areas ?? []}/>
      </select></label>
      <label>نوع الجهاز<select className={input} value={filters.kind} onChange={e => filter({ kind: e.target.value })}>
        <option value="">كل الأجهزة</option>
        {Object.entries(kinds).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
      </select></label>
    </form>
    {notice && <p role="status">{notice}</p>}
    {error ? <section className="space-y-3">
      <p role="alert" className="text-destructive">{error}</p>
      <div className="flex flex-wrap gap-2">
        <button className={button} onClick={reload}>إعادة المحاولة</button>
        <button className={button} onClick={() => { setQuery(''); filter({ q: '', areaId: '', routerId: '', kind: '' }); }}>إزالة المرشحات</button>
      </div>
    </section> : !data ? <p role="status">جارٍ تحميل الجرد…</p> : <>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <strong>أجهزة مسجّلة {data.total}</strong>
        {data.canLink && data.linkedAccounts != null && <strong>حسابات مرتبطة دون تكرار {data.linkedAccounts}</strong>}
        <span className={muted}>الجلسات المتزامنة تُعرض في سجل الجلسات.</span>
      </div>
      {data.devices.length === 0 ? <p>لا توجد أجهزة مطابقة.</p> :
        <section className="grid gap-4 xl:grid-cols-2">
          {data.devices.map(d => <DeviceCard key={d.id} d={d} list={data} edit={setAction}/>)}
        </section>}
      {data.totalPages > 1 && <nav aria-label="صفحات الجرد" className="flex items-center justify-center gap-3">
        <button className={button} disabled={page <= 1} onClick={() => { setPage(page - 1); setData(null); }}>السابق</button>
        <span>{page} من {data.totalPages}</span>
        <button className={button} disabled={page >= data.totalPages} onClick={() => { setPage(page + 1); setData(null); }}>التالي</button>
      </nav>}
      {action && data.canManage && <Editor action={action} list={data} areaId={filters.areaId} routerId={filters.routerId}
        onClose={() => setAction(null)} onSaved={tag => { setAction(null); setNotice('تم حفظ الجهاز ' + tag); reload(); }}/>}
    </>}
  </main>;
}

function InventoryRoute() {
  const routerId = useSearchParams().get('routerId') ?? '';
  return <InventoryList key={routerId} initialRouter={routerId}/>;
}

export default function InventoryPage() {
  return <Suspense fallback={<p>جارٍ تحميل الجرد…</p>}><InventoryRoute/></Suspense>;
}
