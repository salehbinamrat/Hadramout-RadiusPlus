// Actual checkout component and compiled CSS, with a synthetic local API and no delivery.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {fileURLToPath} from 'node:url';
import {readFile,readdir} from 'node:fs/promises';
import path from 'node:path';
const root = fileURLToPath(new URL('../',import.meta.url));
const stubs = {
  '@/lib/api':'export const buildUrl = value => value',
  '@/lib/sweetalert':'export const showSuccess = msg => window.success=msg, showError = msg=>window.err=msg',
};
const app=await build({
  stdin:{contents:`import React from 'react'; import {createRoot} from 'react-dom/client';
    import {BatchPrintJobModal} from './src/app/admin/hotspot/voucher/_components/BatchPrintJobModal';
    createRoot(document.getElementById("root")).render(<BatchPrintJobModal open onOpenChange={()=>{}}
      batches={['LAB']} profiles={[]} routers={[]} templates={[]} agents={[]} />);`, loader:'tsx',resolveDir:root},
  bundle:true,write:false,jsx:'automatic',tsconfig:path.join(root,'tsconfig.json'),
  define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'mock',setup(b){
    b.onResolve({filter:/.*/},a=>Object.hasOwn(stubs,a.path)?{path:a.path,namespace:'mock'}:undefined);
    b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:stubs[a.path],loader:'js'}));
  }}]
});
const chunks=path.join(root,'.next/static/chunks');
const styles=(await readdir(chunks,{recursive:true})).filter(f=>f.endsWith('.css'));
assert.ok(styles.length);
const css=(await Promise.all(styles.map(s=>readFile(path.join(chunks,s),'utf8')))).join('\n');
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,headless:true});
try {
 for(const width of [393,1440]) {
  const page=await browser.newPage({viewport:{width,height:880}});
  const calls=[];const now=new Date().toISOString();
  const chunk=(index,count,status)=>({index,startOffset:index*500,count,status,copy:status==='confirmed'?1:0});
  const job={id:'print-lab',batchCode:'LAB',format:'html',paper:'a4',chunkSize:500,createdAt:now,updatedAt:now,
    totalVouchers:501,totalChunks:2,completedChunks:1,pendingChunks:1,failedChunks:0,status:'running',
    progressPercent:50,chunks:[chunk(0,500,'confirmed'),chunk(1,1,'pending')]};
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',d=>d.accept());
  await page.addInitScript(()=>{window.print=()=>{window.previewPrinted=true;};});
  page.setDefaultTimeout(4500);
  await page.route('**/*', route=>{
   const url=new URL(route.request().url());
   if(url.host!=='print.test')return route.abort();
   if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><style>'+css+'</style><div id="root"></div><script src="/app.js"></script></html>'});
   if(url.pathname==='/app.js')return route.fulfill({contentType:'application/javascript',body:app.outputFiles[0].text});
   const endpoint='/api/hotspot/voucher/print-jobs';
   if(url.pathname===endpoint)return route.fulfill({json:{success:true,jobs:[job]}});
   if(url.pathname!==endpoint+'/'+job.id)return route.abort();
   if(route.request().method()==='PATCH'){
    const body=route.request().postDataJSON();
    calls.push([body.action,body.chunkIndex,body.attemptId]);
    const opened=body.action==='opened';
    job.chunks[1]={...job.chunks[1],status:opened?'opened':'confirmed',attemptId:'second',copy:1};
    if(!opened)Object.assign(job,{completedChunks:2,pendingChunks:0,status:'completed',progressPercent:100});
   }
   if(url.searchParams.has('chunk')){
    calls.push(['load',url.searchParams.get('chunk'),url.searchParams.get('expectedStatus')]);
    return route.fulfill({headers:{'X-Print-Attempt':'second'},json:{
      success:true,html:'<!doctype html><html dir="rtl"><body>LAB-0501</body></html>',count:1}});
   }
   return route.fulfill({json:{success:true,job}});
  });
  await page.goto('https://print.test/');
  await page.getByRole('button',{name:'فتح ومتابعة'}).click();
  const print=page.getByRole('button',{name:'فتح الجزء 2 للطباعة'});
  const popup=page.waitForEvent('popup');
  await print.click();
  const preview=await popup;
  await preview.getByText('LAB-0501').waitFor();
  const confirm=page.getByRole('button',{name:'أؤكد طباعة الجزء 2'});
  await confirm.waitFor();
  assert.deepEqual(calls,[['load','1','pending'],['opened',1,'second']]);
  await preview.close();
  await confirm.click();
  await page.getByRole('button',{name:'تأكدت طباعة كل الأجزاء'}).waitFor();
  assert.deepEqual(calls[2],['confirm',1,'second']);
  assert.equal(calls.length,3);
  assert.deepEqual(errors,[]);
  assert.ok(await page.locator('[role="dialog"]').evaluate(e=>e.clientWidth+1>=e.scrollWidth));
  console.log('PASS M14',width,'RTL. Confirmed part 1 untouched, part 2 preview and explicit confirmation kept separate.');
  await page.close();
 }
}finally{await browser.close();}
