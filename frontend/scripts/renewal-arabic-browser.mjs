// Use compiled frontend CSS with the actual customer renewal component and fixture HTTP state.
// From repository root: node frontend/scripts/renewal-arabic-browser.mjs "$PWD"
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

const frontend = path.join(process.argv[2], 'frontend');
const mocks = {
  'next/navigation': 'export const useRouter = () => ({push: path => window.dest = path});',
  '@/lib/api/hooks': `
    import { useState } from 'react';
    export const useQueryClient = () => ({invalidateQueries(){}});
    export const buildQueryKey = key => [key];
    const quote = {
      profileId:'weekly', name:'باقة الأسبوع', price:5000, discount:500, taxRate:0, taxAmount:0,
      amount:4500, validityLabel:'7 أيام', quoteVersion:'version-1', downloadSpeed:10, uploadSpeed:1,
      expiredAt:'2097-11-03T09:00:00.000Z',newExpiredDate:'2097-11-10T09:00:00.000Z',
    };
    const invoice = {
      id:'i-02',invoiceNumber:'OPEN-900',amount:4500,dueDate:'2097-11-03T20:59:59.999Z',
    };
    export function useApiQuery(url) {
      const [state, setState] = useState(location.search);
      if (url === '/api/customer/me') return {data:{user:{id:'1',username:'fixture',expiredAt:quote.expiredAt,profile:{name:quote.name,price:9000}}}};
      if (url !== '/api/customer/renewal') return {data:{}};
      const blocked = {success:true,canRenew:false,reason:'لديك فاتورة مفتوحة.',invoice,quote:null};
      return {
        data: state === '?blocked' ? blocked : state === '?missing' ? {...blocked,invoice:null,reason:'سعر الاشتراك غير مثبت.'}
          : {success:true,canRenew:true,quote},
        error:state === '?error' ? new Error('fixture error with stale data') : null,
        refetch:async () => setState(window.submitted?'?blocked':'?ok'),
      };
    }
  `,
  '@/lib/api': `
    export async function apiCustomer(url, options) {
      if (url!=='/api/customer/renewal'||options.method!=='POST') throw Error('unexpected fixture request');
      window.submitted = JSON.parse(options.body);
      if (location.search === '?lost') throw Error('response lost');
      return {success:true,invoice:{invoiceNumber:'OPEN-900',amount:4500,newExpiredDate:'2097-11-10T09:00:00.000Z'}};
    }
  `,
};
const bundle = await build({
  stdin: {
    contents: `import React from 'react';import {createRoot} from 'react-dom/client';
      import Page from './src/app/customer/renewal/page';
      import {CyberToastProvider} from '@/components/cyberpunk/CyberToast';
      localStorage.setItem('customer_token','fixture');
      createRoot(document.getElementById('root')).render(<CyberToastProvider><Page/></CyberToastProvider>);`,
    resolveDir: frontend, loader: 'tsx',
  },
  bundle:true, write:false, jsx:'automatic', platform:'browser', format:'iife',
  tsconfig:path.join(frontend,'tsconfig.json'),
  define:{'process.env.NODE_ENV':'"production"','process.env.NEXT_PUBLIC_API_URL':'""'},
  plugins:[{ name:'mock-http', setup(b) {
    b.onResolve({filter:/.*/}, args => Object.hasOwn(mocks,args.path) ? { path:args.path, namespace:'fixture' } : undefined);
    b.onLoad({filter:/.*/,namespace:'fixture'}, args => ({contents:mocks[args.path],loader:'js',resolveDir:frontend}));
  }}],
});
const dir=path.join(frontend,'.next/static/chunks');
const files=(await readdir(dir,{recursive:true})).filter(p=>p.endsWith('.css'));
assert.ok(files.length);
const css=(await Promise.all(files.map(p=>readFile(path.join(dir,p),'utf8')))).join('\n');
const server=createServer((req,res)=>{
  if(req.url==='/bundle.js'){res.writeHead(200,{'content-type':'text/javascript'});return res.end(bundle.outputFiles[0].text);}
  if(req.url==='/style.css'){res.writeHead(200,{'content-type':'text/css'});return res.end(css);}
  res.writeHead(200,{'content-type':'text/html; charset=utf-8'});
  res.end('<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body><div id="root"></div><script src="/bundle.js"></script></body></html>');
});
await new Promise(done=>server.listen(0,'127.0.0.1',done));
const base='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined});
try {
  for(const width of [393,1440]) {
    const page=await browser.newPage({viewport:{width,height:900}});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(4000);
    const submit=page.getByRole('button',{name:'جدد الآن'});
    const invoice=page.getByRole('button',{name:'عرض الفاتورة'});
    for(const mode of ['missing','error','blocked']) {
      await page.goto(base+'/?'+mode);
      await page.getByText('التجديد غير متاح',{exact:true}).waitFor();
      assert.equal(await submit.count(),0);
      if(mode==='blocked') {
        await page.getByText('OPEN-900',{exact:true}).waitFor();
        await invoice.click();
        assert.equal(await page.evaluate(()=>window.dest),'/customer/invoices?invoiceId=i-02');
      }
    }
    for(const mode of ['ok','lost']) {
      await page.goto(base+'/?'+mode);
      await page.getByText('7 أيام',{exact:true}).waitFor();
      await page.getByText('4,500 ر.ي',{exact:true}).waitFor();
      assert.equal(await page.getByText('9,000 ر.ي',{exact:true}).count(),0);
      assert.ok(await page.locator('body').evaluate(el=>el.scrollWidth<=innerWidth+1));
      await submit.click();
      if(mode==='lost') await invoice.waitFor();
      else await page.getByText('تم إنشاء الفاتورة بنجاح',{exact:true}).waitFor();
      assert.equal(await submit.count(),0);
      assert.deepEqual(await page.evaluate(()=>window.submitted),{profileId:'weekly',quoteVersion:'version-1'});
    }
    assert.deepEqual(errors,[]);
    await page.close();
  }
  console.log('PASS M12: real renewal page, synthetic API, RTL 393/1440, 4500 for 7 days, unavailable states, open invoice link and lost reply.');
} finally { await browser.close(); server.close(); }
