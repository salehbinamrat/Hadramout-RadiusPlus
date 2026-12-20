// Run after the frontend build. No router, database or live server is used.
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bundle = await build({
  stdin: {loader:'tsx', resolveDir:root, contents:`
    import {createRoot} from 'react-dom/client';
    import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
    import {AdminPermissionsContext} from './src/app/admin/admin-context';
    import Page from './src/app/admin/network/health/page';
    import Status from './src/components/admin/LiveOpsStatusBar';
    const client=new QueryClient();
    createRoot(document.getElementById('root')).render(
      <QueryClientProvider client={client}>
        <AdminPermissionsContext.Provider value={window.globalAccount?['network.view','routers.view']:['network.view']}>
          <Status enabled/><main><Page/></main>
        </AdminPermissionsContext.Provider>
      </QueryClientProvider>);`},
  bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',tsconfig:path.join(root,'tsconfig.json'),
  define:{'process.env':'{}','process.env.NODE_ENV':'"production"','process.env.NEXT_PUBLIC_API_URL':'""'},
  plugins:[{name:'isolated',setup(b){
    b.onResolve({filter:/^next\/link$/},({path})=>({path,namespace:'stub'}));
    b.onLoad({filter:/.*/,namespace:'stub'},()=>({loader:'tsx',resolveDir:root,contents:'export default props=><a {...props}/>'}));
  }}],
});
const chunks=process.env.HEALTH_CSS_DIR??path.join(root,'.next/static/chunks');
const css=(await readdir(chunks,{recursive:true})).filter(file=>file.endsWith('.css'));
assert.ok(css.length);
const style=(await Promise.all(css.map(file=>readFile(path.join(chunks,file),'utf8')))).join('\n');
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined});
const checkedAt='2026-12-19T21:00:00.000Z';
function dashboard(global,state) {
  const routers=['A','B'].slice(0,global?2:1).map((id,i)=>({
    id,name:'الشبكة '+id,isActive:true,connectionMode:'LAN',source:'FreeRADIUS/radacct',
    severity:'degraded',activeSessions:i?null:0,lastAccountingAt:i?null:checkedAt,
    lastSuccessfulAt:null,freshness:i?'failed':'stale',reasons:i?['مشكلة المحاسبة']:['عينة أقدم من 30 دقيقة'],
  }));
  const activeSessionsTotal=global?null:0;
  return {success:true,checkedAt,scope:{isGlobal:global},
    summary:{overallStatus:'degraded',totalRouters:state==='inventory'?null:routers.length,activeSessionsTotal},
    services:{
      freeradius:{status:'degraded',activeSessionsTotal,labelAr:'قراءة المحاسبة'},
      database:{status:'healthy',latencyMs:0,labelAr:'متصل وسليم'},
      backendApi:{status:'healthy',...(global&&{rssMb:120,uptimeSeconds:null})},
      ...(global&&{backup:{state,...(state==='available'&&{filename:'demo.enc',status:'success',createdAt:checkedAt,encrypted:true}),
        ...(state==='failed'&&{filename:'stale.enc',status:'success',encrypted:true})}}),
    },
    ...(global&&{resources:null,workloadLanes:[]}),
    routers:state==='inventory'?[]:routers,
  };
}
try {
  for (const [width,global] of [[393,false],[393,true],[1440,true]]) {
    const page=await browser.newPage({viewport:{width,height:900}});
    page.setDefaultTimeout(4500);
    const errors=[], probes=[];
    page.on('pageerror',err=>{errors.push(err.message);console.error(err.stack);});
    let state='missing', mismatch=false, release;
    const delayed=new Promise(resolve=>{release=resolve});
    await page.route('**/*',async route=>{
      const {pathname}=new URL(route.request().url());
      if(pathname==='/')return route.fulfill({contentType:'text/html',body:
        '<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><body><div id="root"></div></body></html>'});
      if(route.request().resourceType()==='font')return route.fulfill({path:path.join(chunks,'../media',path.basename(pathname))});
      if(pathname==='/api/admin/system/health-center')return state==='denied'?route.fulfill({status:403,json:{error:'غير مصرح'}}):
        route.fulfill({json:dashboard(global,state)});
      if(pathname.endsWith('/diagnostics')){
        const id=pathname.split('/').at(-2);
        probes.push(id);
        if(id==='A')await delayed;
        return route.fulfill({json:{success:true,data:{routerId:mismatch?'foreign':id,checks:[],readOnly:true,
          noProductionMutation:true,overallSummaryAr:'نتيجة خاصة '+id}}});
      }
      errors.push(pathname);
      return route.abort();
    });
    await page.goto('https://health.invalid/');
    await page.evaluate(account=>{
      window.globalAccount=account;
      // Simulate a late completion even when the original request was cancelled.
      const read=window.fetch;
      window.fetch=async(url,options)=>{
        if(String(url).includes('/A/diagnostics')){
          const response=await read(url,{...options,signal:undefined});
          window.lateReceived=true;
          return response;
        }
        return read(url,options);
      };
    },global);
    await page.addStyleTag({content:style});
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    const main=page.getByRole('main');
    const check=async value=>{
      state=value;
      await main.getByRole('button',{name:'تحديث الحالة'}).click();
    };
    const probe=id=>main.getByRole('button',{name:'فحص الشبكة '+id+' للقراءة فقط'}).click();
    await main.getByText('الشبكة A',{exact:true}).waitFor();
    await main.getByText(/آخر تحديث بتوقيت عدن 2026-12-20 00:00:00/).waitFor();
    assert.ok(await page.locator('body').evaluate(el=>el.scrollWidth<=innerWidth+1));
    if(!global){
      assert.doesNotMatch(await page.locator('body').innerText(),/النسخ الاحتياطي|حارس الأحمال|موارد الخادم|الشبكة B|تشخيص آمن/);
      await main.getByText(/الجلسات النشطة.*0/).waitFor();
      assert.equal(probes.length,0);
    } else {
      await main.getByText(/الجلسات النشطة.*غير متاح/).waitFor();
      await main.getByText('مشكلة المحاسبة').waitFor();
      await main.getByText('لا توجد نسخ احتياطية مسجّلة').waitFor();
      await check('failed');
      await main.getByText('تعذّر تحميل سجل النسخ الاحتياطي').waitFor();
      assert.doesNotMatch(await main.innerText(),/stale.enc|مشفّرة/);
      await check('available');
      await main.getByText('demo.enc').waitFor();
      await probe('A');
      await page.waitForFunction(()=>document.body.innerText.includes('جاري تنفيذ الفحص'));
      await probe('B');
      await main.getByText('نتيجة خاصة B').waitFor();
      release();
      await page.waitForFunction(()=>window.lateReceived);
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      assert.doesNotMatch(await main.innerText(),/نتيجة خاصة A/);
      await main.getByText('نتيجة خاصة B').waitFor();
      mismatch=true;
      await probe('B');
      await main.getByText(/تعذّر تأكيد نتيجة الفحص/).waitFor();
      assert.deepEqual(probes,['A','B','B']);
      await check('inventory');
      await main.getByText('تعذّر تحميل قائمة الراوترات.').waitFor();
      assert.doesNotMatch(await main.innerText(),/لا توجد راوترات|نتيجة معالج التشخيص/);
      await check('denied');
      await main.getByText(/تعذر تحميل بيانات صحة النظام/).waitFor();
      await page.getByText('تعذر الاتصال بمركز الصحة').waitFor();
      assert.doesNotMatch(await page.locator('body').innerText(),/حارس الأحمال|النسخ الاحتياطي/);
    }
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('PASS network health RTL '+width+'px '+(global?'global: backups, partial accounting, failed inventory, stale A after B, permission loss':'limited: zero sessions, omitted lanes, hidden controls'));
  }
} finally {await browser.close();}
