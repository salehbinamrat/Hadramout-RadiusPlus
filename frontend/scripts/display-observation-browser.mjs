// Run after the frontend build: node frontend/scripts/display-observation-browser.mjs "$PWD"
// Full dashboard and React Query, with only authentication, routing and HTTP fixtures.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile, readdir } from 'node:fs/promises';

export async function dashboardBundle(root = '.') {
  const frontend = path.resolve(root, 'frontend');
  const bundle = await build({
    stdin: {
      contents: `
        import React from 'react';
        import {createRoot} from 'react-dom/client';
        import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
        import Page from './src/app/admin/page';
        const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
        createRoot(document.getElementById('root')).render(<QueryClientProvider client={client}><Page/></QueryClientProvider>);
      `,
      resolveDir:frontend, loader:'tsx',
    },
    bundle:true, write:false, minify:true, jsx:'automatic', platform:'browser', format:'iife',
    tsconfig:path.join(frontend,'tsconfig.json'),
    define:{'process.env':'{}','process.env.NODE_ENV':'"production"', 'process.env.NEXT_PUBLIC_API_URL':'""'},
    plugins:[{name:'fixture-shell',setup(b){
      const stubs = {
        'next-auth/react': "export const useSession=()=>({data:{user:{role:'SUPER_ADMIN',name:'مدير المختبر'}}});",
        './admin-context': "export const useAdminPermissions=()=>['sessions.view','customers.view'];",
        'next/link': "export default function Link({href,children,className}){return <a href={href} className={className}>{children}</a>}",
      };
      b.onResolve({filter:/^(next-auth\/react|\.\/admin-context|next\/link)$/},({path})=>({path,namespace:'stub'}));
      b.onLoad({filter:/.*/,namespace:'stub'},({path})=>({contents:stubs[path],loader:'jsx',resolveDir:frontend}));
    }}],
  });
  const dir=path.join(frontend,'.next/static/chunks');
  const names=(await readdir(dir,{recursive:true})).filter(n=>n.endsWith('.css'));
  assert.ok(names.length);
  const style=(await Promise.all(names.map(n=>readFile(path.join(dir,n),'utf8')))).join('\n');
  return {style,script:bundle.outputFiles[0].text};
}

export function dashboardExtra(pathname) {
  if (pathname.endsWith('/revenue-trend')) return {series:[], totals:{income:0,expense:0,previousIncome:0}};
  if (pathname.endsWith('/analytics')) return {success:true,data:{}};
  return {success:true,customers:[],activities:[]};
}

async function check(root) {
  const {style,script}=await dashboardBundle(root);
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined});
  try {
    for (const width of [393,1440]) {
      const page=await browser.newPage({viewport:{width,height:900}});
      page.setDefaultTimeout(8000);
      let calls=0;
      const errors=[],scoped=[];
      let allowSelected;
      const selected=new Promise(resolve=>{ allowSelected=resolve; });
      page.on('pageerror',e=>{errors.push(e.message);console.error(e.stack);});
      await page.route('**/*',async route=>{
        const {pathname,searchParams}=new URL(route.request().url());
        if (searchParams.get('routerId') === 'fixture') {
          scoped.push(pathname);
          await selected;
        }
        if(pathname==='/') return route.fulfill({contentType:'text/html',body:'<!doctype html><html dir="rtl" lang="ar"><body><div id="root"></div></body></html>'});
        if(pathname!=='/api/dashboard/stats') return route.fulfill({json:dashboardExtra(pathname)});
        calls++;
        const status=calls===1?'pending':calls===3?'failed':'ready';
        const live={
          expected:2,ready:status==='ready'?2:1,pending:Number(status==='pending'),failed:Number(status==='failed'),
          oldestAgeMs:100,ttlMs:1200,
          oldestSampleAt:new Date(Date.now()-(calls===5?3000:100)).toISOString(),
          observations:[{type:'pppoe',status:'ready'},{type:'hotspot',status}],
        };
        return route.fulfill({json:{
          success:true,routers:[{id:'fixture',name:'شبكة مختبر'}],
          stats:{totalVouchers:calls===5?76:9876,activeSessionsPPPoE:17,activeSessionsHotspot:0,onlineHotspotUsers:0,upcomingInvoices:[]},
          sessionFreshness:live,unavailable:calls===4?['sessions']:status==='ready'?[]:['mikrotik'],
        }});
      });
      await page.goto('http://localhost/');
      await page.addStyleTag({content:style});
      await page.addScriptTag({content:script});
      const verify=async (state,expression)=>{
        const el=page.locator('[data-session-status="'+state+'"]');
        await el.waitFor();
        assert.match(await el.innerText(),expression);
        assert.ok(await el.evaluate(e=>getComputedStyle(e).direction==='rtl' && e.scrollWidth<=e.clientWidth+1));
      };
      await verify('pending',/قيد الانتظار/);
      const cards=page.locator('section[aria-label="إحصائيات الهوتسبوت"]');
      assert.match(await cards.innerText(),/غير متاح/);
      await verify('ready',/اكتمل رصد/);
      assert.equal(calls,2);
      assert.match(await cards.innerText(),/0 جلسة نشطة/);
      await verify('stale',/آخر رصد/);
      assert.doesNotMatch(await cards.innerText(),/المتصلون الآن/);
      const retry=page.getByRole('button',{name:'تحديث الرصد'});
      await retry.click();
      await verify('partial',/تعذّر 1/);
      assert.match(await cards.innerText(),/غير متاح/);
      await retry.click();
      await verify('error',/تعذّر تحديث الجلسات/);
      assert.equal(calls,4);
      assert.match(await cards.innerText(),/9,876/);
      await page.selectOption('#dashboard-router-filter','fixture');
      await page.waitForFunction(()=>!document.body.innerText.includes('9,876'));
      allowSelected();
      // Delivery delayed beyond ttlMs must not reset the age at receipt.
      await verify('stale',/آخر رصد/);
      assert.match(await cards.innerText(),/76/);
      assert.doesNotMatch(await cards.innerText(),/9,876/);
      assert.equal(calls,5);
      assert.deepEqual(scoped.sort(),['analytics','new-customers','payment-activity','revenue-trend','stats'].map(n=>'/api/dashboard/'+n));
      assert.deepEqual(errors,[]);
      console.log(JSON.stringify({width,calls,scoped,states:['pending','ready','stale','partial','error','delayed'],rtl:true,errors}));
      await page.close();
    }
  } finally { await browser.close(); }
}

if (path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) await check(process.argv[2]);
