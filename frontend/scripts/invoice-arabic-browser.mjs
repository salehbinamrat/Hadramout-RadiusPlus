import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {readFile,readdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const root=process.argv[2],frontend=path.join(root,'frontend');
const tmp=path.dirname(fileURLToPath(import.meta.url));
const ar=JSON.parse(await readFile(path.join(frontend,'src/locales/ar.json'),'utf8'));
const fixtures={
 '@/lib/api/hooks':`import {useState} from 'react';
 const item={id:'ci-invoice',invoiceNumber:'CI-INVOICE-001',userId:'u',customerName:'مشترك تجريبي',customerPhone:'000',customerEmail:null,customerUsername:'fixture',amount:250,status:'PENDING',dueDate:'2026-12-15T00:00:00Z',paidAt:null,paymentToken:null,paymentLink:null,createdAt:'2026-12-01T00:00:00Z',user:{customerId:'0001',name:'مشترك تجريبي',phone:'000',email:null,username:'fixture',profile:{name:'باقة تجريبية'},area:null,installer:null}};
 const stats={total:1,unpaid:1,paid:0,pending:1,overdue:0,totalUnpaidAmount:250,totalPaidAmount:0};
 export function useApiQuery(p){const [mode,setMode]=useState(new URLSearchParams(location.search).get('state')||'ready');
 if(p!=='/api/invoices')return {data:{installers:[]},isLoading:false,isError:false};
 return {isLoading:mode==='loading',isError:mode==='error',data:mode==='error'||mode==='loading'?undefined:{invoices:mode==='empty'?[]:[item],total:mode==='empty'?0:1,totalPages:1,stats:mode==='empty'?{...stats,total:0,unpaid:0,pending:0,totalUnpaidAmount:0}:stats},refetch:async()=>setMode('ready')};}
 export function useApiMutation(){return {isPending:false,mutateAsync:async()=>{throw new Error('fixture mutation disabled')}};}
 export function useQueryClient(){return {invalidateQueries:()=>{}};}
 export function buildQueryKey(p,params){return [p,params];}`,
 '@/lib/api':"export const invoiceApi={},pppoeApi={};export const apiAdmin=async()=>{throw new Error('fixture API disabled')};export const buildUrl=p=>p;",
 '@/lib/sweetalert':"export const showSuccess=async()=>{},showError=async()=>{},showConfirm=async()=>false,showToast=()=>{};",
 'next/link':"import React from 'react';export default function Link({children,href,...props}){return React.createElement('a',{href,...props},children)}",
 '@/hooks/useTheme':"export const useTheme=()=>({theme:'light',setTheme:()=>{},resolvedTheme:'light'});"
};
const bundle=await build({stdin:{contents:"import React from 'react';import {createRoot} from 'react-dom/client';import Page from './src/app/admin/invoices/page';createRoot(document.getElementById('root')).render(<Page/>);",resolveDir:frontend,loader:'tsx'},bundle:true,write:false,jsx:'automatic',platform:'browser',format:'iife',tsconfig:path.join(frontend,'tsconfig.json'),nodePaths:[path.join(frontend,'node_modules'),path.join(tmp,'node_modules')],define:{'process.env.NODE_ENV':'"production"','process.env.NEXT_PUBLIC_TIMEZONE':'"Asia/Jakarta"','process.env.NEXT_PUBLIC_API_URL':'""'},plugins:[{name:'fixture-apis',setup(b){b.onResolve({filter:/^(?:@\/lib\/api(?:\/hooks)?|@\/lib\/sweetalert|next\/link|@\/hooks\/useTheme)$/},args=>({path:args.path,namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:fixtures[args.path],loader:'js',resolveDir:frontend}));}}]});
const chunkDir=path.join(frontend,'.next/static/chunks');
const styles=(await readdir(chunkDir,{recursive:true})).filter(p=>p.endsWith('.css'));
assert.ok(styles.length,'production CSS must exist');
const css=(await Promise.all(styles.map(p=>readFile(path.join(chunkDir,p),'utf8')))).join('\n');
const server=createServer((req,res)=>{if(req.url==='/bundle.js'){res.writeHead(200,{'content-type':'text/javascript'});return res.end(bundle.outputFiles[0].text);}
 if(req.url==='/style.css'){res.writeHead(200,{'content-type':'text/css'});return res.end(css);}
 res.writeHead(200,{'content-type':'text/html; charset=utf-8'});res.end('<!doctype html><html lang="ar"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body><div id="root"></div><script src="/bundle.js"></script></body></html>');});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined});
try{
 for(const width of [393,1440]){
  const page=await browser.newPage({viewport:{width,height:900}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base+'/?state=error');
  await page.getByRole('alert').getByText('تعذر تحميل الفواتير',{exact:true}).waitFor();
  await page.getByRole('button',{name:'إعادة المحاولة'}).click();
  await page.getByRole('heading',{name:ar.invoices.title,exact:true}).waitFor();
  const previous=page.getByRole('button',{name:'الشهر السابق'}),next=page.getByRole('button',{name:'الشهر التالي'});
  await previous.waitFor();
  assert.equal(await previous.evaluate(e=>getComputedStyle(e).direction),'rtl');
  assert.ok((await previous.boundingBox()).x>(await next.boundingBox()).x,'previous month is on right in RTL');
  await previous.click();
  assert.match(await page.getByTitle('عرض جميع الأشهر').textContent(),/[؀-ۿ]+/);
  await page.getByRole('combobox',{name:'تصفية حسب فني التركيب'}).selectOption('none');
  await page.getByText('CI-INVOICE-001',{exact:true}).filter({visible:true}).waitFor();
  assert.ok(await page.locator('body').evaluate(el=>el.scrollWidth<=innerWidth+1),'page must not overflow viewport');
  await page.goto(base+'/?state=empty');
  await page.getByText(ar.common.noData,{exact:true}).filter({visible:true}).waitFor();
  await page.goto(base+'/?state=loading');
  await page.getByRole('status').waitFor({state:'attached'});
  assert.deepEqual(errors,[]);
  await page.close();
 }
 console.log('PASS: actual invoice page with fixture API: 393 and 1440 RTL, month controls, installer filter, loading, empty, error/retry.');
}finally{await browser.close();await new Promise(r=>server.close(r));}
