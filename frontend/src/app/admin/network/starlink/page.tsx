'use client';

import { useRef, useState, type FormEvent } from 'react';
import { SatelliteDish, RefreshCw, Plus, ExternalLink, Pencil } from 'lucide-react';
import { apiAdmin } from '@/lib/api';
import { useApiQuery } from '@/lib/api/hooks';
import { useAdminPermissions } from '../../admin-context';

const endpoint = '/api/network/starlink';
type Terminal = { id:string; name:string; site:string; kitNumber:string|null; endpointKey:string|null; latitude:number|null; longitude:number|null; notes:string|null; updatedAt:string };
type Diagnostics = {id:string;hardwareVersion:string|null;softwareVersion:string|null;disablementCode:string|null;activeAlerts:string[]|null};
type Probe = { success:boolean; state:'unconfigured'|'port-reachable'|'port-unreachable'|'identity-unconfigured'|'identity-mismatch'|'diagnostics-unavailable'|'diagnostics-failed'|'diagnostics-verified'; checkedAt:string; diagnostics?:Diagnostics };
type Draft = { name:string;site:string;kitNumber:string;endpointKey:string;latitude:string;longitude:string;notes:string };
const blank:Draft={name:'',site:'',kitNumber:'',endpointKey:'',latitude:'',longitude:'',notes:''};
const input='w-full rounded-lg border border-border bg-background px-3 py-2 text-sm';
const button='rounded-lg border border-border px-3 py-2 text-sm disabled:opacity-50';
const labels:Record<Probe['state'],string>={unconfigured:'لم يُهيّأ مسار الوصول', 'port-reachable':'منفذ الإدارة قابل للوصول', 'port-unreachable':'تعذر الوصول إلى منفذ الإدارة', 'identity-unconfigured':'لم يضبط معرّف الصحن المتوقع', 'identity-mismatch':'معرّف الصحن لا يطابق الإعداد — لم تُعتمد القراءة', 'diagnostics-unavailable':'أداة التشخيص غير مجهزة على الخادم', 'diagnostics-failed':'تعذرت قراءة تشخيص الصحن', 'diagnostics-verified':'تمت قراءة التشخيص ومطابقة معرّف الصحن'};

const alertLabels:Record<string,string>={dishIsHeating:'تسخين الصحن',dishThermalThrottle:'تقييد بسبب الحرارة',dishThermalShutdown:'إيقاف حراري',powerSupplyThermalThrottle:'ارتفاع حرارة مزود الطاقة',motorsStuck:'تعثر المحركات',mastNotNearVertical:'اتجاه الحامل غير مناسب',slowEthernetSpeeds:'سرعة ارتباط Ethernet منخفضة',softwareInstallPending:'تحديث برمجي ينتظر إعادة التشغيل',movingTooFastForPolicy:'تجاوز سرعة الحركة المسموح بها',obstructed:'عوائق أمام الصحن'};
export default function StarlinkPage(){
  const canEdit=useAdminPermissions().includes('network.edit');
  const {data,isLoading,error,refetch}=useApiQuery<{success:boolean;terminals:Terminal[]}>(endpoint);
  const valid=data?.success===true&&Array.isArray(data.terminals);
  const terminals=valid&&!error?data!.terminals:[];
  const [draft,setDraft]=useState<Draft>(blank);
  const [editing,setEditing]=useState<string|null>(null);
  const [formOpen,setFormOpen]=useState(false);
  const [busy,setBusy]=useState(false);
  const lock=useRef(false);
  const [message,setMessage]=useState('');
  const [probes,setProbes]=useState<Record<string,Probe>>({});
  function open(t?:Terminal){
    setMessage('');setEditing(t?.id??null);
    setDraft(t?{name:t.name,site:t.site,kitNumber:t.kitNumber??'',endpointKey:t.endpointKey??'',latitude:t.latitude?.toString()??'',longitude:t.longitude?.toString()??'',notes:t.notes??''}:blank);
    setFormOpen(true);
  }
  async function save(e:FormEvent){
    e.preventDefault();
    if(lock.current||!canEdit)return;
    lock.current=true;setBusy(true);setMessage('');
    try{
      const payload={...draft,kitNumber:draft.kitNumber||null,endpointKey:draft.endpointKey||null,notes:draft.notes||null,latitude:draft.latitude.trim()?Number(draft.latitude):null,longitude:draft.longitude.trim()?Number(draft.longitude):null};
      if((draft.latitude.trim()&&!Number.isFinite(payload.latitude))||(draft.longitude.trim()&&!Number.isFinite(payload.longitude)))throw new Error('الإحداثيات غير صالحة.');
      const result=await apiAdmin<{success:boolean;terminal:Terminal}>(endpoint,{method:editing?'PUT':'POST',body:JSON.stringify(editing?{id:editing,...payload}:payload)});
      if(result?.success!==true||!result.terminal?.id)throw new Error('لم يتم تأكيد الحفظ.');
      setProbes(old=>{const next={...old};delete next[result.terminal.id];return next;});
      setFormOpen(false);setMessage('تم حفظ الجهاز.');await refetch();
    }catch(e){setMessage(e instanceof Error?e.message:'تعذر حفظ الجهاز.');}
    finally{lock.current=false;setBusy(false);}
  }
  async function probe(id:string,action:'reachability'|'diagnostics'='reachability'){
    if(lock.current||!canEdit)return;
    lock.current=true;setBusy(true);setMessage('');
    setProbes(old=>{const next={...old};delete next[id];return next;});
    try{
      const result=await apiAdmin<Probe>(endpoint,{method:'PATCH',body:JSON.stringify({id,action})});
      if(result?.success!==true||!Object.hasOwn(labels,result.state)||(result.state==='diagnostics-verified'&&!result.diagnostics))throw new Error('تعذر تأكيد نتيجة الفحص.');
      setProbes(old=>({...old,[id]:result}));
    }catch(e){setMessage(e instanceof Error?e.message:'تعذر الفحص.');}
    finally{lock.current=false;setBusy(false);}
  }
  return <main dir="rtl" className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="flex items-center gap-2 text-xl font-bold"><SatelliteDish className="h-6 w-6 text-primary"/>إدارة أجهزة ستارلينك</h1><p className="mt-1 text-sm text-muted-foreground">سجل الأجهزة والمواقع ومسارات الوصول إلى إدارة الصحون.</p></div>
      <div className="flex flex-wrap gap-2"><button className={button} disabled={busy} onClick={()=>{setProbes({});void refetch()}}><RefreshCw className="inline h-4 w-4"/> تحديث</button>{canEdit&&<button className={button+' ao-gradient-primary text-white'} disabled={busy||!!error||!valid} onClick={()=>open()}><Plus className="inline h-4 w-4"/> إضافة جهاز</button>}</div>
    </div>
    <section className="ao-card p-4 space-y-2"><p className="text-sm font-semibold">إدارة Starlink الرسمية</p><div className="flex flex-wrap gap-3 text-sm">
      <a className="underline" href="https://www.starlink.com/account" target="_blank" rel="noopener noreferrer">فتح حساب ستارلينك <ExternalLink className="inline h-4 w-4"/></a>
      <a className="underline" href="https://play.google.com/store/apps/details?id=com.starlink.mobile" target="_blank" rel="noopener noreferrer">تطبيق ستارلينك الرسمي (Android)</a>
    </div><p className="text-xs text-muted-foreground">لا تُحفظ كلمات مرور حساب ستارلينك هنا. فتح جهاز بعينه داخل التطبيق يحتاج دعماً رسمياً وتسجيل دخول منفصلاً.</p></section>
    <section className="ao-card p-4 text-sm text-muted-foreground">فحص الوصول منفصل عن قراءة التشخيص الرسمي؛ لا يؤكد أي منهما سرعة الإنترنت أو توفر الخدمة. الموقع المسجل يدوي وليس تتبع GPS حياً.</section>
    {message&&<p role="status" className="ao-card p-3 text-sm">{message}</p>}
    {formOpen&&canEdit&&<form onSubmit={save} className="ao-card p-4 space-y-3">
      <h2 className="font-bold">{editing?'تعديل الجهاز':'إضافة جهاز'}</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        {([{key:'name',label:'اسم الجهاز',required:true,max:100},{key:'site',label:'الموقع / الفرع',required:true,max:120},{key:'kitNumber',label:'رقم KIT أو معرف الجهاز',max:100,ltr:true},{key:'endpointKey',label:'معرّف مسار الاتصال (من إعداد الخادم)',max:60,ltr:true},{key:'latitude',label:'خط العرض (اختياري)',max:30,ltr:true},{key:'longitude',label:'خط الطول (اختياري)',max:30,ltr:true},{key:'notes',label:'ملاحظات',max:1000}] as {key:keyof Draft;label:string;required?:boolean;max:number;ltr?:boolean}[]).map(field=><label key={field.key} className="block text-sm space-y-1"><span>{field.label}</span><input className={input} dir={field.ltr?'ltr':'rtl'} required={field.required} maxLength={field.max} disabled={busy} value={draft[field.key]} onChange={e=>setDraft(old=>({...old,[field.key]:e.target.value}))}/></label>)}
      </div><div className="flex flex-wrap gap-2"><button className={button+' ao-gradient-primary text-white'} disabled={busy} type="submit">حفظ</button><button className={button} disabled={busy} type="button" onClick={()=>setFormOpen(false)}>إلغاء</button></div>
    </form>}
    {isLoading?<p role="status">جارٍ التحميل…</p>:error||!valid?<p role="alert" className="ao-card p-4">تعذر تأكيد قائمة الأجهزة. <button className="underline" onClick={()=>void refetch()}>إعادة المحاولة</button></p>:<>
      <p className="text-sm">الأجهزة المسجلة: {terminals.length}</p>
      {!terminals.length&&<p className="ao-card p-6 text-center text-muted-foreground">لا توجد أجهزة مسجلة بعد.</p>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{terminals.map(t=><article key={t.id} className="ao-card p-4 min-w-0 space-y-2">
        <h2 className="font-bold break-words">{t.name}</h2><p className="text-sm break-words">{t.site}</p>
        <p className="text-xs text-muted-foreground">معرّف الجهاز: <bdi>{t.kitNumber??'—'}</bdi></p>
        <p className="text-xs text-muted-foreground">مسار الاتصال: <bdi>{t.endpointKey??'—'}</bdi></p>
        <p className="text-xs">الموقع المسجل: <bdi>{t.latitude!==null&&t.longitude!==null?t.latitude+', '+t.longitude:'—'}</bdi></p>
        {t.notes&&<p className="text-sm break-words">{t.notes}</p>}
        <p className="text-sm font-semibold">{probes[t.id]?labels[probes[t.id].state]:'لم يُفحص في هذه الجلسة'}</p>
        {probes[t.id]&&<p className="text-xs text-muted-foreground">وقت الفحص: <bdi>{new Date(probes[t.id].checkedAt).toLocaleString('ar-YE-u-nu-latn')}</bdi></p>}
        {probes[t.id]?.state==='diagnostics-verified'&&probes[t.id].diagnostics&&(()=>{const d=probes[t.id].diagnostics!;return <div className="rounded-lg border border-border p-3 space-y-1 text-sm">
          <p>معرّف الصحن المطابق: <bdi className="break-all">{d.id}</bdi></p>
          <p>إصدار العتاد: <bdi>{d.hardwareVersion??'غير متاح'}</bdi></p>
          <p>إصدار البرنامج: <bdi className="break-all">{d.softwareVersion??'غير متاح'}</bdi></p>
          <p>رمز قيود الخدمة: <bdi>{d.disablementCode==='OKAY'?'لا قيود مُبلغ عنها':d.disablementCode??'غير متاح'}</bdi></p>
          <p>التنبيهات: {d.activeAlerts===null?'غير متاحة':d.activeAlerts.length?d.activeAlerts.map(k=>alertLabels[k]??k).join('، '):'لم تُبلغ الواجهة عن تنبيه معروف'}</p>
        </div>})()}
        {canEdit&&<div className="flex flex-wrap gap-2"><button className={button} disabled={busy} onClick={()=>open(t)}><Pencil className="inline h-4 w-4"/> تعديل</button><button className={button} disabled={busy} onClick={()=>void probe(t.id)}>فحص الوصول</button><button className={button} disabled={busy} onClick={()=>void probe(t.id,'diagnostics')}>قراءة التشخيص</button></div>}
      </article>)}</div>
    </>}
  </main>;
}
