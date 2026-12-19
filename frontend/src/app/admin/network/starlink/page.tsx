'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { SatelliteDish, RefreshCw, Plus, ExternalLink, Pencil } from 'lucide-react';
import { apiAdmin } from '@/lib/api';
import { useApiQuery, useQueryClient } from '@/lib/api/hooks';
import { useAdminPermissions } from '../../admin-context';

const endpoint = '/api/network/starlink';
type Terminal = { routeConfigured:boolean;identityConfigured:boolean;id:string; name:string; site:string; kitNumber:string|null; endpointKey:string|null; latitude:number|null; longitude:number|null; notes:string|null; updatedAt:string };
type Diagnostics = {id:string;hardwareVersion:string|null;softwareVersion:string|null;disablementCode:string|null;activeAlerts:string[]|null};
type Inventory = {success:boolean;terminals:Terminal[];total:number;page:number;pageSize:number;hasMore:boolean;tools:{grpcurl:boolean;definition:boolean}};
type Action = 'diagnostics'|'reachability';
type Probe = { updatedAt:string;latencyMs?:number|null;success:boolean; state:'unconfigured'|'port-reachable'|'port-unreachable'|'identity-unconfigured'|'identity-mismatch'|'diagnostics-unavailable'|'diagnostics-failed'|'diagnostics-verified'; checkedAt:string; diagnostics?:Diagnostics };
type Draft = { name:string;site:string;kitNumber:string;endpointKey:string;latitude:string;longitude:string;notes:string };
const blank:Draft={name:'',site:'',kitNumber:'',endpointKey:'',latitude:'',longitude:'',notes:''};
const input='w-full rounded-lg border border-border bg-background px-3 py-2 text-sm';
const button='rounded-lg border border-border px-3 py-2 text-sm disabled:opacity-50';
const labels:Record<Probe['state'],string>={unconfigured:'لم يُهيّأ مسار الوصول', 'port-reachable':'منفذ الإدارة قابل للوصول', 'port-unreachable':'تعذر الوصول إلى منفذ الإدارة', 'identity-unconfigured':'لم يضبط معرّف الصحن المتوقع', 'identity-mismatch':'معرّف الصحن لا يطابق الإعداد — لم تُعتمد القراءة', 'diagnostics-unavailable':'أداة التشخيص غير مجهزة على الخادم', 'diagnostics-failed':'تعذرت قراءة تشخيص الصحن', 'diagnostics-verified':'تمت قراءة التشخيص ومطابقة معرّف الصحن'};

const alertLabels:Record<string,string>={dishIsHeating:'تسخين الصحن',dishThermalThrottle:'تقييد بسبب الحرارة',dishThermalShutdown:'إيقاف حراري',powerSupplyThermalThrottle:'ارتفاع حرارة مزود الطاقة',motorsStuck:'تعثر المحركات',mastNotNearVertical:'اتجاه الحامل غير مناسب',slowEthernetSpeeds:'سرعة ارتباط Ethernet منخفضة',softwareInstallPending:'تحديث برمجي ينتظر إعادة التشغيل',movingTooFastForPolicy:'تجاوز سرعة الحركة المسموح بها',obstructed:'عوائق أمام الصحن'};
const restrictions = new Map([
  ['UNKNOWN','حالة القيود غير معروفة'],['OKAY','لا قيود مُبلغ عنها'],
  ['NO_ACTIVE_ACCOUNT','لا يوجد اشتراك نشط'],['TOO_FAR_FROM_SERVICE_ADDRESS','الصحن بعيد عن عنوان الخدمة'],
  ['IN_OCEAN','الخطة لا تسمح بالاستخدام في البحر'],['BLOCKED_COUNTRY','الخدمة محظورة في هذه الدولة'],
  ['DATA_OVERAGE_SANDBOX_POLICY','تقييد بعد تجاوز حصة البيانات'],['CELL_IS_DISABLED','خلية التغطية معطلة'],
  ['ROAM_RESTRICTED','التجوال مقيّد'],['UNKNOWN_LOCATION','تعذّر تحديد الموقع للتحقق من التغطية'],
  ['ACCOUNT_DISABLED','الحساب معطل، راجع الحساب الرسمي'],['UNSUPPORTED_VERSION','برنامج الصحن يحتاج إلى تحديث'],
  ['MOVING_TOO_FAST_FOR_POLICY','تجاوز سرعة الحركة المسموح بها'],
]);
const dateFormat = new Intl.DateTimeFormat('ar-YE-u-nu-latn',{timeZone:'Asia/Aden',dateStyle:'short',timeStyle:'medium'});
function coordinate(value:string) {
  if (!value.trim()) return null;
  const normalized = value.trim().replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-1632))
    .replace(/[۰-۹]/g,c=>String(c.charCodeAt(0)-1776)).replace('٫','.').replace('−','-');
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(normalized)) throw Error('أدخل الإحداثيات بأرقام عشرية.');
  return Number(normalized);
}

export default function StarlinkPage(){
  const canEdit=useAdminPermissions().includes('network.edit');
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
    params:filter,staleTime:15000,queryOptions:{retry:1},
  });
  const valid=data?.success===true&&Array.isArray(data.terminals)&&data.page===filter.page;
  const terminals=valid?data.terminals:[];
  const toolsReady=!!data?.tools?.grpcurl && !!data?.tools?.definition;
  const [version,setVersion]=useState<string>();
  const [draft,setDraft]=useState<Draft>(blank);
  const [editing,setEditing]=useState<string|null>(null);
  const [formOpen,setFormOpen]=useState(false);
  const [busy,setBusy]=useState(false);
  const lock=useRef(false);
  const [message,setMessage]=useState('');
  const [probes,setProbes]=useState<Record<string,Partial<Record<Action,Probe>>>>({});
  const checks = useRef(new Set<string>());
  const [checking,setChecking]=useState<Record<string,Action>>({});
  const [failures,setFailures]=useState<Record<string,string>>({});
  function open(t?:Terminal){
    setMessage('');setEditing(t?.id??null);setVersion(t?.updatedAt);
    setDraft(t?{name:t.name,site:t.site,kitNumber:t.kitNumber??'',endpointKey:t.endpointKey??'',latitude:t.latitude?.toString()??'',longitude:t.longitude?.toString()??'',notes:t.notes??''}:blank);
    setFormOpen(true);
  }
  async function save(e:FormEvent){
    e.preventDefault();
    if(lock.current||!canEdit)return;
    lock.current=true;setBusy(true);setMessage('');
    try{
      const latitude=coordinate(draft.latitude),longitude=coordinate(draft.longitude);
      if ((latitude===null)!==(longitude===null) || (latitude!==null && Math.abs(latitude)>90) ||
          (longitude!==null && Math.abs(longitude)>180)) throw Error('أدخل خطي العرض والطول ضمن النطاق الصحيح أو اتركهما فارغين.');
      const payload={...draft,kitNumber:draft.kitNumber||null,endpointKey:draft.endpointKey||null,notes:draft.notes||null,latitude,longitude};
      const result=await apiAdmin<{success:boolean;terminal:Terminal}>(endpoint,{method:editing?'PUT':'POST',body:JSON.stringify(editing?{id:editing,updatedAt:version,...payload}:payload)});
      if(result?.success!==true||!result.terminal?.id)throw new Error('لم يتم تأكيد الحفظ.');
      setProbes(old=>{const next={...old};delete next[result.terminal.id];return next;});
      setFormOpen(false);setMessage('تم حفظ الجهاز.');
      setFailures(old=>{const next={...old};delete next[result.terminal.id];return next;});
      await cache.invalidateQueries({queryKey:[endpoint]});
    }catch(e){setMessage(e instanceof Error?e.message:'تعذر حفظ الجهاز.');}
    finally{lock.current=false;setBusy(false);}
  }
  async function probe(t:Terminal,action:Action='reachability'){
    const {id,updatedAt}=t;
    if (checks.current.has(id) || lock.current || !canEdit || error) return;
    if (checks.current.size>=4) {setMessage('انتظر اكتمال أحد الفحوص الأربعة الجارية.');return;}
    checks.current.add(id);
    setChecking(old=>({...old,[id]:action}));
    setFailures(old=>({...old,[id]:''}));
    setProbes(old=>({...old,[id]:{...old[id],[action]:undefined}}));
    try {
      const result=await apiAdmin<Probe>(endpoint,{method:'PATCH',body:JSON.stringify({id,action,updatedAt}),cache:'no-store',signal:AbortSignal.timeout(10000)});
      if(result?.success!==true||result.updatedAt!==updatedAt||!Number.isFinite(Date.parse(result.checkedAt))||
         !Object.hasOwn(labels,result.state)||(result.state==='diagnostics-verified'&&!result.diagnostics))
        throw new Error('تعذر تأكيد نتيجة الفحص.');
      setProbes(old=>({...old,[id]:{...old[id],[action]:result}}));
    } catch(e) {
      setFailures(old=>({...old,[id]:e instanceof Error && e.name!=='TimeoutError'?e.message:'تعذّر إكمال الفحص. أعد المحاولة.'}));
    } finally {
      checks.current.delete(id);
      setChecking(old=>{const next={...old};delete next[id];return next;});
    }
  }
  return <main dir="rtl" className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="flex items-center gap-2 text-xl font-bold"><SatelliteDish className="h-6 w-6 text-primary"/>إدارة أجهزة ستارلينك</h1><p className="mt-1 text-sm text-muted-foreground">سجل الأجهزة والمواقع ومسارات الوصول إلى إدارة الصحون.</p></div>
      <div className="flex flex-wrap gap-2"><button className={button} disabled={busy||isFetching} onClick={()=>void refetch()}><RefreshCw className="inline h-4 w-4"/> تحديث السجل</button>{canEdit&&<button className={button+' ao-gradient-primary text-white'} disabled={busy||!!error||!valid} onClick={()=>open()}><Plus className="inline h-4 w-4"/> إضافة جهاز</button>}</div>
    </div>
    <section className="ao-card p-4 space-y-2"><p className="text-sm font-semibold">إدارة Starlink الرسمية</p><div className="flex flex-wrap gap-3 text-sm">
      <a className="underline" href="https://www.starlink.com/account" target="_blank" rel="noopener noreferrer">فتح حساب ستارلينك <ExternalLink className="inline h-4 w-4"/></a>
      <a className="underline" href="https://play.google.com/store/apps/details?id=com.starlink.mobile" target="_blank" rel="noopener noreferrer">تطبيق ستارلينك الرسمي (Android)</a>
    </div><p className="text-xs text-muted-foreground">لا تُحفظ كلمات مرور حساب ستارلينك هنا. فتح جهاز بعينه داخل التطبيق يحتاج دعماً رسمياً وتسجيل دخول منفصلاً.</p></section>
    <section className="ao-card p-4 text-sm text-muted-foreground"><p>يعرض فحص الوصول زمن فتح منفذ الإدارة. تُقرأ التنبيهات بعد مطابقة هوية الصحن. لا تقيس هذه الفحوص سرعة الإنترنت أو فقد الحزم. الموقع المسجل يدوي وليس تتبع GPS حياً.</p>
      {canEdit&&data?.tools&&<div className="mt-3 flex flex-wrap gap-3 text-xs">
        <span>أداة grpcurl {data.tools.grpcurl?'جاهزة':'غير متاحة'}</span>
        <span>تعريف device.proto {data.tools.definition?'متاح':'غير متاح'}</span>
        <span>توقيت القراءات حسب عدن</span>
      </div>}
      {canEdit&&data?.tools&&!toolsReady&&<p className="mt-2">للتشخيص، راجع تثبيت الأداة وملف التعريف وملكيتَهما وصلاحياتهما على الخادم. يبقى فحص المنفذ متاحًا عند ضبط المسار.</p>}</section>
    {message&&<p role="status" className="ao-card p-3 text-sm">{message}</p>}
    {formOpen&&canEdit&&<form onSubmit={save} className="ao-card p-4 space-y-3">
      <h2 className="font-bold">{editing?'تعديل الجهاز':'إضافة جهاز'}</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        {([{key:'name',label:'اسم الجهاز',required:true,max:100},{key:'site',label:'الموقع / الفرع',required:true,max:120},{key:'kitNumber',label:'رقم العتاد KIT (اختياري)',max:100,ltr:true},{key:'endpointKey',label:'مفتاح المسار في إعدادات الخادم',max:60,ltr:true},{key:'latitude',label:'خط العرض (اختياري)',max:30,ltr:true},{key:'longitude',label:'خط الطول (اختياري)',max:30,ltr:true},{key:'notes',label:'ملاحظات',max:1000}] as {key:keyof Draft;label:string;required?:boolean;max:number;ltr?:boolean}[]).map(field=><label key={field.key} className="block text-sm space-y-1"><span>{field.label}</span><input className={input} dir={field.ltr?'ltr':'rtl'} required={field.required} maxLength={field.max} disabled={busy} value={draft[field.key]} onChange={e=>setDraft(old=>({...old,[field.key]:e.target.value}))}/></label>)}
      </div><div className="flex flex-wrap gap-2"><button className={button+' ao-gradient-primary text-white'} disabled={busy} type="submit">حفظ</button><button className={button} disabled={busy} type="button" onClick={()=>setFormOpen(false)}>إلغاء</button></div>
    </form>}
    <div className="flex flex-wrap items-center justify-between gap-3">
      <label className="w-full max-w-lg text-sm"><span className="mb-1 block">البحث في سجل الأجهزة</span>
        <input type="search" value={search} maxLength={100} onChange={e=>setSearch(e.target.value)}
          className={input} placeholder="الاسم أو الموقع أو رقم KIT أو مفتاح المسار"/>
      </label>
      {valid&&<p className="text-sm">{filter.q?'نتائج البحث':'الأجهزة المسجلة'} <strong>{data.total}</strong></p>}
    </div>
    {error&&<div role="alert" className="ao-card p-4">{valid?'تعذّر تحديث السجل. تُعرض آخر قائمة متاحة.':'تعذّر تحميل السجل.'} <button className="underline" disabled={isFetching} onClick={()=>void refetch()}>إعادة المحاولة</button></div>}
    {isLoading?<p role="status">جارٍ التحميل…</p>:valid&&<>
      {!!data.total||filter.page>1?<nav aria-label="صفحات أجهزة ستارلينك" className="flex items-center gap-3 text-sm">
        <button className={button} disabled={filter.page===1} onClick={()=>setFilter(f=>({...f,page:f.page-1}))}>السابق</button>
        <span>الصفحة {filter.page} من {Math.max(1,Math.ceil(data.total/data.pageSize))}</span>
        <button className={button} disabled={!data.hasMore} onClick={()=>setFilter(f=>({...f,page:f.page+1}))}>التالي</button>
      </nav>:null}
      {!terminals.length&&!error&&<p className="ao-card p-6 text-center text-muted-foreground">{filter.q?'لا توجد أجهزة مطابقة.':'لا توجد أجهزة مسجلة في هذه الصفحة.'}</p>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{terminals.map(t=>{
        const readings=probes[t.id];
        const port=readings?.reachability?.updatedAt===t.updatedAt?readings.reachability:undefined;
        const diagnostic=readings?.diagnostics?.updatedAt===t.updatedAt?readings.diagnostics:undefined;
        const blocked=busy||!!error||!!checking[t.id]||(formOpen&&editing===t.id);
        return <article key={t.id} className="ao-card p-4 min-w-0 space-y-2" aria-busy={!!checking[t.id]}>
        <h2 className="font-bold break-words">{t.name}</h2><p className="text-sm break-words">{t.site}</p>
        <p className="text-xs text-muted-foreground">رقم KIT <bdi className="break-all">{t.kitNumber??'—'}</bdi></p>
        <p className="text-xs text-muted-foreground">مفتاح المسار <bdi className="break-all">{t.endpointKey??'—'}</bdi></p>
        <p className="text-xs">الموقع المسجل: <bdi>{t.latitude!==null&&t.longitude!==null?t.latitude+', '+t.longitude:'—'}</bdi></p>
        {t.notes&&<p className="text-sm break-words">{t.notes}</p>}
        <div className="rounded-lg bg-muted/40 p-3 text-xs space-y-1">
          <p>{t.routeConfigured?'مسار الإدارة مهيّأ':'مسار الإدارة غير مهيّأ أو مكرّر'}</p>
          <p>{t.identityConfigured?'معرّف UT مضبوط':'معرّف UT غير مضبوط أو مكرّر'}</p>
        </div>
        {!port&&!diagnostic&&!checking[t.id]&&!failures[t.id]&&<p className="text-sm">لم يُفحص في هذه الجلسة</p>}
        {[port,diagnostic].map((result,index)=>result&&<div key={index} className="text-sm space-y-1">
          <p className="font-semibold">{labels[result.state]}</p>
          {result.state==='port-reachable'&&typeof result.latencyMs==='number'&&<p>زمن فتح المنفذ {result.latencyMs} ملّي ثانية</p>}
          <p className="text-xs text-muted-foreground">آخر فحص يدوي <bdi>{dateFormat.format(new Date(result.checkedAt))}</bdi></p>
        </div>)}
        {failures[t.id]&&<p role="alert" className="text-sm text-destructive">{failures[t.id]}</p>}
        {diagnostic?.state==='diagnostics-verified'&&diagnostic.diagnostics&&(()=>{const d=diagnostic.diagnostics;return <div className="rounded-lg border border-border p-3 space-y-1 text-sm">
          <p>معرّف الصحن المطابق: <bdi className="break-all">{d.id}</bdi></p>
          <p>إصدار العتاد: <bdi>{d.hardwareVersion??'غير متاح'}</bdi></p>
          <p>إصدار البرنامج: <bdi className="break-all">{d.softwareVersion??'غير متاح'}</bdi></p>
          <p>قيود الخدمة <bdi>{d.disablementCode ? restrictions.get(d.disablementCode) ?? 'رمز غير معروف' : 'غير متاح'}</bdi>{d.disablementCode && <small dir="ltr"> ({d.disablementCode})</small>}</p>
          <p>التنبيهات: {d.activeAlerts===null?'غير متاحة':d.activeAlerts.length?d.activeAlerts.map(k=>alertLabels[k]??k).join('، '):'لم تُبلغ الواجهة عن تنبيه معروف'}</p>
        </div>})()}
        {canEdit&&<div className="flex flex-wrap gap-2">
          <button className={button} disabled={blocked} onClick={()=>open(t)}><Pencil className="inline h-4 w-4"/> تعديل</button>
          <button className={button} disabled={blocked||!t.routeConfigured} onClick={()=>void probe(t)}>{checking[t.id]==='reachability'?'جارٍ الفحص…':'فحص الوصول'}</button>
          <button className={button} disabled={blocked||!t.routeConfigured||!t.identityConfigured||!toolsReady} onClick={()=>void probe(t,'diagnostics')}>{checking[t.id]==='diagnostics'?'جارٍ التشخيص…':'قراءة التشخيص'}</button>
        </div>}
      </article>})}</div>
    </>}
  </main>;
}
