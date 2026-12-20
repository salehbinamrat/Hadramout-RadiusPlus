'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { SatelliteDish, RefreshCw, Plus, ExternalLink, Pencil } from 'lucide-react';
import { ApiError, apiAdmin } from '@/lib/api';
import { useApiQuery, useQueryClient } from '@/lib/api/hooks';
import { useAdminPermissions } from '../../admin-context';

import { labels, Reading, AlertHistory, type Action, type Probe, type HistoricalReading } from './readings';

const endpoint = '/api/network/starlink';
type DirectoryItem = { id: string; name: string };
type Configuration = {
  source: 'legacy' | 'inventory';
  state: 'ok' | 'partial' | 'missing' | 'invalid' | 'too-large' | 'conflict';
  messageAr: string | null;
};
type Terminal = {
  id: string; name: string; site: string; kitNumber: string | null; endpointKey: string | null;
  latitude: number | null; longitude: number | null; notes: string | null; updatedAt: string;
  routerId: string | null; areaId: string | null; wanPort: string | null; linked: boolean;
  routerName: string | null; areaName: string | null; history: HistoricalReading[];
  routeConfigured: boolean; identityConfigured: boolean;
};
type Inventory = {
  success: boolean; terminals: Terminal[]; total: number; page: number; pageSize: number; hasMore: boolean;
  tools: { grpcurl: boolean; definition: boolean }; routers: DirectoryItem[]; areas: DirectoryItem[];
  canEdit: boolean; configuration: Configuration;
};
type Draft = {
  name: string; site: string; kitNumber: string; endpointKey: string; latitude: string; longitude: string;
  notes: string; routerId: string; areaId: string; wanPort: string;
};
const blank: Draft = {
  name: '', site: '', kitNumber: '', endpointKey: '', latitude: '', longitude: '', notes: '',
  routerId: '', areaId: '', wanPort: '',
};
const linked = (t: Terminal) => !!(t.linked && t.routerId && t.areaId && t.wanPort?.trim());
const binding = (t: Terminal) => JSON.stringify([t.id, t.updatedAt, t.areaId, t.routerId, t.wanPort,
  t.endpointKey, t.kitNumber, t.linked, t.routeConfigured, t.identityConfigured]);
const input='w-full rounded-lg border border-border bg-background px-3 py-2 text-sm';
const button='rounded-lg border border-border px-3 py-2 text-sm disabled:opacity-50';
function coordinate(value:string) {
  if (!value.trim()) return null;
  const normalized = value.trim().replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-1632))
    .replace(/[۰-۹]/g,c=>String(c.charCodeAt(0)-1776)).replace('٫','.').replace('−','-');
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(normalized)) throw Error('أدخل الإحداثيات بأرقام عشرية.');
  return Number(normalized);
}

export default function StarlinkPage(){
  const editor = useAdminPermissions().includes('network.edit');
  const cache=useQueryClient();
  const [search,setSearch]=useState('');
  const [filter,setFilter]=useState({page:1,q:''});
  useEffect(()=>{
    const q=search.trim();
    if (q===filter.q) return;
    const timer=setTimeout(()=>setFilter({page:1,q}),300);
    return ()=>clearTimeout(timer);
  },[search,filter.q]);
  const {data,isLoading,error,refetch,isFetching}=useApiQuery<Inventory>(endpoint,{
    params:filter,staleTime:0,queryOptions:{retry:1},
  });
  const valid = !error && data?.success === true && Array.isArray(data.terminals) && data.page === filter.page;
  const canEdit = editor && valid && data.canEdit === true;
  const configuration = valid ? data.configuration : undefined;
  const configured = configuration?.state === 'ok' || configuration?.state === 'partial';
  const routers = valid ? data.routers ?? [] : [];
  const areas = valid ? data.areas ?? [] : [];
  const terminals=valid?data.terminals:[];
  const toolsReady=!!data?.tools?.grpcurl && !!data?.tools?.definition;
  const [version,setVersion]=useState<string>();
  const [draft,setDraft]=useState<Draft>(blank);
  const [editing,setEditing]=useState<string|null>(null);
  const [formOpen,setFormOpen]=useState(false);
  const [confirmation, setConfirmation] = useState('');
  const current = terminals.find(t => t.id === editing);
  const changedLink = current && linked(current) && (['areaId', 'routerId', 'wanPort', 'kitNumber', 'endpointKey'] as const)
    .some(field => draft[field].trim() !== (current[field] ?? ''));
  const linkKey = JSON.stringify([editing, version, draft.areaId, draft.routerId, draft.wanPort, draft.kitNumber, draft.endpointKey]);
  const confirmed = confirmation === linkKey;
  const [busy,setBusy]=useState(false);
  const lock=useRef(false);
  const [message,setMessage]=useState('');
  const [probes,setProbes]=useState<Record<string,Partial<Record<Action,Probe>>>>({});
  const checks = useRef(new Set<string>());
  const [checking,setChecking]=useState<Record<string,Action>>({});
  const [failures,setFailures]=useState<Record<string,string>>({});
  function open(t?:Terminal){
    setConfirmation('');
    setMessage('');setEditing(t?.id??null);setVersion(t?.updatedAt);
    setDraft(t?{routerId:t.routerId??'',areaId:t.areaId??'',wanPort:t.wanPort??'',name:t.name,site:t.site,kitNumber:t.kitNumber??'',endpointKey:t.endpointKey??'',latitude:t.latitude?.toString()??'',longitude:t.longitude?.toString()??'',notes:t.notes??''}:blank);
    setFormOpen(true);
  }
  async function save(e:FormEvent){
    e.preventDefault();
    if (lock.current || !canEdit || isFetching || (changedLink && !confirmed)) return;
    if (!areas.some(a => a.id === draft.areaId) || !routers.some(r => r.id === draft.routerId) || !draft.wanPort.trim()) {
      setMessage('اختر موقعًا وراوترًا متاحين وأدخل اسم واجهة WAN.');
      return;
    }
    if (editing && (!version || !terminals.some(t => t.id === editing && t.updatedAt === version))) {
      setMessage('تغيّر السجل. أعد فتح الجهاز للتحقق من الربط.');
      return;
    }
    lock.current=true;setBusy(true);setMessage('');
    try{
      const latitude=coordinate(draft.latitude),longitude=coordinate(draft.longitude);
      if ((latitude===null)!==(longitude===null) || (latitude!==null && Math.abs(latitude)>90) ||
          (longitude!==null && Math.abs(longitude)>180)) throw Error('أدخل خطي العرض والطول ضمن النطاق الصحيح أو اتركهما فارغين.');
      const payload={...draft,wanPort:draft.wanPort.trim(),kitNumber:draft.kitNumber||null,endpointKey:draft.endpointKey||null,notes:draft.notes||null,latitude,longitude};
      const result=await apiAdmin<{success:boolean;terminal:Terminal}>(endpoint,{method:editing?'PUT':'POST',body:JSON.stringify(editing?{id:editing,updatedAt:version,...payload,...(changedLink && {confirmRelink:true})}:payload)});
      if(result?.success!==true||!result.terminal?.id)throw new Error('لم يتم تأكيد الحفظ.');
      // A new version never inherits an old port reading or diagnostic.
      if (current) {
        const oldKey = binding(current);
        setProbes(previous => { const next = { ...previous }; delete next[oldKey]; return next; });
        setFailures(previous => { const next = { ...previous }; delete next[oldKey]; return next; });
      }
      setFormOpen(false);setMessage('تم حفظ الجهاز.');
      await cache.invalidateQueries({queryKey:[endpoint]});
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        setProbes({});
        setFormOpen(false);
        setMessage('تعارض في الربط أو تغيّر السجل. راجع بيانات الجهاز بعد التحديث.');
        await cache.invalidateQueries({ queryKey: [endpoint] });
      } else setMessage(e instanceof Error ? e.message : 'تعذر حفظ الجهاز.');
    }
    finally{lock.current=false;setBusy(false);}
  }
  async function probe(t: Terminal, action: Action = 'reachability') {
    const { id, updatedAt } = t;
    const key = binding(t);
    if (checks.current.has(id) || lock.current || !canEdit || !updatedAt || !linked(t) ||
        !configured || !t.routeConfigured || isFetching ||
        (action === 'diagnostics' && (!toolsReady || !t.identityConfigured))) return;
    if (checks.current.size >= 4) { setMessage('انتظر اكتمال أحد الفحوص الأربعة الجارية.'); return; }
    checks.current.add(id);
    setChecking(old => ({ ...old, [id]: action }));
    setFailures(old => ({ ...old, [key]: '' }));
    setProbes(old => ({ ...old, [key]: { ...old[key], [action]: undefined } }));
    try {
      const result = await apiAdmin<Probe>(endpoint, {
        method: 'PATCH', body: JSON.stringify({ id, action, updatedAt }),
        cache: 'no-store', signal: AbortSignal.timeout(10000),
      });
      const verified = result?.state==='diagnostics-verified';
      const portResult = result?.state === 'port-reachable' || result?.state === 'port-unreachable';
      if (result?.success !== true || result.id !== id || !Object.hasOwn(labels, result.state) ||
          !Number.isFinite(Date.parse(result.checkedAt)) || (verified && !result.diagnostics) ||
          (result.state !== 'unconfigured' && (action === 'reachability') !== portResult)) {
        throw Error('invalid reading');
      }
      if (result.updatedAt !== updatedAt || verified) {
        // The server keeps verified readings only for the active binding.
        // A changed host or expected identity can leave the public key and
        // terminal version unchanged, so also match the authoritative sample.
        let refreshed = await refetch({ cancelRefetch: false });
        let current = refreshed.data?.terminals?.find(row => row.id === id);
        if (verified && !refreshed.isError && current && binding(current) === key &&
            current.history?.[0]?.checkedAt !== result.checkedAt) {
          // Another simultaneous dish check may have started the first GET.
          refreshed = await refetch({ cancelRefetch: false });
          current = refreshed.data?.terminals?.find(row => row.id === id);
        }
        if (result.updatedAt !== updatedAt || refreshed.isError || !current || binding(current) !== key ||
            (verified && current.history?.[0]?.checkedAt !== result.checkedAt)) {
          setMessage('تغيّر ربط الصحن أو تعذّر تأكيده. لم تُعرض القراءة السابقة.');
          setProbes(old => ({ ...old, [key]: {} }));
          return;
        }
      }
      setProbes(old => ({
        ...old, [key]: {
          ...(result.state === 'unconfigured' || result.state === 'port-unreachable' ? {} : old[key]),
          [action]: result,
        },
      }));
    } catch (e) {
      if (e instanceof ApiError && [401, 403, 422].includes(e.status)) {
        setProbes({});
        setMessage(e.status === 422 ? 'راجع إعدادات الهوية قبل إعادة الفحص.' : 'لم تعد صلاحية الفحص متاحة.');
        await cache.invalidateQueries({ queryKey: [endpoint] });
      } else if (e instanceof ApiError && e.status === 409) {
        setProbes(old => ({ ...old, [key]: {} }));
        setMessage('تغيّر مسار الجهاز أو هويته أثناء الفحص. راجع الربط وأعد الفحص.');
        await cache.invalidateQueries({ queryKey: [endpoint] });
      } else {
        setFailures(old => ({ ...old, [key]: 'تعذّر إكمال الفحص. أعد المحاولة.' }));
      }
    } finally {
      checks.current.delete(id);
      setChecking(old => { const next = { ...old }; delete next[id]; return next; });
    }
  }
  return <main dir="rtl" className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="flex items-center gap-2 text-xl font-bold"><SatelliteDish className="h-6 w-6 text-primary"/>إدارة أجهزة ستارلينك</h1><p className="mt-1 text-sm text-muted-foreground">سجل الأجهزة والمواقع ومسارات الوصول إلى إدارة الصحون.</p></div>
      <div className="flex flex-wrap gap-2"><button className={button} disabled={busy||isFetching} onClick={() => { setProbes({}); setFailures({}); setMessage(''); void refetch(); }}><RefreshCw className="inline h-4 w-4"/> تحديث السجل</button>{canEdit&&<button className={button+' ao-gradient-primary text-white'} disabled={busy||!!error||!valid} onClick={()=>open()}><Plus className="inline h-4 w-4"/> إضافة جهاز</button>}</div>
    </div>
    <section className="ao-card p-4 space-y-2"><p className="text-sm font-semibold">إدارة Starlink الرسمية</p><div className="flex flex-wrap gap-3 text-sm">
      <a className="underline" href="https://www.starlink.com/account" target="_blank" rel="noopener noreferrer">فتح حساب ستارلينك <ExternalLink className="inline h-4 w-4"/></a>
      <a className="underline" href="https://play.google.com/store/apps/details?id=com.starlink.mobile" target="_blank" rel="noopener noreferrer">تطبيق ستارلينك الرسمي (Android)</a>
    </div><p className="text-xs text-muted-foreground">لا تُحفظ كلمات مرور حساب ستارلينك هنا. فتح جهاز بعينه داخل التطبيق يحتاج دعماً رسمياً وتسجيل دخول منفصلاً.</p></section>
    <section className="ao-card p-4 text-sm text-muted-foreground">
      <p>يقيس فحص الوصول زمن فتح منفذ الإدارة فقط. لا تقيس هذه الفحوص جودة الإنترنت أو سرعته أو فقد الحزم. الموقع المسجل يدوي وليس تتبع GPS حياً.</p>
      <p className="mt-2">مصدر إعداد الهوية · {configuration?.source === 'inventory'
        ? 'جرد موحّد' : configuration?.source === 'legacy' ? 'إعدادات سابقة' : 'غير متاح'}</p>
      {configuration?.messageAr && <p role="alert" className="mt-2 break-words text-amber-800 dark:text-amber-200">
        {configuration.messageAr}
      </p>}
      {configuration?.state === 'too-large' && <p className="mt-1">
        {configuration.source === 'legacy' ? 'انتقل إلى الجرد الموحّد للأعداد الكبيرة.' : 'راجع حجم الجرد على الخادم قبل إعادة الفحص.'}
      </p>}
      {canEdit&&data?.tools&&<div className="mt-3 flex flex-wrap gap-3 text-xs">
        <span>أداة grpcurl {data.tools.grpcurl?'جاهزة':'غير متاحة'}</span>
        <span>تعريف device.proto {data.tools.definition?'متاح':'غير متاح'}</span>
        <span>توقيت القراءات حسب عدن</span>
      </div>}
      {canEdit&&data?.tools&&!toolsReady&&<p className="mt-2">للتشخيص، راجع تثبيت الأداة وملف التعريف وملكيتَهما وصلاحياتهما على الخادم. يبقى فحص المنفذ متاحًا عند ضبط المسار.</p>}</section>
    {message&&<p role="status" className="ao-card p-3 text-sm">{message}</p>}
    {formOpen&&canEdit&&<form onSubmit={save} className="ao-card p-4 space-y-3">
      <h2 className="font-bold">{editing?'تعديل الجهاز':'إضافة جهاز'}</h2>
      <fieldset className="grid gap-3 sm:grid-cols-3" disabled={busy}>
        <legend className="mb-2 font-medium">ربط الصحن بالشبكة</legend>
        {(['areaId','routerId'] as const).map(field => {
          const choices = field === 'areaId' ? areas : routers;
          return <label key={field} className="block min-w-0 space-y-1 text-sm">
            <span>{field === 'areaId' ? 'الموقع المسجّل' : 'الراوتر'}</span>
            <select required className={input} value={draft[field]} onChange={e => {
              const value = e.currentTarget.value;
              setDraft(old => ({ ...old, [field]: value, ...(field === 'routerId' && { wanPort: '' }) }));
            }}>
              <option value="">{choices.length ? 'اختر من القائمة' : 'لا تتوفر خيارات ضمن النطاق'}</option>
              {choices.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>;
        })}
        <label className="block min-w-0 space-y-1 text-sm">
          <span>واجهة WAN</span>
          <input required maxLength={80} autoComplete="off" dir="ltr" placeholder="ether1" className={input}
            value={draft.wanPort} onChange={e => setDraft(old => ({ ...old, wanPort: e.target.value }))}/>
        </label>
      </fieldset>
      <p className="text-xs text-muted-foreground">أدخل اسم الواجهة كما يظهر على الراوتر، ومفتاح المسار المنطقي فقط دون عنوان أو كلمة مرور.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {([{key:'name',label:'اسم الجهاز',required:true,max:100},{key:'site',label:'وصف الموقع',required:true,max:120},{key:'kitNumber',label:'رقم العتاد KIT (اختياري)',max:100,ltr:true},{key:'endpointKey',label:'مفتاح المسار في إعدادات الخادم',max:60,ltr:true},{key:'latitude',label:'خط العرض (اختياري)',max:30,ltr:true},{key:'longitude',label:'خط الطول (اختياري)',max:30,ltr:true},{key:'notes',label:'ملاحظات',max:1000}] as {key:keyof Draft;label:string;required?:boolean;max:number;ltr?:boolean}[]).map(field=><label key={field.key} className="block text-sm space-y-1"><span>{field.label}</span><input className={input} dir={field.ltr?'ltr':'rtl'} required={field.required} maxLength={field.max} disabled={busy} value={draft[field.key]} onChange={e=>setDraft(old=>({...old,[field.key]:e.target.value}))}/></label>)}
      </div>
      {changedLink && <label className="flex items-start gap-2 rounded-lg border border-amber-600/40 p-3 text-sm">
        <input type="checkbox" required checked={confirmed} disabled={busy}
          onChange={e => setConfirmation(e.currentTarget.checked ? linkKey : '')}/>
        أؤكد تغيير الربط. لن تظهر قراءات المسار السابق ضمن سجل الربط الجديد.
      </label>}
      <div className="flex flex-wrap gap-2"><button className={button+' ao-gradient-primary text-white'}
        disabled={busy || isFetching || !!(changedLink && !confirmed) || !areas.length || !routers.length} type="submit">حفظ</button><button className={button} disabled={busy} type="button" onClick={()=>setFormOpen(false)}>إلغاء</button></div>
    </form>}
    <div className="flex flex-wrap items-center justify-between gap-3">
      <label className="w-full max-w-lg text-sm"><span className="mb-1 block">البحث في سجل الأجهزة</span>
        <input type="search" value={search} maxLength={100} onChange={e=>setSearch(e.target.value)}
          className={input} placeholder="الاسم أو الموقع أو رقم KIT أو مفتاح المسار"/>
      </label>
      {valid&&<p className="text-sm">{filter.q?'نتائج البحث':'الأجهزة المسجلة'} <strong>{data.total}</strong></p>}
    </div>
    {error&&<div role="alert" className="ao-card p-4">تعذّر تحميل السجل. <button className="underline" disabled={isFetching} onClick={()=>void refetch()}>إعادة المحاولة</button></div>}
    {isLoading?<p role="status">جارٍ التحميل…</p>:valid&&<>
      {!!data.total||filter.page>1?<nav aria-label="صفحات أجهزة ستارلينك" className="flex items-center gap-3 text-sm">
        <button className={button} disabled={filter.page===1} onClick={()=>setFilter(f=>({...f,page:f.page-1}))}>السابق</button>
        <span>الصفحة {filter.page} من {Math.max(1,Math.ceil(data.total/data.pageSize))}</span>
        <button className={button} disabled={!data.hasMore} onClick={()=>setFilter(f=>({...f,page:f.page+1}))}>التالي</button>
      </nav>:null}
      {!terminals.length&&!error&&<p className="ao-card p-6 text-center text-muted-foreground">{filter.q?'لا توجد أجهزة مطابقة.':'لا توجد أجهزة مسجلة في هذه الصفحة.'}</p>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{terminals.map(t=>{
        const key = binding(t);
        const enabled = linked(t) && configured && t.routeConfigured;
        const readings = enabled && !isFetching ? probes[key] : undefined;
        const port=readings?.reachability?.updatedAt===t.updatedAt?readings.reachability:undefined;
        const candidate = readings?.diagnostics;
        const diagnostic = candidate?.updatedAt === t.updatedAt && t.identityConfigured &&
          (candidate.state !== 'diagnostics-verified' || candidate.checkedAt === t.history?.[0]?.checkedAt)
          ? candidate : undefined;
        const blocked=busy||isFetching||!!error||!!checking[t.id]||(formOpen&&editing===t.id);
        return <article key={t.id} className="ao-card p-4 min-w-0 space-y-2" aria-busy={!!checking[t.id]}>
        <h2 className="font-bold break-words">{t.name}</h2><p className="text-sm break-words">{t.site}</p>
        <p className="text-xs text-muted-foreground">رقم KIT <bdi className="break-all">{t.kitNumber??'—'}</bdi></p>
        {linked(t) ? <dl className="grid grid-cols-2 gap-2 rounded-lg border border-border p-3 text-sm">
          <div><dt className="text-xs text-muted-foreground">الموقع</dt><dd className="break-words">{t.areaName || 'غير متاح'}</dd></div>
          <div><dt className="text-xs text-muted-foreground">الراوتر</dt><dd className="break-words">{t.routerName || 'غير متاح'}</dd></div>
          <div className="col-span-2"><dt className="text-xs text-muted-foreground">واجهة WAN</dt>
            <dd className="font-mono break-all"><bdi>{t.wanPort}</bdi></dd></div>
        </dl> : <p className="rounded-lg bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-200">
          الربط غير مكتمل. حدّد الموقع والراوتر وواجهة WAN قبل الفحص.
        </p>}
        <p className="text-xs">الموقع المسجل: <bdi>{t.latitude!==null&&t.longitude!==null?t.latitude+', '+t.longitude:'—'}</bdi></p>
        {t.notes&&<p className="text-sm break-words">{t.notes}</p>}
        <div className="rounded-lg bg-muted/40 p-3 text-xs space-y-1">
          <p>{t.routeConfigured?'مسار الإدارة مهيّأ':'مسار الإدارة غير مهيّأ أو مكرّر'}</p>
          <p>{t.identityConfigured?'معرّف UT مضبوط':'معرّف UT غير مضبوط أو مكرّر'}</p>
        </div>
        {enabled && !port && !diagnostic && !checking[t.id] && !failures[key] && !isFetching &&
          <p className="text-sm">لم يُفحص في هذه الجلسة</p>}
        {port && <Reading result={port}/>}
        {diagnostic && <Reading result={diagnostic}/>}
        {failures[key] && <p role="alert" className="text-sm text-destructive">{failures[key]}</p>}
        {enabled && t.identityConfigured && diagnostic?.state !== 'identity-mismatch' && !isFetching &&
          <AlertHistory rows={t.history}/>}
        {canEdit&&<div className="flex flex-wrap gap-2">
          <button className={button} disabled={blocked} onClick={()=>open(t)}><Pencil className="inline h-4 w-4"/> تعديل</button>
          <button className={button} disabled={blocked||!enabled} onClick={()=>void probe(t)}>{checking[t.id]==='reachability'?'جارٍ الفحص…':'فحص الوصول'}</button>
          <button className={button} disabled={blocked||!enabled||!t.identityConfigured||!toolsReady} onClick={()=>void probe(t,'diagnostics')}>{checking[t.id]==='diagnostics'?'جارٍ التشخيص…':'قراءة التشخيص'}</button>
        </div>}
      </article>})}</div>
    </>}
  </main>;
}
