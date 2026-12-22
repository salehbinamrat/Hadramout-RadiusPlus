// Real React component in Chromium; controlled HTTP response fixture only.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
const root=process.argv[2];
const frontend=path.join(root,'frontend');
const tmp=path.dirname(fileURLToPath(import.meta.url));
const bundle=await build({
 stdin:{contents:"import React from 'react';import {createRoot} from 'react-dom/client';import {ServerUpdatePanel} from './src/components/admin/ServerUpdatePanel';createRoot(document.getElementById('root')).render(<ServerUpdatePanel/>);",resolveDir:frontend,loader:'tsx'},
 bundle:true,write:false,jsx:'automatic',platform:'browser',format:'iife',define:{'process.env.NEXT_PUBLIC_API_URL':'""'},nodePaths:[path.join(tmp,'node_modules')],
 plugins:[{name:'lab-api-only',setup(b){
  b.onResolve({filter:/^@\/lib\/api$/},()=>({path:path.join(frontend,'src/lib/api/client.ts')}));
  b.onResolve({filter:/^@\/lib\/server-update-panel-status$/},()=>({path:path.join(frontend,'src/lib/server-update-panel-status.ts')}));
 }}]
});
const js=bundle.outputFiles[0].text;
const a='a'.repeat(40),b='b'.repeat(40),digest='d'.repeat(64);
let status={phase:'idle'},offer={ready:true,hasUpdate:true,localCommit:a,remoteCommit:b,mainCommit:b,approval:{commit:b,archiveSha256:digest,version:'24.0.5',fromVersion:'24.0.4',expiresAt:new Date(Date.now()+86400000).toISOString()},commits:[{hash:'bbbbbbb',subject:'CI fixture'}]};
let repaired=false;
let offline=false,posts=0,dropPost=false,stallStatus=false,stallOffer=false,history=[];
const received=[];
let routeLab;
const server=createServer(async(req,res)=>{
 if(routeLab && req.url.startsWith('/api/'))return routeLab(req,res);
 const send=(code,data)=>{res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
 if(req.url==='/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});return res.end('<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><body><div id="root"></div><script src="/bundle.js"></script></body></html>');}
 if(req.url==='/bundle.js'){res.writeHead(200,{'Content-Type':'text/javascript'});return res.end(js);}
 if(req.url==='/api/admin/system/changelog?action=diagnostics')return send(200,{success:true,diagnostics:{
   checkedAt:new Date().toISOString(),nasCount:2,invalidCount:1,invalidRouters:['PrivateRouter'],
   categories:[{id:'cat-income-hotspot',state:repaired?'ready':'missing',name:'إيرادات الكروت'}],freeMiB:1024,backupMiB:null}});
 if(req.url==='/api/admin/system/changelog?action=status' && stallStatus) return;
 if(req.url==='/api/admin/system/changelog?action=status')return offline?send(503,{}):send(200,{status,history});
 if(req.url==='/api/admin/system/changelog'&&req.method==='GET')return stallOffer?undefined:send(200,offer);
 if(req.url==='/api/admin/system/changelog'&&req.method==='POST'){
  let raw='';for await(const c of req)raw+=c;
  const body=JSON.parse(raw);
  if(body.action==='repair-voucher-categories'){
   assert.deepEqual(body,{action:'repair-voucher-categories',ids:['cat-income-hotspot'],confirmed:true});
   repaired=true;return send(200,{success:true});
  }
  posts++;received.push(body);
  status={operationId:received.at(-1).operationId,phase:'running',step:'switch',targetCommit:b,stepLabel:'تبديل الإصدار'};
  if(dropPost){
   // Deliver acceptance headers before truncating the body. Cutting a reused
   // socket before headers permits Chromium transport-level replay; that is
   // covered separately by the real admin API duplicate-request fixture.
   offline=true;
   res.writeHead(202,{'Content-Type':'application/json','Content-Length':'1024','Connection':'close'});
   res.write('{"status":');res.flushHeaders();
   setTimeout(()=>res.destroy(),100);
   return;
  }
  return send(202,{status});
 }
 send(404,{});
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined});
try{
 const page=await browser.newPage();
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 const url='http://127.0.0.1:'+server.address().port;
 const button=n=>page.getByRole('button',{name:n,exact:true});
 const visible=t=>page.getByText(t,{exact:false}).first().waitFor({state:'visible'});
 const enabled=async(n,want)=>{await page.waitForFunction(({n,want})=>[...document.querySelectorAll('button')].some(x=>x.textContent.trim()===n&&x.disabled===!want),{n,want});};
 const accepted=offer;
 offer={...offer,ready:false,hasUpdate:false,approval:null,commits:[],remoteCommit:'unknown',
   checks:{source:true,build:true,supervisor:false,publisher:false}};
 await page.goto(url);
 await visible('متطلبات التحديث غير مكتملة');
 await visible('مفتاح التحقق العام للناشر');
 await button('فحص محلي للخادم').click();
 await visible('إيرادات الكروت · ناقصة');
 const pending=page.waitForEvent('download');
 await button('تنزيل تقرير الجاهزية').click();
 const data=await (await import('node:fs/promises')).readFile(await (await pending).path(),'utf8');
 assert.equal(JSON.parse(data).prerequisites.publisher,false);
 assert.equal(JSON.parse(data).invalidCount,1);assert.ok(!data.includes('PrivateRouter'));
 await button('إصلاح الفئات الناقصة').click();
 assert.equal(repaired,false);
 await button('تأكيد إنشاء الفئات').click();
 await visible('إيرادات الكروت · سليمة');
 assert.equal(posts,0);assert.equal(repaired,true);
 await page.getByText('بصمات اعتماد التحديث').click();
 await page.getByText(a,{exact:true}).waitFor({state:'visible'});await page.getByText(b,{exact:true}).waitFor({state:'visible'});
 await enabled('تحديث الآن',false);
 assert.equal(await page.locator('a[href="https://github.com/salehbinamrat/Hadramout-RadiusPlus/tree/main"]').count(),1);
 assert.equal(posts,0);
 offer={...accepted,ready:false,checks:{source:true,build:true,supervisor:true,publisher:true,recovery:false}};
 await page.reload();
 await visible('لم يُثبت فحص الاستعادة بعد الإقلاع');
 await enabled('تحديث الآن',false);
 assert.equal(posts,0);
 // Insecure browser, missing estimate and denied request permission must never offer a write.
 offer={...accepted,tagPresent:false,hasUpdate:false,approval:null,remoteCommit:'unknown',ready:false,
   checks:{source:true,build:true,supervisor:false,publisher:false,recovery:false,space:true,
     measurement:false,accounting:false,sameOrigin:false,request:false},
   storage:{appMiB:9500,backupMiB:8000,requiredMiB:null,retained:1,enough:true}};
 await page.reload();await visible('تعذّر إثبات مصدر الطلب');await enabled('تحديث الآن',false);
 await page.getByText('خطوات تجهيز التحديث على جهازك').click();
 const stepsDownload=page.waitForEvent('download');
 await button('تنزيل خطوات التجهيز').click();
 const steps=await (await import('node:fs/promises')).readFile(await (await stepsDownload).path(),'utf8');
 assert.ok(steps.includes('panel-setup.sh permit '+a));
 assert.ok(steps.includes('MAIN_SHA='+b));
 assert.ok(!steps.includes('PrivateRouter')&&!steps.includes('--lab-accepted'));
 await button('فحص محلي للخادم').click();await visible('إيرادات الكروت');
 assert.equal(posts,0);
 // Both mounts exceed the old floor, but the smaller one is short for this installation.
 offer={...accepted,ready:false,checks:{source:true,build:true,supervisor:true,publisher:true,recovery:true,space:false},
   storage:{appMiB:9216,backupMiB:5000,requiredMiB:8000,retained:2,enough:false}};
 await page.reload();await visible('ينقص المسار الأقل مساحة 3,000 MiB');await enabled('تحديث الآن',false);
 assert.equal(posts,0);
 offer={...offer,ready:true,checks:{...offer.checks,space:true},storage:{...offer.storage,backupMiB:8000,enough:true}};
 await page.reload();await visible('المساحة المقدّرة لكل مسار 8,000 MiB');await enabled('تحديث الآن',true);
 await button('تحديث الآن').click();await button('إلغاء').click();assert.equal(posts,0);
 offer={...accepted,approval:{...accepted.approval,expiresAt:new Date(0).toISOString()}};
 await page.reload();await visible('انتهت صلاحية العرض');await enabled('تحديث الآن',false);
 offer={...accepted,checks:{source:true,build:true,supervisor:true,publisher:true,recovery:true}};
 await page.reload();await enabled('تحديث الآن',true);
 await visible('تنتهي صلاحية الاعتماد');
 await button('تحديث الآن').click();await button('إلغاء').click();assert.equal(posts,0);
 // A pending read must time out. In particular, it must not keep the old offer actionable.
 stallStatus=true;
 await visible('تعذر قراءة الحالة الآن');await enabled('تحديث الآن',false);
 assert.equal(posts,0);
 stallStatus=false;await button('إعادة فحص الحالة').click();await enabled('تحديث الآن',true);
 // A delayed click following suspension has to verify the status again.
 await button('تحديث الآن').click();
 await page.evaluate(()=>{const now=Date.now;Date.now=()=>now()+30000;});
 await button('نعم، حدّث الآن').click();
 await enabled('تحديث الآن',true);assert.equal(posts,0);
 // Confirmation must be lost or disabled on status connection failure.
 await button('تحديث الآن').click();offline=true;
 await visible('تعذر قراءة الحالة الآن');await enabled('نعم، حدّث الآن',false);assert.equal(posts,0);
 offline=false;await button('إعادة فحص الحالة').click();await enabled('نعم، حدّث الآن',true);
 // POST may be accepted on server even if browser never receives the response.
 dropPost=true;await button('نعم، حدّث الآن').click();
 await visible('لم يؤكد الخادم قبول الطلب');await enabled('تحديث الآن',false);
 assert.equal(posts,1,'one logical request after truncated acceptance');assert.match(received[0].operationId,/^[a-f0-9]{32}$/);assert.deepEqual(received[0],{action:'update',confirmed:true,operationId:received[0].operationId,targetCommit:b,archiveSha256:digest});
 offline=false;await button('إعادة فحص الحالة').click();await visible('التحديث جارٍ على الخادم');
 await enabled('تحديث الآن',false);assert.equal(posts,1);
 // Even a stalled remote check must not hide a job running locally.
 stallOffer=true;
 await page.reload();await visible('التحديث جارٍ على الخادم');await enabled('تحديث الآن',false);
 assert.equal(await page.getByText('لم تطابق اللوحة',{exact:false}).count(),0);
 stallOffer=false;
 // Neither the same target nor a completed operation with another id acknowledges our POST.
 status={phase:'done',step:'complete',targetCommit:b,newCommit:b,operationId:'0'.repeat(32)};
 await page.reload();await visible('لم تطابق اللوحة');await visible('سجل تحديث سابق');
 await visible('آخر تحديث مسجل يختلف');
 assert.equal(await page.getByText('اكتمل التحديث وفحص الصحة',{exact:true}).count(),0);
 assert.equal(posts,1);
 // No server receipt for this operation. A fresh explicit confirmation
 // reuses the original request ID. A reload by itself never submits a POST.
 dropPost=false;status={phase:'idle'};await page.reload();await enabled('تحديث الآن',true);
 await button('تحديث الآن').click();await button('نعم، حدّث الآن').click();
 await visible('التحديث جارٍ على الخادم');
 assert.equal(posts,2);assert.deepEqual(received[1],received[0]);
 // A malformed completion must never be treated as success.
 status={phase:'done',step:'health',targetCommit:b,newCommit:b};
 await visible('تعذر قراءة الحالة الآن');await enabled('تحديث الآن',false);
 assert.equal(await page.getByText('اكتمل التحديث وفحص الصحة',{exact:true}).count(),0);
 status={phase:'done',step:'complete',targetCommit:b,newCommit:b,operationId:received[0].operationId};
 await visible('اكتمل التحديث وفحص الصحة');await enabled('تحديث الآن',false);
 offline=true;await visible('آخر حالة مؤكدة');await enabled('تحديث الآن',false);
 // A recovered failure is shown as failure, not completion.
 offline=false;status={phase:'error',step:'rollback',targetCommit:b,error:'أعيد الإصدار السابق'};
 await button('إعادة فحص الحالة').click();await visible('أعيد الإصدار السابق');
 assert.equal(await page.getByText('اكتمل التحديث وفحص الصحة',{exact:true}).count(),0);
 // Invalid offer must be blocked even with a fresh idle status.
 status={phase:'idle'};offer={...offer,approval:{commit:b,archiveSha256:'invalid'}};
 await button('التحقق من التحديثات').click();await visible('تعذر التحقق من الإصدار المعتمد');
 await enabled('تحديث الآن',false);assert.equal(posts,2);
 // A historical completion must not replace an independently verified installed revision.
 status={phase:'done',step:'complete',targetCommit:b,newCommit:b};
 const c='c'.repeat(40);offer={...offer,localCommit:a,remoteCommit:c,mainCommit:c,approval:{commit:c,archiveSha256:digest}};
 await page.reload();await visible('آخر تحديث مسجل يختلف');await visible('سجل تحديث سابق');await enabled('تحديث الآن',true);
 assert.equal(await page.getByText('اكتمل التحديث وفحص الصحة',{exact:true}).count(),0);
 await page.getByText('بصمات الإصدار المعتمد',{exact:true}).click();const approved=page.locator('details').filter({hasText:'بصمات الإصدار المعتمد'});
 await approved.getByText(c,{exact:true}).waitFor({state:'visible'});
 await approved.getByText(digest,{exact:true}).waitFor({state:'visible'});
 // Unknown installed identity is never actionable.
 status={phase:'idle'};offer={...offer,localCommit:'unknown'};
 await button('التحقق من التحديثات').click();await visible('تعذر التحقق من الإصدار المعتمد');await enabled('تحديث الآن',false);assert.equal(posts,2);
 dropPost=false;offline=false;
 for(const restore of [false,true]){
   status={phase:'idle'};
   offer={...accepted,restored:restore?c:null,approval:{...accepted.approval,schemaPolicy:restore?'unchanged':'airmax-24-to-25',
     notes:restore?'RESTORE-CODE '+c+'\nعودة':'ترحيل محدد'}};
   await page.reload();
   const label=restore?'التراجع إلى الشيفرة المعتمدة':'مراجعة صيانة الأنتينات';
   await enabled(label,true);
   await button(label).click();await button('إلغاء').click();
   await button(label).click();
   await button(restore?'تأكيد التراجع الموقّع':'تأكيد الصيانة والنسخ الاحتياطي').click();
   await visible('التحديث جارٍ على الخادم');
   assert.equal(received.at(-1).action,restore?'restore-code':'expand-antennas');
   assert.equal(received.at(-1).baseCommit,a);
   assert.equal(received.at(-1).restoreSource,restore?c:null);
   assert.notEqual(received.at(-1).operationId,received.at(-2).operationId);
   history=[{phase:'error',step:'rollback',targetCommit:b,recovered:true,operationId:received.at(-1).operationId}];
   status={phase:'idle'};
   await page.reload();await visible('نتيجة طلبك في السجل');
   assert.equal(await page.getByText('لم تطابق اللوحة',{exact:false}).count(),0);
 }
 assert.deepEqual(errors,[]);
 await page.close();
 const {exercisePanelRecovery}=await import(pathToFileURL(path.join(frontend,'scripts/update-panel-recovery.mjs')).href);
 await exercisePanelRecovery({root,browser,build,url,connect:handler=>{routeLab=handler;}});
 console.log('PASS: actual Chromium panel: cancel, connection loss, ambiguous POST, reload, invalid completion, confirmed completion, rollback and malformed offer.');
}finally{await browser.close();await new Promise(r=>server.close(r));}
