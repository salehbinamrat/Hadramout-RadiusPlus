// Run from the repository root with the same Chromium/esbuild tools as invoice-arabic-browser.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const { build } = require('esbuild');
const { chromium } = require('playwright');
const root = process.cwd() + '/frontend';
const { time } = require(root + '/src/locales/ar.json');

async function main() {
  const load = createRequire(root + '/package.json');
  const tailwind = load('@tailwindcss/postcss');
  const postcss = load(load.resolve('postcss', { paths: [load.resolve('@tailwindcss/postcss')] }));
  const from = root + '/src/app/globals.css';
  const styles = (await postcss([tailwind({base:root})]).process(readFileSync(from,'utf8'), {from})).css
    .replaceAll(/url\("\.\/fonts\/([^"]+)"\)/g, (_,font) =>
      'url("data:font/ttf;base64,' + readFileSync(root + '/src/app/fonts/' + font).toString('base64') + '")');
  const mocks = {
    'next-auth/react': 'export const useSession=()=>({data:{user:{name:"lab"}}})',
    '@/lib/api/client': 'export const apiCall=(p,o)=>window.request(p,o),apiAdmin=apiCall,buildUrl=p=>p',
    '@/lib/api': 'export const apiAdmin=(p,o)=>window.request(p,o),buildUrl=p=>p',
    '@/hooks/usePermissions': 'export const usePermissions=()=>({hasPermission:()=>true})',
    '@/lib/sweetalert': 'export const showSuccess=()=>{},showError=()=>{},showConfirm=async()=>false',
  };
  const bundle = await build({
    stdin: { resolveDir: root, loader: 'tsx', contents: `
      import {createRoot} from 'react-dom/client';
      import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
      import Ledger from './src/app/admin/keuangan/page';
      import {InvoiceCsvDownload} from './src/app/admin/invoices/InvoiceCsvDownload';
      import {useState} from 'react';
      import {useApiQuery} from './src/lib/api/hooks';
      function Search() {
        const [value,setValue]=useState(0);
        const query=useApiQuery('/api/search',{params:{value}});
        return <button onClick={()=>setValue(v=>v+1)}>{query.isError?'failed':query.data?.value ?? 'pending'}</button>;
      }
      import Payroll from './src/app/admin/kepegawaian/gaji/page';
      const client=new QueryClient({defaultOptions:{queries:{retry:false,refetchOnWindowFocus:false}}});
      createRoot(document.getElementById('app')).render(
        <QueryClientProvider client={client}>{window.scenario==='csv'?<InvoiceCsvDownload query="format=csv-part"/>:
          window.scenario==='cancel'?<Search/>:window.scenario==='payroll'?<Payroll/>:<Ledger/>}</QueryClientProvider>
      );
    ` },
    absWorkingDir: root, bundle: true, write: false, jsx: 'automatic', alias: { '@': root + '/src' },
    platform: 'browser', format: 'iife', define: {'process.env':'{}','process.env.NODE_ENV':'"production"'},
    plugins: [{ name:'synthetic-api', setup(b) {
      b.onResolve({filter:/.*/}, ({path,importer}) => {
        if (path==='./client' && importer.endsWith('installers.ts')) path='@/lib/api/client';
        if (Object.hasOwn(mocks,path)) return {path,namespace:'lab'};
      });
      b.onLoad({filter:/.*/,namespace:'lab'}, ({path})=>({contents:mocks[path],resolveDir:root}));
    }}],
  });
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined});
  const failures = [];
  try {
    for (const scenario of ['selection','late','retry','failed','month','payroll','cancel','csv','touch']) {
      const page = await browser.newPage({viewport:{width:390,height:870},timezoneId:'Asia/Aden'});
      try {
        page.on('pageerror',e=>console.error('browser',e.message.slice(0,160)));
        page.setDefaultTimeout(5000);
        await page.route('**/*', route => route.request().url()==='http://127.0.0.1/'
          ? route.fulfill({contentType:'text/html',body:'<!doctype html><html dir="rtl" lang="ar"><div id="app"></div></html>'}) : route.abort());
        await page.goto('http://127.0.0.1/');
        await page.clock.setFixedTime(new Date('2026-12-31T22:30:00Z'));
        await page.evaluate(name => {
          window.scenario=name;
          localStorage.setItem('keuangan.groupByInstaller','0');
          window.log=[];
          window.request=async (url, options)=>{
            const method=options?.method ?? 'GET';
            log.push(method+' '+url);
            if (scenario==='cancel') {
              const value=Number(new URL(url,location.href).searchParams.get('value'));
              if (value===10) return {value};
              return new Promise((_,reject)=>options.signal.addEventListener('abort',()=>{
                log.push('ABORT '+value);
                reject(options.signal.reason);
              },{once:true}));
            }
            if (scenario==='csv') {
              const params=new URL(url,location.href).searchParams;
              const part={snapshot:'2026-12-01T00:00:00.000Z',total:2,totalAmount:300,count:1};
              if (!params.has('after')) return {...part,amount:100,csv:'first,100\r\n',next:'cursor'};
              if (params.get('after')!=='cursor'||params.get('snapshot')!==part.snapshot) throw Error('cursor');
              if (!window.recover) throw Error('offline');
              if (window.hold) return new Promise((_,reject)=>options.signal.addEventListener('abort',()=>{
                log.push('cancelled');reject(options.signal.reason);
              }));
              return {...part,amount:200,csv:'second,200\r\n',next:null};
            }
            if (url.startsWith('/api/admin/payroll')) return {periods:[],profiles:[],success:true};
            if (!url.startsWith('/api/keuangan/transactions')) return {categories:[],installers:[]};
            const params=new URL(url,location.href).searchParams;
            const n=Number(params.get('page')||1);
            const filter=!!params.get('search');
            if (scenario==='failed' || (scenario==='retry' && n===2 && !window.recover)) throw Error('offline');
            if (scenario==='late' && n===2) await new Promise(r=>window.release=r);
            const transactions=Array.from({length:filter?1:50},(_,i)=>({
              id:filter?'new':n+'-'+i, description:filter?'نتيجة البحث':'row-'+n+'-'+i,
              categoryId:'x',category:{name:'اشتراك'},amount:100,type:'INCOME',date:'2026-12-01T12:00:00Z'
            }));
            return {success:true,transactions,total:filter?1:150,
              stats:{totalIncome:100,totalExpense:0,balance:100,incomeCount:1,expenseCount:0}};
          };
        },scenario);
        await page.addScriptTag({content:bundle.outputFiles[0].text});
        if(scenario==='touch'){
          await page.addStyleTag({content:styles});
          await page.evaluate(()=>document.fonts.ready);
          const box=page.getByRole('checkbox',{name:/اختيار حركة .*رقم 1-0$/});
          await box.focus();
          await page.keyboard.press('Space');
          await page.getByRole('button',{name:/حذف المحدد/}).waitFor();
          for(const width of [360,390,768,1280,1440]) for(const dark of [false,true]) for(const scale of [1,2]){
            await page.setViewportSize({width:width/scale,height:900});
            const checks=await page.evaluate(d=>{
              document.documentElement.classList.toggle('dark',d);
              const actions=[...document.querySelectorAll('button')].filter(b=>b.offsetWidth &&
                ((b.getAttribute('aria-label')||'').includes('حركة رقم') || b.innerText.includes('حذف')));
              return {overflow:document.documentElement.scrollWidth-innerWidth,
                targets:actions.length>=3 && actions.every(b=>b.offsetWidth>=44 && b.offsetHeight>=44)};
            },dark);
            assert.deepEqual(checks,{overflow:0,targets:true},JSON.stringify({width,dark,scale,checks}));
          }
        } else if(scenario==='cancel'){
          for(let i=0;i<10;i++){
            await page.waitForFunction(n=>log.includes('GET /api/search?value='+n),i);
            await page.getByRole('button').click();
          }
          await page.getByRole('button',{name:'10'}).waitFor();
          assert.equal(await page.evaluate(()=>log.filter(x=>x.startsWith('ABORT')).length),10);
        } else if(scenario==='csv'){
          const download=page.getByRole('button',{name:'تصدير CSV مجزّأ'});
          await download.click();
          const resume=page.getByRole('button',{name:'استئناف CSV'});
          await resume.waitFor();
          await page.evaluate(()=>window.recover=true);
          const file=page.waitForEvent('download');
          await resume.click();
          assert.equal(readFileSync(await (await file).path(),'utf8'),'\ufefffirst,100\r\nsecond,200\r\n');
          assert.equal(await page.evaluate(()=>log.filter(u=>u.includes('after=cursor')).length),2);
          await page.evaluate(()=>window.hold=true);
          await download.click();
          await page.waitForFunction(()=>log.filter(u=>u.includes('after=cursor')).length===3);
          await page.getByRole('button',{name:'إلغاء'}).click();
          await page.waitForFunction(()=>log.includes('cancelled'));
          assert.equal(await resume.count(),0);
        } else if(scenario==='payroll'){
          await page.getByRole('button',{name:'إنشاء فترة',exact:true}).click();
          await page.waitForFunction(()=>log.filter(s=>s==='GET /api/admin/payroll/periods').length>=2);
        } else if(scenario==='failed'){
          await page.getByRole('alert').first().waitFor();
          assert.doesNotMatch(await page.locator('body').innerText(),/لا توجد بيانات|0 ر\.ي/);
        } else {
          await page.getByText('row-1-0',{exact:true}).first().waitFor();
          if(scenario==='month'){
            await page.getByText(time.thisMonth,{exact:true}).first().click();
            await page.waitForFunction(()=>log.some(u=>u.includes('startDate=')));
            assert.match((await page.evaluate(()=>log.filter(u=>u.includes('startDate=')))).at(-1),/startDate=2027-01-01.*endDate=2027-01-31/);
          }
          if(scenario==='selection') await page.getByText('تحديد الكل',{exact:true}).first().click();
          if(['late','retry'].includes(scenario)){
            await page.evaluate(()=>window.scrollTo(0,document.body.scrollHeight));
            await page.waitForFunction(()=>log.some(u=>u.includes('page=2')));
            await page.evaluate(()=>window.scrollTo(0,0));
          }
          if(['selection','late'].includes(scenario)){
            await page.locator('input[placeholder]').first().fill('abc');
            await page.getByText('نتيجة البحث',{exact:true}).first().waitFor();
            if(scenario==='late') await page.evaluate(()=>window.release());
            await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
            assert.doesNotMatch(await page.locator('body').innerText(),/حذف المحدد|row-2-/);
          }
          if(scenario==='retry'){
            await page.evaluate(()=>window.recover=true);
            await page.getByRole('button',{name:'إعادة تحميل الصفحة التالية'}).click();
            await page.getByText('row-2-0',{exact:true}).first().waitFor();
            const calls=await page.evaluate(()=>log.filter(u=>u.includes('page=2')||u.includes('page=3')));
            assert.ok(calls.length>=2 && calls[1].includes('page=2'));
          }
        }
        assert.ok(await page.evaluate(()=>log.every(x=>!x.startsWith('DELETE '))));
        console.log('PASS',scenario);
      } catch(e) { failures.push(scenario);console.error('FAIL',scenario,e.message.slice(0,140)); }
      finally { await page.close(); }
    }
  } finally { await browser.close(); }
  assert.deepEqual(failures,[]);
}
main().catch(e=>{console.error(e);process.exitCode=1});
