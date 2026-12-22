'use client';
import {useRef, useState} from 'react';
import {apiAdmin} from '@/lib/api';
import type {UpdatePanelStatus} from '@/lib/server-update-panel-status';

type Diagnostics = {
  sameOrigin?:boolean; checkedAt:string; supervisor:boolean; publisher:boolean; recovery:boolean;
  nasHelper:boolean; tunnelHelper:boolean; invalidRouters:string[]; invalidCount:number; nasCount:number;
  freeMiB:number|null; backupMiB:number|null;
  categories:{id:string; name:string; state:'ready'|'missing'|'conflict'}[];
};
type Props = {
  status: UpdatePanelStatus|null; locked:boolean; onRefresh:()=>void;
  checks?:Record<string,boolean>; version:string; installed?:string; latest?:string; tagPresent?:boolean|null; signed?:string;
};
const url='/api/admin/system/changelog';
const button='rounded-lg border border-border px-3 py-2 font-semibold disabled:opacity-50';
const size=(n:number|null)=>n===null?'غير متاح':(n/1024).toFixed(1)+' GiB';

export function ServerUpdateTools(props:Props) {
  const [data,setData]=useState<Diagnostics|null>(null);
  const [busy,setBusy]=useState(false);
  const [confirm,setConfirm]=useState(false);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const lock=useRef(false);
  const missing=data?.categories.filter(c=>c.state==='missing')??[];
  const blocked=props.locked||busy;
  const repairBlocked=blocked||data?.sameOrigin===false||props.checks?.sameOrigin===false;
  async function inspect(repair=false) {
    if(lock.current||blocked||(repair&&(!confirm||repairBlocked)))return;
    lock.current=true;
    setBusy(true);setConfirm(false);setError('');setMessage('');setData(null);
    try {
      if(repair){
        await apiAdmin(url,{method:'POST',body:JSON.stringify({action:'repair-voucher-categories',
          ids:missing.map(c=>c.id),confirmed:true})});
        setMessage('تم إنشاء الفئات الناقصة وتسجيل العملية.');
        props.onRefresh();
      }
      const {diagnostics}=await apiAdmin<{diagnostics:Diagnostics}>(url+'?action=diagnostics',
        {cache:'no-store',signal:AbortSignal.timeout(15000)});
      if(!diagnostics?.checkedAt||!Array.isArray(diagnostics.categories)||!Array.isArray(diagnostics.invalidRouters))throw Error();
      setData(diagnostics);
    }catch{
      setError(repair?'أعد الفحص قبل تكرار الإصلاح. تحقق من الحساب والفئات واتصال HTTPS.':'تعذر الفحص المحلي. راجع اتصال الخادم وصلاحيات المدير العام.');
    }finally{setBusy(false);lock.current=false;}
  }
  function download() {
    if(!data)return;
    // Exclude router names, secrets and operator identities from a shareable report.
    const {invalidRouters:_,...checks}=data;
    const prerequisites=Object.fromEntries(['source','build','supervisor','publisher','recovery','request','space','measurement','sameOrigin','accounting']
      .filter(key=>typeof props.checks?.[key]==='boolean').map(key=>[key,props.checks?.[key]]));
    const report={...checks,prerequisites,version:props.version,installed:props.installed,latest:props.latest,
      tagPresent:props.tagPresent,signed:props.signed,phase:props.status?.phase,step:props.status?.step};
    const file=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
    const a=document.createElement('a'); a.href=file;a.download='hadramout-readiness.json';a.click();
    setTimeout(()=>URL.revokeObjectURL(file),30000);
  }
  return <section className="rounded-xl border border-border p-4 space-y-3 text-sm" aria-label="أدوات التحديث">
    <div className="flex flex-wrap gap-3 items-center justify-between">
      <h3 className="font-bold">أدوات التحديث والصيانة</h3>
      <div className="flex gap-2 flex-wrap">
        <button type="button" className={button} disabled={blocked} onClick={()=>inspect()}>{busy?'جارٍ التحقق…':'فحص محلي للخادم'}</button>
        {data&&<button type="button" className={button} onClick={download}>تنزيل تقرير الجاهزية</button>}
      </div>
    </div>
    <p className="text-muted-foreground">يفحص المتطلبات المحلية حتى عند انقطاع GitHub. يُراجع توقيع الترقية أو الاستعادة عند التحقق من التحديثات.</p>
    {data&&<>
      <p>آخر فحص محلي {new Date(data.checkedAt).toLocaleString('ar-YE')}</p>
      <ul className="grid gap-2 sm:grid-cols-2">
        {([['مشرف التحديث',data.supervisor],['مفتاح الناشر',data.publisher],['الاستعادة بعد الإقلاع',data.recovery],
          ['أداة مزامنة الراوترات',data.nasHelper],['أداة النفق الاختيارية',data.tunnelHelper],
          ['عناوين NAS النشطة ('+data.nasCount+')',data.invalidCount===0]] as const).map(([label,ok])=>
          <li key={label} className="flex justify-between gap-2"><span>{label}</span><b>{ok?'سليم':'يحتاج مراجعة'}</b></li>)}
      </ul>
      <p>المتاح للتطبيق <bdi>{size(data.freeMiB)}</bdi> · للنسخ <bdi>{size(data.backupMiB)}</bdi></p>
      {data.invalidCount>0&&<p role="alert">راجع مصدر الحزم في {data.invalidCount} من الراوترات. {data.invalidRouters.join('، ')}. تتجاهل المزامنة عناوين الاسترجاع المحلية المحجوزة.</p>}
      <div className="border-t border-border pt-2 space-y-2">
        <strong>محاسبة الكروت</strong>
        {data.sameOrigin===false&&<p>افتح اللوحة من عنوان HTTPS موثوق لتأكيد الإصلاح.</p>}
        {data.categories.map(c=><div key={c.id}>{c.name} · {c.state==='ready'?'سليمة':c.state==='missing'?'ناقصة':'تعارض يتطلب مراجعة محاسبية'}</div>)}
        {!!missing.length&&!data.categories.some(c=>c.state==='conflict')&&
          (confirm?<div className="space-y-2"><p>سيُنشئ الخادم {missing.map(c=>c.name).join('، ')} دون تعديل القيود أو الأرصدة. هل تؤكد الإنشاء؟</p>
            <button type="button" className={button} disabled={repairBlocked} onClick={()=>inspect(true)}>تأكيد إنشاء الفئات</button>
            <button type="button" className={button} onClick={()=>setConfirm(false)}>إلغاء</button></div>:
            <button type="button" disabled={repairBlocked} className={button} onClick={()=>setConfirm(true)}>إصلاح الفئات الناقصة</button>)}
      </div>
    </>}
    {message&&<p role="status">{message}</p>}{error&&<p role="alert">{error}</p>}
    <div className="flex flex-wrap gap-4 underline"><a href="/admin/network/routers">مراجعة الراوترات</a>
      <a href="/admin/freeradius/backup">نسخ إعدادات FreeRADIUS</a>
      <a href="https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/main/docs/FIRST-PANEL-UPDATE-AR.md" target="_blank" rel="noopener noreferrer">تجهيز أول تحديث</a></div>
  </section>;
}
