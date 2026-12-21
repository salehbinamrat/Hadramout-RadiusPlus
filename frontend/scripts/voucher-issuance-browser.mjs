// Exercise the actual page and request assembly against an in-browser receipt fixture.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {readFile,readdir} from 'node:fs/promises';
import path from 'node:path';

const frontend = path.resolve(process.argv[2] || '.', 'frontend');
const fixtures={
  '@/app/admin/admin-context':"export const useAdminPermissions=()=>location.search==='?denied'?[]:location.search==='?view'?['vouchers.view']:['vouchers.view','vouchers.generate','hotspot.view','hotspot.manage'];",
  '@/lib/api/hooks':`
    export function useApiQuery(p) {
      const data=p==='/api/hotspot/profiles' ? {profiles:[{id:'m07',name:'باقة تجريبية',sellingPrice:200}]} :
        p==='/api/network/routers'?{routers:[{id:'nas',name:'الشبكة'}]} : p==='/api/voucher-templates'?[] : p==='/api/hotspot/voucher' && location.search==='?access' ?
          {total:1,totalPages:1,vouchers:[{id:'card1',code:'LAB',profile:{name:'باقة'},createdAt:'2026-01-01T00:00:00',
            status:'ACTIVE',pauseRevision:0,...JSON.parse(sessionStorage.getItem('access')||'{}')}]} : {};
      return {isLoading:false, data, refetch:async()=>{}};
    }
    export const useQueryClient=()=>({invalidateQueries:()=>{}});
  `,
  '@/lib/api':`
    export const buildUrl=p=>p;
    export const apiAdmin=async(p,o)=>{
      if(p==='/api/hotspot/voucher/import'){
        const b=o.body;
        const text=b.get('text')??await b.get('file').text();
        if(text!=='00019\\n00020'||b.get('profileId')!=='m07'||b.get('routerId')!=='nas') throw Error('wrong source');
        const receipt={batchCode:'IMPORT-browser',count:2};
        if(b.get('action')==='preview'){
          return {...receipt,saved:false,profile:'باقة تجريبية',router:'الشبكة',total:2,
            passwords:0,usernameOnly:0,repeated:0,ignored:0,occupied:0,skippedLines:[],
            sample:[{line:1,suffix:'019',length:5}],snapshot:'server-review'};
        }
        if(b.get('action')!=='commit'||b.get('batchCode')!==receipt.batchCode||b.get('snapshot')!=='server-review')
          throw Error('unconfirmed import');
        window.imported=(window.imported||0)+1;
        return {...receipt,saved:true};
      }
      if(p==='/api/hotspot/voucher/access'){
        const b=JSON.parse(o.body);
        const state=JSON.parse(sessionStorage.getItem('access')||'{}');
        if(b.id!=='card1'||b.revision!==(state.pauseRevision??0)||b.reason!=='اختبار')throw Error('stale');
        const pause=b.action==='pause';
        sessionStorage.setItem('access',JSON.stringify({pauseRevision:b.revision+1,pausedAt:pause?'2026-01-02':null,
          pauseFreeze:pause,frozenMs:3600000,disconnectState:'confirmed'}));
        return {paused:pause,revision:b.revision+1,remaining:0}
      }
      if(p!=='/api/hotspot/voucher/issue/part'||o.method!=='POST') throw Error('Unexpected request');
      const body=JSON.parse(o.body);
      const requests=JSON.parse(sessionStorage.getItem('requests')||'[]');
      requests.push(body);
      sessionStorage.setItem('requests',JSON.stringify(requests));
      if(requests.length===2) throw Error('انقطع الاتصال أثناء تأكيد الجزء الثاني');
      const issued=body.part*2000;
      return {...body, count:body.quantity, issued, remaining:4000-issued, replayed:requests.length===3};
    };
  `,
  '@/hooks/useSSE':'export const useSSE=()=>{};',
  'next-auth/react':'export const useSession=()=>({data:{user:{id:"operator1"}}});',
  'next/link':"import React from 'react';export default function Link({children,href,...props}){return React.createElement('a',{href,...props},children)}",
  '@/hooks/useTheme':"export const useTheme=()=>({theme:'light',setTheme:()=>{},resolvedTheme:'light'});",
};
const bundle=await build({
  stdin:{contents:"import {createRoot} from 'react-dom/client';import Page from './src/app/admin/hotspot/voucher/page';createRoot(document.getElementById('root')).render(<Page/>);",resolveDir:frontend,loader:'tsx'},
  bundle:true,write:false,jsx:'automatic',platform:'browser',format:'iife',
  tsconfig:path.join(frontend,'tsconfig.json'),
  define:{'process.env.NODE_ENV':'"production"','process.env.NEXT_PUBLIC_API_URL':'""'},
  plugins:[{name:'fixture-apis',setup(b){
    b.onResolve({filter:/.*/},args=>Object.hasOwn(fixtures,args.path)?{path:args.path,namespace:'fixture'}:null);
    b.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:fixtures[args.path],loader:'js',resolveDir:frontend}));
  }}],
});
const dir=path.join(frontend,'.next/static/chunks');
const styles=(await readdir(dir,{recursive:true})).filter(p=>p.endsWith('.css'));
assert.ok(styles.length,'Build the frontend to generate CSS first.');
const css=(await Promise.all(styles.map(p=>readFile(path.join(dir,p),'utf8')))).join('\n');
const server=createServer((req,res)=>{
  if(req.url==='/bundle.js'){res.writeHead(200,{'content-type':'text/javascript'});return res.end(bundle.outputFiles[0].text);}
  if(req.url==='/style.css'){res.writeHead(200,{'content-type':'text/css'});return res.end(css);}
  res.writeHead(200,{'content-type':'text/html; charset=utf-8'});
  res.end('<!doctype html><html lang="ar" dir="rtl"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body><div id="root"></div><script src="/bundle.js"></script></body></html>');
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined});
try{
  for(const width of [393,1440]){
    const page=await browser.newPage({viewport:{width,height:900}});
    const errors=[];
    const pdf=[];
    if(width===393) await page.addInitScript(()=>{window.open=()=>null});
    await page.route('**/api/hotspot/voucher/issue/pdf',async route=>{
      pdf.push(route.request().postDataJSON());
      await route.fulfill({contentType:'application/pdf',body:'%PDF-1.4\n%%EOF'});
    });
    page.setDefaultTimeout(6000);
    page.on('pageerror',e=>errors.push(e.message));
    const base = 'http://127.0.0.1:' + server.address().port;
    await page.goto(base + '?denied');
    await page.getByText(/عرض الكروت يتطلب/).waitFor();
    await page.goto(base + '?view');
    await page.getByText(/إصدار الكروت يتطلب/).waitFor();
    assert.equal(await page.getByRole('button',{name:'إضافة مجموعة'}).count(),0);
    assert.equal(await page.getByRole('button',{name:'استيراد الكروت'}).count(),0);
    await page.goto(base);
    await page.getByRole('button',{name:'استيراد الكروت'}).click();
    const importer=page.getByRole('dialog');
    await importer.getByRole('combobox').first().selectOption('m07');
    if (width===393) {
      await importer.getByRole('button',{name:'لصق الكروت'}).click();
      await importer.locator('textarea').fill('00019\n00020');
    } else {
      await importer.locator('input[type=file]').setInputFiles({name:'cards.csv',mimeType:'text/csv',buffer:Buffer.from('00019\n00020')});
    }
    await importer.getByRole('button',{name:'معاينة الكروت'}).click();
    await importer.getByText('مراجعة الدفعة').waitFor();
    assert.equal(await importer.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
    assert.equal(await page.evaluate(()=>window.imported),undefined);
    assert.ok(!(await importer.innerText()).includes('00019'));
    await importer.getByRole('button',{name:'تعديل'}).click();
    await importer.getByRole('button',{name:'معاينة الكروت'}).click();
    await importer.getByRole('button',{name:'استيراد 2 كرت'}).click();
    await page.waitForFunction(()=>window.imported===1);
    await importer.waitFor({state:'hidden'});
    assert.equal(await page.evaluate(()=>Object.values(localStorage).some(value=>value.includes('00019'))),false);
    console.log('PASS: '+width+'px import review, edit and confirm.');
    await page.goto(base);
    await page.getByRole('button',{name:'إضافة مجموعة'}).click();
    const dialog=page.getByRole('dialog');
    await dialog.getByText(/خدمة الإصدار الحالية لا تفرض الربط/).waitFor();
    await dialog.getByRole('combobox').first().click();
    await page.getByRole('option',{name:/باقة تجريبية/}).click();
    await dialog.locator('input[max="25000"]').fill('4000');
    await dialog.locator('button[type=submit]').click();
    await page.getByText('انقطع الاتصال أثناء تأكيد الجزء الثاني').waitFor();
    assert.equal(pdf.length,0);
    await page.reload();
    await page.getByRole('button',{name:'استئناف الدفعة'}).click();
    await page.getByText('تم إنشاء الكروت بنجاح!').waitFor();
    const calls=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('requests')));
    await page.getByText('فتح PDF',{exact:true}).waitFor();
    assert.deepEqual(pdf,[{batchCode:calls[0].batchCode,profileId:'m07',totalQuantity:4000,templateId:null}]);
    await page.getByText('تجهيز PDF لنفس الكروت').click();
    await page.getByText('فتح PDF',{exact:true}).waitFor();
    assert.equal(pdf.length,2);
    assert.deepEqual({...pdf[0],reprint:true},pdf[1]);
    assert.equal(await page.evaluate(()=>JSON.parse(sessionStorage.getItem('requests')).length),3);
    assert.deepEqual(calls.map(c=>c.part),[1,2,2]);
    assert.ok(calls.every(c => !('lockMac' in c)));
    assert.deepEqual(calls[1],calls[2]);
    assert.equal(calls[0].batchCode,calls[2].batchCode);
    assert.equal(await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('voucher-issue-v1:')).length),0);
    await page.goto(base+'?access');
    await page.getByRole('button',{name:'إيقاف أو تعليق'}).first().click();
    const pause=page.getByRole('button',{name:'تأكيد تعليق وتجميد المدة'});
    assert.ok(await pause.isDisabled());
    await page.getByLabel('سبب الإجراء').fill('اختبار');
    await pause.click();
    await page.waitForFunction(()=>sessionStorage.getItem('access')!==null);
    await page.reload();
    await page.getByText('01:00:00',{exact:true}).filter({visible:true}).first().waitFor();
    await page.getByRole('button',{name:'إعادة التفعيل'}).first().click();
    await page.getByLabel('سبب الإجراء').fill('اختبار');
    await page.getByRole('button',{name:'تأكيد إعادة التفعيل'}).click();
    await page.waitForFunction(()=>JSON.parse(sessionStorage.getItem('access')).pauseRevision===2);
    assert.equal(await page.evaluate(()=>JSON.parse(sessionStorage.getItem('access')).pausedAt),null);
    console.log('PASS: '+width+'px required reason, stored frozen balance and resume.');
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('PASS: '+width+'px RTL, lost part 2 acknowledgement, refresh, identical retry, completion and local draft removal.');
  }
} finally {
  await browser.close();
  server.close();
}
