// Run from project root after a frontend build. Set CHROMIUM_PATH if needed.
// B02_FIXTURES can point to the MariaDB responses from backend/tests/payment-receipts.lab.cjs.
// M09_FIXTURES can point to the synthetic voucher files from backend/tests/voucher-export.lab.cjs.
// To test a live local report route use REPORT_ORIGIN, REPORT_MONTH, REPORT_N, REPORT_AMOUNT.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {readFile,readdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import path from 'node:path';

const frontend = path.resolve(process.argv[2] || '.', 'frontend');
const XLSX = createRequire(path.join(frontend,'package.json'))('xlsx');
const { B02_FIXTURES, REPORT_ORIGIN, REPORT_MONTH, REPORT_N, REPORT_AMOUNT, M09_FIXTURES } = process.env;
const live = REPORT_ORIGIN && new URL(REPORT_ORIGIN);
if (live) {
  assert.equal(live.hostname, '127.0.0.1');
  assert.match(REPORT_MONTH,/^\d{4}-\d{2}$/);
  assert.ok(+REPORT_N > 0 && Number.isFinite(+REPORT_AMOUNT));
}
const stock = M09_FIXTURES && JSON.parse(await readFile(path.join(M09_FIXTURES,'voucher.json'),'utf8'));
const receiptDays = new Map();
if (B02_FIXTURES) {
  for (const day of ['2026-02-10', '2026-04-01']) {
    receiptDays.set(day, JSON.parse(await readFile(path.join(B02_FIXTURES, day + '.json'), 'utf8')));
  }
}
const fixtures={
  '@/app/admin/admin-context':"export const useAdminPermissions=()=>['vouchers.view','vouchers.generate','hotspot.view'];",
  '@/lib/api/hooks':`
    import {useState} from 'react';
    const filters=${JSON.stringify(stock?.filters || {})};
    export function useApiQuery(p) {
      const [revision,setRevision]=useState(${JSON.stringify(stock?.snapshot || '')});
      if(p==='/api/hotspot/voucher') window.replaceRevision=setRevision;
      const data=p==='/api/hotspot/profiles' ? {profiles:[{id:filters.profileId,name:'باقة تجريبية',sellingPrice:900}]} :
        p==='/api/pppoe/installers'?{installers:[{id:'tech',name:'Tech-01',isActive:true}]} :
        p==='/api/network/routers'?{routers:[{id:filters.routerId,name:'Site'}]} :
        p==='/api/hotspot/agents'?{agents:[{id:filters.agentId,name:'Agent'}]} :
        p==='/api/hotspot/voucher'?{total:2,snapshot:revision,batches:[filters.batchCode],vouchers:[],totalPages:1} :
        p==='/api/voucher-templates'?[] : {};
      return {isLoading:false, data, refetch:async()=>{window.refreshes=(window.refreshes||0)+1;}};
    }
    export const useQueryClient=()=>({invalidateQueries:()=>{}});
  `,
  '@/hooks/useSSE':'export const useSSE=()=>{};',
  'next-auth/react':'export const useSession=()=>({data:{user:{id:"operator1"}}});',
  'next/link':"import React from 'react';export default function Link({children,href,...props}){return React.createElement('a',{href,...props},children)}",
  '@/hooks/useTheme':"export const useTheme=()=>({theme:'light',setTheme:()=>{},resolvedTheme:'light'});",
};
const bundle=await build({
  stdin:{contents:"import {createRoot} from 'react-dom/client';import {registerGlobalToast} from './src/lib/sweetalert';window.messages=[];registerGlobalToast(m=>window.messages.push(m));import Vouchers from './src/app/admin/hotspot/voucher/page';import Reports from './src/app/admin/laporan/page';const Page=location.pathname==='/vouchers'?Vouchers:Reports;createRoot(document.getElementById('root')).render(<Page/>);",resolveDir:frontend,loader:'tsx'},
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
const font=await readFile(path.join(frontend,'public/fonts/Cairo-Regular.ttf'));
const calls=[];
let mode='';
const server=createServer(async(req,res)=>{
  const url=new URL(req.url, 'http://127.0.0.1');
  const params=Object.fromEntries(url.searchParams);
  if(req.url==='/bundle.js'){res.writeHead(200,{'content-type':'text/javascript'});return res.end(bundle.outputFiles[0].text);}
  if(req.url==='/style.css'){res.writeHead(200,{'content-type':'text/css'});return res.end(css);}
  if(req.url==='/fonts/Cairo-Regular.ttf'){res.writeHead(200,{'content-type':'font/ttf'});return res.end(font);}
  if(url.pathname==='/api/admin/laporan'){
    calls.push(params);
    if(live){
      const response=await fetch(new URL(req.url,live));
      const body=await response.text();
      if(!response.ok) console.error(response.status,body.slice(0,180));
      res.writeHead(response.status,{'content-type':'application/json'});
      return res.end(body);
    }
    res.writeHead(200,{'content-type':'application/json'});
    return res.end(JSON.stringify(await fixturePage(params)));
  }
  if(url.pathname==='/api/hotspot/voucher/export'){
    calls.push(params);
    if(mode==='sameCount' || params.snapshot!==stock.snapshot){
      res.writeHead(409,{'content-type':'application/json'});
      return res.end(JSON.stringify(stock.conflictBody));
    }
    if(params.format==='pdf'){
      res.writeHead(200,{'content-type':'application/json'});
      return res.end(JSON.stringify({pdfData:stock.pdfData}));
    }
    res.writeHead(200,{'content-type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
    return res.end(await readFile(path.join(M09_FIXTURES,'voucher.xlsx')));
  }
  res.writeHead(200,{'content-type':'text/html; charset=utf-8'});
  res.end('<!doctype html><html lang="ar" dir="rtl"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body><div id="root"></div><script src="/bundle.js"></script></body></html>');
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined});
const base='http://127.0.0.1:'+server.address().port;
const button=(page,name)=>page.getByRole('button',{name,exact:true});
const download=async(page,name)=>{
  const [file]=await Promise.all([page.waitForEvent('download'),button(page,name).click()]);
  assert.equal(await file.failure(),null);
  return file;
};
const dates=async(page,month)=>{
  const lastDay=new Date(Date.parse(month+'-01T00:00:00Z'));
  lastDay.setUTCMonth(lastDay.getUTCMonth()+1,0);
  const fields=page.locator('input[type=date]');
  await fields.first().fill(month+'-01');
  await fields.last().fill(lastDay.toISOString().slice(0,10));
};
const assertFits=async(page)=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'horizontal page overflow');
async function testLive(page){
  await dates(page,REPORT_MONTH);
  await button(page,'عرض البيانات').click();
  await page.locator('tbody tr').first().waitFor();
  assert.equal(await page.locator('tbody tr').count(),Math.min(100,+REPORT_N));
  await page.getByText(Number(REPORT_AMOUNT).toLocaleString('en-US'),{exact:true}).first().waitFor();
  const file=await download(page,'تصدير Excel');
  const wb=XLSX.readFile(await file.path());
  const rows=XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]);
  assert.equal(rows.length,+REPORT_N);
  assert.equal(rows.reduce((sum,row)=>sum+row['المبلغ'],0),+REPORT_AMOUNT);
  assert.equal(calls.length,1+Math.ceil(+REPORT_N/1000));
  assert.ok(calls.slice(1).every((q,i)=>q.snapshot && q.snapshot===calls[1].snapshot && +q.page===i+1 && +q.limit===1000));
  await assertFits(page);
  console.log('PASS M09 integrated report',REPORT_MONTH,'screen amount = Excel sum = SQL sum',REPORT_AMOUNT,'rows',rows.length,'export pages',calls.length-1);
}
try{
  for(const width of live?[1440]:[393,1440]){
    const page=await browser.newPage({viewport:{width,height:900}});
    const errors=[];
    page.setDefaultTimeout(live?90000:12000);
    page.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
    await page.goto(base);
    if(live) await testLive(page);
    else {
      await testFixtures(page,width);
      if (receiptDays.size) await testReceipts(page,width);
    }
    assert.deepEqual(errors,[]);
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}

function fixturePage(params){
  const {dateFrom,type}=params;
  const page=+params.page,limit=+params.limit;
  if (type === 'payment' && receiptDays.has(dateFrom)) {
    const fixture = receiptDays.get(dateFrom);
    return params.snapshot ? fixture.pages[page] : fixture.preview;
  }
  const jan=dateFrom.startsWith('2026-01');
  const total=mode==='empty'?0:1001;
  const offset=(page-1)*limit;
  const rows=Array.from({length:Math.min(limit,total-offset)},(_,i)=>({
    'رقم الفاتورة':(jan?'JAN':'FEB')+'-'+String(i+offset+1).padStart(4,'0'),
    'المشترك':'اختبار', 'المبلغ':250, 'المبلغ (ر.ي)':'250 ر.ي', Status:'PAID',
  }));
  const summary={total,paid:total,pending:0,overdue:0,paidAmount:total*250,pendingAmount:0,overdueAmount:0,totalAmount:total*250};
  const meta={page,limit,total,totalPages:Math.ceil(total/limit),hasMore:offset+limit<total,
    truncated:mode==='truncated',snapshot:mode==='stale'?'newer':dateFrom+'-fixed'};
  if(mode==='partial') rows.pop();
  return {success:true,type,rows,summary,meta};
}
function pdfText(file) {
  return execFileSync('pdftotext',['-layout',file,'-'],{encoding:'utf8',maxBuffer:4e6})
    .normalize('NFKC').replace(/[\u200e\u200f\u202a-\u202e]/g,'');
}
async function testReceipts(page,width) {
  await page.goto(base);
  await button(page,'المدفوعات').click();
  for (const [day, {preview}] of receiptDays) {
    for (const input of await page.locator('input[type=date]').all()) await input.fill(day);
    await button(page,'عرض البيانات').click();
    await page.getByText('قبض خارجي',{exact:true}).waitFor();
    await page.getByText('تسوية داخلية',{exact:true}).waitFor();
    const figures = [['المقبوض الخارجي',3000],['التسويات الداخلية',3000],['إجمالي التسويات',6000]];
    for (const [name,value] of figures) {
      const card = page.getByText(name+' · ر.ي',{exact:true}).locator('../..');
      assert.equal(await card.locator('p').innerText(),value.toLocaleString('en-US'));
    }
    await assertFits(page);
    const file=await download(page,'تصدير Excel');
    const wb=XLSX.readFile(await file.path());
    const fields=Object.fromEntries(XLSX.utils.sheet_to_json(wb.Sheets['نطاق التقرير'],{header:1}));
    for (const [name,value] of figures) assert.equal(fields[name+' (ر.ي)'],value);
    const rows=XLSX.utils.sheet_to_json(wb.Sheets['البيانات']);
    assert.equal(rows.length,2);
    assert.equal(rows.reduce((sum,row)=>sum+row['المقبوض الخارجي'],0),3000);
    const pdf=await download(page,'تصدير PDF');
    const text=pdfText(await pdf.path());
    assert.match(text,/3000/);
    assert.match(text,/6000/);
    assert.match(text,/المقبوض/);
    assert.match(text,/التسويات/);
    assert.ok(calls.slice(-2).every(q=>q.snapshot === preview.meta.snapshot && q.dateFrom===day &&
      q.dateTo===day && q.status==='completed' && q.type==='payment' && +q.limit===1000));
    console.log('PASS ب02',width+'px',day,'screen = Excel = PDF, external 3000 and settled 6000');
  }
}

async function testFixtures(page,width){
  // Simulate a transport that delivers late responses even when the request was cancelled.
  await page.addInitScript(()=>{
    const fetchRequest=window.fetch;
    window.fetch=async(url,options)=>{
      if(!window.holdNext || !String(url).startsWith('/api/')) return fetchRequest(url,options);
      window.holdNext=false;
      const response=await fetchRequest(url,{...options,signal:undefined});
      await new Promise(r=>{window.release=r;});
      window.release=null;
      return response;
    };
  });
  await page.reload();
  const hold=async(name)=>{
    await page.evaluate(()=>{window.holdNext=true;});
    await button(page,name).click();
    await page.waitForFunction(()=>!!window.release);
  };
  const release=async()=>{
    await page.evaluate(()=>window.release());
    await page.waitForTimeout(100);
  };
  const downloads=[];
  page.on('download',file=>downloads.push(file.suggestedFilename()));
  const excel=button(page,'تصدير Excel');
  await dates(page,'2026-01');
  await hold('عرض البيانات');
  await dates(page,'2026-02');
  assert.equal(await excel.count(),0);
  await page.locator('#laporan-installer').selectOption('tech');
  await page.locator('select:not(#laporan-installer)').selectOption('PAID');
  await button(page,'عرض البيانات').click();
  await page.getByText('FEB-0001').waitFor();
  await release();
  assert.equal(await page.getByText('JAN-0001').count(),0);
  assert.equal(await page.locator('tbody tr').count(),100);
  await assertFits(page);
  await button(page,'التالي').click();
  await page.getByText('FEB-0101').waitFor();
  assert.equal(calls.at(-1).snapshot,'2026-02-01-fixed');
  await hold('تصدير Excel');
  await page.locator('select:not(#laporan-installer)').selectOption('PENDING');
  await release();
  assert.equal(await excel.count(),0);
  assert.equal(downloads.length,0);
  await page.locator('select:not(#laporan-installer)').selectOption('PAID');
  await button(page,'عرض البيانات').click();
  await page.getByText('FEB-0001').waitFor();
  const workbook=await download(page,'تصدير Excel');
  assert.match(workbook.suggestedFilename(),/Tech-01_2026-02-01_2026-02-28/);
  const wb=XLSX.readFile(await workbook.path());
  const rows=XLSX.utils.sheet_to_json(wb.Sheets['البيانات']);
  const info=XLSX.utils.sheet_to_json(wb.Sheets['نطاق التقرير'],{header:1});
  assert.equal(rows.length,1001);
  assert.ok(rows.every((r,i)=>r['رقم الفاتورة']==='FEB-'+String(i+1).padStart(4,'0')&&r['المبلغ']===250));
  for(const value of ['2026-02-01','2026-02-28','مدفوعة','Tech-01',250250]) assert.ok(info.some(r=>r[1]===value));
  const pdf=await download(page,'تصدير PDF');
  assert.match(pdf.suggestedFilename(),/Tech-01_2026-02-01_2026-02-28/);
  const text=pdfText(await pdf.path());
  assert.ok(!text.includes('JAN-'));
  assert.equal(text.match(/FEB-\d{4}/g)?.length,1001);
  assert.match(text,/FEB-1001/);
  assert.match(text,/2026-02-28/);
  assert.match(text,/Tech-01/);
  assert.match(text,/250250/);
  assert.match(text,/الفواتير/);
  assert.match(text,/اختبار/);
  const requestPages=calls.slice(-4);
  assert.deepEqual(requestPages.map(q=>+q.page),[1,2,1,2]);
  assert.ok(requestPages.every(q=>q.type==='invoice' && q.dateFrom==='2026-02-01' && q.dateTo==='2026-02-28' &&
    q.installerId==='tech' && q.status==='PAID' && +q.limit===1000 && q.snapshot==='2026-02-01-fixed'));
  for(const next of ['stale','partial','truncated']){
    mode=next;
    await excel.click();
    await page.getByRole('alert').waitFor();
    assert.equal(await excel.count(),0);
    assert.equal(downloads.length,2);
    mode='';
    await button(page,'عرض البيانات').click();
    await page.getByText('FEB-0001').waitFor();
  }
  mode='empty';
  await button(page,'عرض البيانات').click();
  await page.getByText('لا توجد بيانات مطابقة للتصفية المحددة').waitFor();
  assert.equal(await excel.count(),0);
  mode='';
  console.log('PASS M09 '+width+'px RTL: late Jan result ignored, February frozen, pagination and export cancellation, 1001 invoice rows in parsed XLSX and PDF, stale/partial/truncated/empty blocked.');
  if(!stock) return;
  await page.goto(base+'/vouchers');
  const createdOn=page.getByLabel('تاريخ الإنشاء', {exact:true});
  await createdOn.fill('2028-02-28');
  await page.getByRole('button',{name:'مسح تاريخ الإنشاء'}).click();
  assert.equal(await createdOn.inputValue(),'');
  await createdOn.fill(stock.filters.createdOn);
  for(const key of ['routerId','agentId','profileId','batchCode','status']){
    const value=stock.filters[key];
    await page.locator('select:has(option[value="'+value+'"])').first().selectOption(value);
  }
  const search=page.locator('input[placeholder][type=text]').first();
  await search.fill(stock.filters.search);
  assert.ok(await button(page,'PDF').isDisabled());
  await hold('PDF');
  await search.fill('cancelled');
  await release();
  assert.equal(downloads.length,2);
  await search.fill(stock.filters.search);
  const xls=await download(page,'Excel');
  const data=XLSX.readFile(await xls.path());
  const cards=XLSX.utils.sheet_to_json(data.Sheets['الكروت']);
  assert.deepEqual(cards.map(row=>row['الكرت']).sort(),[stock.codes[0],stock.codes[6]]);
  const list=await download(page,'PDF');
  if(process.env.M09_PREVIEW) await list.saveAs(process.env.M09_PREVIEW);
  const printed=pdfText(await list.path());
  assert.match(printed,/حضرموت/);
  for(const code of [stock.codes[0],stock.codes[6]]) assert.ok(printed.includes(code));
  assert.ok(!printed.includes(stock.codes[1]));
  for(const value of Object.values(stock.filters)) assert.ok(printed.includes(value),value);
  for(const format of ['excel','pdf']){
    const params=calls.findLast(p=>p.format===format);
    assert.deepEqual(params,{format,expectedTotal:'2',snapshot:stock.snapshot,...stock.filters});
  }
  await assertFits(page);
  await hold('Excel');
  await page.evaluate(()=>window.replaceRevision('same-count-new-stock'));
  await page.waitForFunction(()=>document.querySelector('button[aria-busy=true]')===null);
  await release();
  assert.equal(downloads.length,4);
  await page.evaluate(token=>window.replaceRevision(token),stock.snapshot);
  mode='sameCount';
  const previous=await page.evaluate(()=>window.refreshes||0);
  for(const exportName of ['PDF','Excel']){
    await page.evaluate(()=>{window.messages=[];});
    await button(page,exportName).click();
    await page.waitForFunction(message=>window.messages.some(m=>m.type==='error' && m.description===message),stock.conflictBody.error);
    assert.equal(downloads.length,4);
  }
  assert.equal(await page.evaluate(()=>window.refreshes),previous+2);
  mode='';
  console.log('PASS M09 '+width+'px RTL: same-count 409 prevented both downloads, seven voucher filters, debouncing and cancellation, real MariaDB outputs from both formats verified after download.');
}
