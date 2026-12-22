'use client';
import { ServerUpdateSetup } from './ServerUpdateSetup';
import { ServerUpdateTools } from './ServerUpdateTools';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiAdmin } from '@/lib/api';
import { attemptStatus, readUpdateAttempt, rememberUpdateAttempt, forgetUpdateAttempt, type UpdateAttempt } from '@/lib/server-update-panel-status';
import { validUpdatePanelStatus, canConfirmUpdate, validUpdateOffer, installedUpdateCommit, type UpdatePanelStatus as Status } from '@/lib/server-update-panel-status';

type Approval = { schemaPolicy?:'unchanged'|'airmax-24-to-25'; version?:string; expiresAt?:string; fromVersion?:string; notes?:string; platform?:string; archiveSize?:number; commit:string; archiveSha256:string };
const checkLabels = {
  source: 'مصدر Git المعتمد',
  build: 'تطابق بناء الخادم مع الإيداع المثبّت',
  supervisor: 'ملفات مشرف التحديث والاستعادة',
  publisher: 'مفتاح التحقق العام للناشر',
  recovery: 'فحص الاستعادة بعد الإقلاع',
  request: 'صلاحية حساب الخدمة لطلب التحديث',
  measurement: 'قياس حجم التطبيق والملفات وقاعدة البيانات',
  space: 'مساحة التحديث والنسخ الاحتياطي',
  accounting: 'جاهزية فئات محاسبة الكروت',
  sameOrigin: 'إمكانية التأكيد من متصفح الإدارة',
};
type Changelog = { storage?:{appMiB:number;backupMiB:number;retained:number;requiredMiB?:number|null;enough:boolean}|null; restored?:string|null; tagPresent?:boolean|null; checks?:Record<keyof typeof checkLabels,boolean>; installedVersion?:string; hasUpdate:boolean; ready:boolean; reason?:string; localCommit:string; remoteCommit:string; mainCommit:string; approval:Approval|null; commits:{hash:string;date:string;author:string;subject:string}[] };
const short=(value?:string)=>value&&value!=='unknown'?value.slice(0,7):'—';
export function ServerUpdatePanel() {
  const [offer,setOffer]=useState<Changelog|null>(null);
  const [status,setStatus]=useState<Status|null>(null);
  const [history,setHistory]=useState<Status[]|null>([]);
  const [version,setVersion]=useState('');
  const [error,setError]=useState('');
  const [statusError,setStatusError]=useState('');
  const [fresh,setFresh]=useState(false);
  const submitted=useRef<UpdateAttempt|null>(null);
  const [unmatched,setUnmatched]=useState<UpdateAttempt|null>(null);
  const [previousResult,setPreviousResult]=useState<Status|null>(null);
  const generation=useRef(0);
  const lastVerifiedAt=useRef(0);
  const [checking,setChecking]=useState(false);
  const [pending,setPending]=useState(false);
  const [confirmed,setConfirmed]=useState<Approval|null>(null);
  const pollLock=useRef(false),actionLock=useRef(false),checkLock=useRef(false);
  const poll=useCallback(async()=>{
    if(pollLock.current||actionLock.current||document.hidden)return;
    pollLock.current=true;
    const request=generation.current;
    try {
      const res=await apiAdmin<{status:Status;history?:Status[]|null;installedVersion?:string}>('/api/admin/system/changelog?action=status',{cache:'no-store',signal:AbortSignal.timeout(8000)});
      if(request!==generation.current)return;
      if(!validUpdatePanelStatus(res.status))throw new Error('Invalid update status');
      if(res.installedVersion)setVersion(res.installedVersion);
      const rows=Array.isArray(res.history)&&res.history.length<=20&&res.history.every(row=>
        validUpdatePanelStatus(row)&&(row.phase==='done'||row.phase==='error'))?res.history:null;
      setHistory(rows);
      const attempt=submitted.current;
      if(attempt){
        const match=attemptStatus(attempt,res.status,rows);
        setUnmatched(match?null:attempt);
        if(match){
          setError('');
          if(match.phase!=='running'){
            forgetUpdateAttempt(attempt);
            submitted.current=null;
            if(match!==res.status)setPreviousResult(match);
            setConfirmed(null);
            setOffer(null);
            ++generation.current;
          }
        }
      }
      lastVerifiedAt.current=Date.now();
      setStatus(res.status);setFresh(true);setStatusError('');
      // A past success for the same target cannot replace the installed Git revision.
      if(res.status.phase==='running'){++generation.current;setConfirmed(null);setOffer(null);}
    }catch{
      if(request===generation.current){setFresh(false);setStatusError('تعذر قراءة الحالة الآن. قد يكون التحديث مستمرًا على الخادم.');}
    }
    finally{pollLock.current=false;}
  },[]);
  const check=useCallback(async()=>{
    if(checkLock.current||actionLock.current)return;
    checkLock.current=true;++generation.current;setFresh(false);setChecking(true);setConfirmed(null);setOffer(null);setError('');
    const request=generation.current;
    // Local status must remain available while the remote approval is slow.
    void poll();
    try{const next=await apiAdmin<Changelog>('/api/admin/system/changelog',{cache:'no-store',signal:AbortSignal.timeout(55000)});if(request!==generation.current)return;if(!validUpdateOffer(next))throw new Error('Invalid update offer');setOffer(next);}
    catch{if(request===generation.current)setError('تعذر التحقق من الإصدار المعتمد.');}
    finally{checkLock.current=false;setChecking(false);void poll();}
  },[poll]);
  useEffect(()=>{
    submitted.current=readUpdateAttempt();
    setUnmatched(submitted.current);
    void check();
    const id=setInterval(()=>{
      if(Date.now()-lastVerifiedAt.current>10000)setFresh(false);
      void poll();
    },3000);
    const invalidate=()=>{
      if(document.hidden){++generation.current;setFresh(false);setConfirmed(null);}
      else void poll();
    };
    document.addEventListener('visibilitychange',invalidate);
    return()=>{clearInterval(id);document.removeEventListener('visibilitychange',invalidate);};
  },[check,poll]);
  const installed=installedUpdateCommit(offer?.localCommit,status);
  const completionConflict=status?.phase==='done' &&
    (!!unmatched || (!!offer && offer.localCommit!==status.newCommit));
  const expired=!!offer?.approval?.expiresAt && Date.parse(offer.approval.expiresAt)<=Date.now();
  const allowed=!status?.recoveryRequired&&canConfirmUpdate({fresh,phase:status?.phase,checking,pending,ready:offer?.ready,hasUpdate:offer?.hasUpdate,target:offer?.approval?.commit,installed:offer?.localCommit,expiresAt:offer?.approval?.expiresAt});
  const expanding=offer?.approval?.schemaPolicy==='airmax-24-to-25';
  const restored=offer?.restored;
  const special=!!restored||expanding;
  const start=async()=>{
    if(!confirmed||!allowed||actionLock.current||!offer?.approval||offer.approval.commit!==confirmed.commit||offer.approval.archiveSha256!==confirmed.archiveSha256)return;
    const age=Date.now()-lastVerifiedAt.current;
    if(document.hidden || age<0 || age>10000 || (confirmed.expiresAt && Date.parse(confirmed.expiresAt)<=Date.now())) {
      setConfirmed(null);setFresh(false);void poll();return;
    }
    actionLock.current=true;++generation.current;setFresh(false);setPending(true);setError('');
    try{
      const prior=submitted.current;
      const retry=prior?.targetCommit===confirmed.commit&&prior.archiveSha256===confirmed.archiveSha256;
      const operationId=retry?prior.operationId:Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
      submitted.current={operationId,targetCommit:confirmed.commit,archiveSha256:confirmed.archiveSha256};
      rememberUpdateAttempt(submitted.current);
      setUnmatched(null);setPreviousResult(null);
      const res=await apiAdmin<{status:Status}>('/api/admin/system/changelog',{method:'POST',signal:AbortSignal.timeout(55000),headers:{'Content-Type':'application/json'},body:JSON.stringify({action:restored?'restore-code':expanding?'expand-antennas':'update',...(special?{baseCommit:offer.localCommit,restoreSource:restored??null}:{}),confirmed:true,operationId,targetCommit:confirmed.commit,archiveSha256:confirmed.archiveSha256})});
      if(!validUpdatePanelStatus(res.status)||!['running','done'].includes(res.status.phase)||res.status.targetCommit!==confirmed.commit||res.status.operationId!==operationId)throw new Error('Invalid acceptance');
      setStatus(res.status);
      setOffer(null);
    }catch{setUnmatched(submitted.current);setOffer(null);setError('لم يؤكد الخادم قبول الطلب. تحقق من الحالة وأعد الفحص قبل المحاولة.');}
    finally{setConfirmed(null);setPending(false);actionLock.current=false;void poll();}
  };
  const busy=pending||status?.phase==='running';
  const button='min-h-[44px] min-w-[44px] focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 rounded-xl border border-border px-3 py-2 text-sm font-semibold disabled:opacity-50';
  return <section dir="rtl" className="ao-card space-y-4 p-4" aria-label="تحديث حضرموت راديوس">
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-bold">تحديث حضرموت راديوس</h2>
      <button type="button" className={button} disabled={checking||busy} onClick={check}>{checking?'جارٍ التحقق…':'التحقق من التحديثات'}</button></div>
    <p className="text-sm text-muted-foreground">مصدر التحديث <a className="underline break-all" dir="ltr" href="https://github.com/salehbinamrat/Hadramout-RadiusPlus/tree/main" target="_blank" rel="noopener noreferrer">salehbinamrat/Hadramout-RadiusPlus · main</a>. تظهر الترقية بعد اعتماد إصدار موقّع متوافق مع نسختك.</p>
    <ServerUpdateTools version={version} installed={offer?.localCommit} latest={offer?.mainCommit} signed={offer?.approval?.commit}
      tagPresent={offer?.tagPresent} checks={offer?.checks} status={status} locked={pending||status?.phase==='running'||!!status?.recoveryRequired||!!confirmed} onRefresh={check}/>
    {offer?.checks && <div className="space-y-2">
      <h3 className="font-semibold text-sm">متطلبات التحديث من اللوحة</h3>
      <ul className="grid gap-2 sm:grid-cols-2 text-sm" aria-live="polite">
        {(Object.keys(checkLabels) as (keyof typeof checkLabels)[]).filter(key => offer.checks?.[key] !== undefined).map(key =>
          <li key={key} className="flex flex-wrap justify-between gap-2 rounded-lg bg-muted p-2">
            <span>{key==='accounting' && offer.restored ? 'فئات المحاسبة غير مطلوبة لاستعادة الكود' : checkLabels[key]}</span>
            <strong className={offer.checks?.[key] ? 'text-success' : 'text-destructive'}>
              {offer.checks?.[key] ? 'متحقّق' : 'يلزم التحقق'}
            </strong>
          </li>)}
        {offer.tagPresent!==undefined && <>
          <li className="flex flex-wrap justify-between gap-2 rounded-lg bg-muted p-2">
            <span>قراءة الفرع الرئيسي من GitHub</span><strong>{offer.mainCommit!=='unknown'?'متحقّق':'تعذّر التحقق'}</strong>
          </li>
          <li className="flex flex-wrap justify-between gap-2 rounded-lg bg-muted p-2">
            <span>وسم <bdi dir="ltr">server-approved</bdi></span>
            <strong>{offer.tagPresent===true?'منشور':offer.tagPresent===false?'غير منشور':'تعذّر التحقق'}</strong>
          </li>
          <li className="flex flex-wrap justify-between gap-2 rounded-lg bg-muted p-2">
            <span>التوقيع وتوافق مسار التحديث</span>
            <strong>{expired?'انتهت الصلاحية':offer.hasUpdate?'متحقّق':
              offer.remoteCommit!=='unknown' && offer.remoteCommit===offer.localCommit?'مثبّت بالفعل':'بانتظار اعتماد متوافق'}</strong>
          </li>
          <li className="flex flex-wrap justify-between gap-2 rounded-lg bg-muted p-2">
            <span>حالة الصيانة والاستعادة</span>
            <strong>{!fresh?'تعذّر التحقق':status?.recoveryRequired?'يلزم إكمال الاستعادة':busy?'قيد التنفيذ':'لا توجد عملية معلقة'}</strong>
          </li>
        </>}
      </ul>
      {(!offer.ready || offer.tagPresent === null) && <ul className="list-disc space-y-1 ps-5 text-sm">
        {offer.tagPresent === null && <li>تحقق من اتصال حساب الخدمة بالمستودع عبر المنفذ 443 ومن ساعة الخادم وشهادات الاتصال.</li>}
        {!offer.checks.source && <li>تحقّق من أن التثبيت نسخة Git كاملة من المستودع الرسمي.</li>}
        {(!offer.checks.supervisor || !offer.checks.publisher) && <li>جهّز المشرف ومفتاح الناشر العام بإذن يطابق النسخة المثبّتة.</li>}
        {offer.checks.request===false && offer.checks.supervisor && <li>افحص صلاحية تشغيل أداة الطلب المحددة عبر sudo بحساب الخدمة باستخدام فحص الجهاز.</li>}
        {offer.checks.sameOrigin===false && <li>تعذّر إثبات مصدر الطلب. افتح اللوحة من عنوان HTTPS موثوق في متصفح حديث وتحقق من تمرير ترويسة <bdi>Sec-Fetch-Site</bdi>.</li>}
        {offer.checks.accounting===false && <li>شغّل «فحص محلي للخادم» في أدوات التحديث وراجع فئات محاسبة الكروت قبل الصيانة.</li>}
        {offer.checks.measurement===false && offer.checks.supervisor && <li>لم يكتمل قياس النسخ. راجع صلاحيات قراءة مسارات التطبيق والبيانات وحجم قاعدة البيانات ثم أعد الفحص.</li>}
      </ul>}
      <ServerUpdateSetup base={offer.localCommit} latest={offer.mainCommit} source={offer.checks.source}
        supervisor={offer.checks.supervisor} publisher={offer.checks.publisher}/>
      {offer.storage && <div className="rounded-xl border border-border p-3 text-sm">
        <p>المساحة المتاحة للتطبيق {(offer.storage.appMiB/1024).toFixed(1)} GiB وللنسخ الاحتياطي {(offer.storage.backupMiB/1024).toFixed(1)} GiB. مجلدات الإصدارات السابقة {offer.storage.retained}.</p>
        {offer.storage.requiredMiB ? <>
          <p>المساحة المقدّرة لكل مسار {offer.storage.requiredMiB.toLocaleString('en-US')} MiB، وتشمل التطبيق والملفات وقاعدة البيانات وهامش الأمان. إذا كان المساران على قرص واحد فلا تجمع المساحتين.</p>
          {!offer.storage.enough && <p className="text-destructive" role="alert">ينقص المسار الأقل مساحة {(offer.storage.requiredMiB-Math.min(offer.storage.appMiB,offer.storage.backupMiB)).toLocaleString('en-US')} MiB على الأقل. حرّر مساحة ثم أعد الفحص.</p>}
        </> : <p>يتوفر فحص الحد الأولي فقط وهو 4 GiB. لم تُقدّر أحجام التطبيق والملفات وقاعدة البيانات.</p>}
        <p>يعيد المشرف قياس المساحة قبل إيقاف الخدمات. تُفحص النسخة الاحتياطية أثناء الصيانة وقبل تبديل الإصدار.</p>
        {(!offer.storage.enough || offer.storage.retained > 2) && <p role="alert">راجع أرشفة الإصدارات القديمة على قرص منفصل، واحتفظ بآخر نقطتي استرداد موثوقتين على الخادم.</p>}
      </div>}
      {offer.storage === null && <p role="alert">تعذّرت قراءة مساحة التحديث. تحقّق من تجهيز المشرف ومسار النسخ.</p>}
      {offer.checks.recovery===false&&offer.checks.publisher&&offer.checks.supervisor&&<p role="status" className="text-sm">
        لم يُثبت فحص الاستعادة بعد الإقلاع. بعد التجهيز الأول أعد الإقلاع في وقت مناسب، ثم شغّل فحص الجاهزية.
      </p>}
      {offer.checks.recovery!==undefined&&<a className="text-sm underline" href="https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/main/docs/RADIUSPLUS-FIRST-INSTALL-AR.md" target="_blank" rel="noopener noreferrer">دليل تجهيز المشرف وفحص الإقلاع</a>}
      {!offer.checks.build && offer.checks.source && <p className="text-sm">تحقق من بناء الخادم من الإيداع المثبّت ثم أعد فحص النسخة.</p>}
    </div>}
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-sm"><div className="rounded-xl border border-border p-3">الحالي <bdi dir="ltr">{version||offer?.installedVersion} · {short(installed)}</bdi></div><div className="rounded-xl border border-border p-3">المعتمد <bdi dir="ltr">{offer?.approval?.version} · {short(offer?.remoteCommit)}</bdi></div><div className="rounded-xl border border-border p-3">أحدث تعديل في main <bdi dir="ltr">{short(offer?.mainCommit)}</bdi></div></div>
    {offer && offer.localCommit!=='unknown' && <details className="rounded-xl border border-border p-3 text-sm">
      <summary className="cursor-pointer font-medium">بصمات اعتماد التحديث</summary>
      <dl className="mt-2 space-y-2">
        <dt>الإيداع المثبّت على الجهاز <bdi dir="ltr">BASE_SHA</bdi></dt>
        <dd dir="ltr" className="font-mono break-all select-all">{offer.localCommit}</dd>
        {offer.mainCommit!=='unknown' && <>
          <dt>آخر إيداع في <bdi dir="ltr">main</bdi> وقت الفحص</dt>
          <dd dir="ltr" className="font-mono break-all select-all">{offer.mainCommit}</dd>
        </>}
      </dl>
      <p className="mt-2 text-muted-foreground">حدّد البصمة الكاملة لنسخها. على الناشر مطابقة الإيداع المستهدف مع نتيجة الاختبار قبل التوقيع.</p>
    </details>}
    {unmatched&&<div role="alert" className="rounded-xl border border-border p-3 text-sm">
      <p>لم تطابق اللوحة طلبك مع سجل الخادم بعد. معرّف الطلب <bdi dir="ltr" className="break-all">{unmatched.operationId}</bdi></p>
      <p>راجع الحالة والسجل قبل التأكيد. عند إعادة تأكيد الحزمة نفسها يُستخدم معرّف الطلب نفسه.</p>
    </div>}
    {previousResult&&<p role="status">نتيجة طلبك في السجل <bdi dir="ltr" className="break-all">{previousResult.operationId}</bdi> · {previousResult.phase==='done'?'نجح':previousResult.recovered?'استعيد الإصدار السابق':'لم يكتمل'}</p>}
    {completionConflict&&!!offer&&offer.localCommit!==status?.newCommit&&<p role="alert" className="text-sm text-muted-foreground">آخر تحديث مسجل يختلف عن النسخة المثبتة التي جرى التحقق منها. لا يُعد السجل السابق إثباتًا للنسخة الحالية.</p>}
    {offer&&<p className="text-sm font-medium">{!offer.ready?'متطلبات التحديث غير مكتملة':expired?'انتهت صلاحية العرض، أعد التحقق من التحديثات':offer.hasUpdate?'يوجد إصدار معتمد للتحديث اليدوي':'لا يوجد تحديث معتمد متاح الآن'}</p>}{offer?.reason&&<p className="text-sm text-muted-foreground">{offer.reason}</p>}
    {offer?.tagPresent!==undefined&&<details className="rounded-xl border border-border p-3 text-sm">
      <summary className="cursor-pointer font-medium">
        وسم اعتماد الخادم <bdi dir="ltr">server-approved</bdi>
        {' · '}{offer.tagPresent===true?'موجود':offer.tagPresent===false?'غير منشور':'تعذّر التحقق'}
      </summary>
      <p className="mt-2 text-muted-foreground">لا يكفي الدمج في main أو إنشاء الوسم. ينشر المالك إصدارًا أعلى مع بيان موقّع، ويتحقق الخادم من المفتاح العام وتوافق الإصدار وسجل التغييرات قبل إتاحة التحديث.</p>
      <a className="mt-2 inline-block underline" href="https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/main/docs/RADIUSPLUS-APPROVAL-AR.md" target="_blank" rel="noopener noreferrer">دليل اعتماد الإصدار</a>
    </details>}
    {offer?.approval?.version&&<div className="space-y-2 rounded-xl border border-border p-3 text-sm">
      <h3 className="font-semibold">إصدار موقّع متوافق مع <bdi dir="ltr">{offer.approval.fromVersion}</bdi></h3>
      {offer.approval.expiresAt && <p>تنتهي صلاحية الاعتماد في <bdi>{new Date(offer.approval.expiresAt).toLocaleString('ar-YE-u-nu-latn',{timeZone:'Asia/Aden'})}</bdi> بتوقيت عدن</p>}
      <p className="whitespace-pre-line break-words">{offer.approval.notes}</p>
      <p><bdi dir="ltr">{offer.approval.platform} · {((offer.approval.archiveSize||0)/1048576).toFixed(1)} MiB</bdi> · {expanding?'صيانة موقّعة لإضافة جداول الأنتينات فقط':'لا يتطلب تغيير مخطط البيانات'}</p>
    </div>}
    {expanding&&<div className="rounded-xl border border-border p-3 space-y-2 text-sm">
      <h3 className="font-bold">صيانة الأنتينات من الترحيل 24 إلى 25</h3>
      <p>سيُراجع الخادم سجل الترحيلات وتطابق المخطط ويختبر استعادة النسخة الاحتياطية قبل إضافة خمسة جداول. تبقى مراقبة الأجهزة معطلة حتى تفعيلها المستقل.</p>
      <p>عند فشل التبديل يستعيد المشرف التطبيق السابق ويحتفظ بالجداول وقيود المحاسبة. يتطلب انقطاع الترحيل قبل التحقق مراجعة مسؤول الخادم.</p>
    </div>}
    {restored&&<div className="rounded-xl border border-border p-3 space-y-2 text-sm">
      <h3 className="font-bold">تراجع معتمد عن تغييرات التطبيق</h3>
      <p>طابقت شيفرة الخادم والواجهة نسخة سابقة ضمن إصدار موقّع أحدث. سيبقى مخطط البيانات والمحاسبة الحالية محفوظين.</p>
      <p>مصدر الشيفرة <bdi dir="ltr" className="break-all">{restored}</bdi></p>
    </div>}
    {offer?.approval&&<details><summary className="cursor-pointer text-sm font-semibold">بصمات الإصدار المعتمد</summary><dl className="mt-2 text-xs space-y-2"><dt>الالتزام الكامل</dt><dd dir="ltr" className="font-mono break-all select-all">{offer.approval.commit}</dd><dt>بصمة الحزمة SHA-256</dt><dd dir="ltr" className="font-mono break-all select-all">{offer.approval.archiveSha256}</dd></dl></details>}
    {offer?.hasUpdate&&<details open><summary className="cursor-pointer text-sm font-semibold">ملخص التغييرات</summary><ul className="mt-2 max-h-56 space-y-2 overflow-auto text-sm">{offer.commits.map(c=><li key={c.hash}><bdi dir="ltr" className="font-mono text-xs">{c.hash}</bdi> — {c.subject}</li>)}</ul></details>}
    {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
    {statusError&&<p role="alert" className="text-sm text-destructive">{statusError} <button type="button" className="min-h-[44px] underline font-semibold focus-visible:ring-2 focus-visible:ring-primary" onClick={poll}>إعادة فحص الحالة</button></p>}
    {status&&status.phase!=='idle'&&<div role="status" aria-live="polite" className="rounded-xl border border-border p-3 text-sm space-y-1">
      <p className="font-bold">{status.phase==='done'?(completionConflict?'سجل تحديث سابق':'اكتمل التحديث وفحص الصحة'):status.phase==='error'?'لم يكتمل التحديث':'التحديث جارٍ على الخادم'}</p>
      <p>{status.stepLabel||status.step}</p>
      {status.operationId&&<p className="break-all">معرّف العملية <bdi dir="ltr">{status.operationId}</bdi></p>}
      {status.recoveryRequired&&<p role="alert">أُوقف التحديث. احتفظ بسجل الاستعادة وراجع مسؤول الخادم قبل أي محاولة أخرى.</p>}
      {status.phase==='running'&&<ol className="grid grid-cols-2 gap-1 text-xs" aria-label="مراحل التحديث">{[['preflight','فحص التوافق'],['verify','التحقق من الحزمة'],['download','التنزيل'],['stage','تجهيز الإصدار'],['migration','مطابقة الهجرات'],['backup','النسخ والاستعادة'],['switch','تبديل النسخة'],['health','فحص الصحة'],['rollback','استعادة النسخة السابقة']].map(([step,label])=><li key={step} aria-current={status.step===step?'step':undefined} className={status.step===step?'font-bold text-primary':'text-muted-foreground'}>{status.step===step?'● ':''}{label}</li>)}</ol>}<p>الإصدار المستهدف: <bdi dir="ltr">{short(status.targetCommit)}</bdi></p>
      {!fresh&&<p className="text-muted-foreground">آخر حالة مؤكدة؛ لم يُتحقق من الحالة الحالية بعد.</p>}
      {status.error&&<p className="text-destructive">{status.error}</p>}
      {status.phase==='running'&&<p>يمكنك إغلاق الصفحة والعودة إليها لمتابعة الحالة.</p>}
      {fresh&&status.phase==='done'&&!completionConflict&&<button type="button" onClick={()=>window.location.reload()} className={button}>إعادة تحميل الصفحة</button>}
    </div>}
    {history===null&&<p className="text-sm text-muted-foreground">تعذرت قراءة سجل العمليات السابقة.</p>}
    {history&&history.length>0&&<details><summary className="cursor-pointer text-sm">سجل التحديثات الأخيرة</summary>
      <ol className="space-y-2 p-2 text-sm">{history.map(h=><li className="break-words" key={h.operationId}>
        <bdi dir="ltr">{short(h.targetCommit)}</bdi> · {h.phase==='done'?'نجح':h.recovered?'استعيد الإصدار السابق':h.recoveryRequired?'يتطلب استعادة':'لم يكتمل'}
        {h.finishedAt&&<span> · {new Date(h.finishedAt*1000).toLocaleString('ar-YE-u-nu-latn',{timeZone:'Asia/Aden'})} بتوقيت عدن</span>}
        <div className="break-all font-mono text-xs">{h.operationId}</div>
      </li>)}</ol></details>}
    {confirmed&&<div className="rounded-xl border border-border p-3 space-y-2 text-sm"><p>تأكيد الإصدار <bdi dir="ltr">{short(confirmed.commit)}</bdi> فقط. سيجري فحص الحزمة والنسخ والاستعادة قبل التبديل؛ قد تتوقف الخدمات مؤقتًا.</p><div className="flex flex-wrap gap-2"><button type="button" className={button+' ao-gradient-primary text-white'} disabled={busy||!allowed} onClick={start}>{restored?'تأكيد التراجع الموقّع':expanding?'تأكيد الصيانة والنسخ الاحتياطي':'نعم، حدّث الآن'}</button><button type="button" className={button} disabled={busy} onClick={()=>setConfirmed(null)}>إلغاء</button></div></div>}
    {!confirmed&&<button type="button" className={button+' ao-gradient-primary text-white'} disabled={busy||!allowed} onClick={()=>setConfirmed(offer?.approval||null)}>{restored?'التراجع إلى الشيفرة المعتمدة':expanding?'مراجعة صيانة الأنتينات':'تحديث الآن'}</button>}
    {offer&&!offer.ready&&<p className="text-xs text-muted-foreground">راجع الشروط التي لم تتحقق ثم أعد الفحص. <a className="underline" href="https://github.com/salehbinamrat/Hadramout-RadiusPlus/blob/main/docs/SAFE-UPDATE-HOST-READINESS.md" target="_blank" rel="noreferrer">دليل فحص جاهزية الخادم</a>.</p>}
  </section>;
}
