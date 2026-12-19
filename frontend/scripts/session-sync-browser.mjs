// Actual session pages, React Query and admin client against a local Chromium fixture.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {fileURLToPath} from 'node:url';
import {readFile,readdir} from 'node:fs/promises';
import path from 'node:path';

const root = fileURLToPath(new URL('../',import.meta.url));
const stubs = {
  'next/link':'export default "a"',
  '@/hooks/useTranslation':'export const useTranslation=()=>({t:k=>k.split(".").at(-1)})',
  '@/components/cyberpunk/CyberToast':'export const useToast=()=>({addToast:t=>window.notice=t,confirm:async()=>true})',
};
const app=await build({
  stdin:{contents:`import React from 'react';
    import {createRoot} from 'react-dom/client';
    import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
    import P from './src/app/admin/sessions/pppoe/page';
    import H from './src/app/admin/sessions/hotspot/page';
    import All from './src/app/admin/sessions/page';
    const Page = location.pathname==='/pppoe'?P:location.pathname==='/hotspot'?H:All;
    createRoot(document.getElementById("root")).render(
      <QueryClientProvider client={new QueryClient()}><Page/></QueryClientProvider>);`, loader:'tsx',resolveDir:root},
  bundle:true,write:false,jsx:'automatic',tsconfig:path.join(root,'tsconfig.json'),
  define:{'process.env.NODE_ENV':'"production"','process.env.NEXT_PUBLIC_API_URL':'""'},plugins:[{name:'mock',setup(b){
    b.onResolve({filter:/.*/},a=>Object.hasOwn(stubs,a.path)?{path:a.path,namespace:'mock'}:undefined);
    b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:stubs[a.path],loader:'js'}));
  }}]
});
const chunks=path.join(root,'.next/static/chunks');
const styles=(await readdir(chunks,{recursive:true})).filter(f=>f.endsWith('.css'));
assert.ok(styles.length);
const css=(await Promise.all(styles.map(s=>readFile(path.join(chunks,s),'utf8')))).join('\n');
const routers=[{id:'a',name:'المكلا'},{id:'b',name:'سيئون'}];
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,headless:true});
try {
 for(const width of [393,1440]) for(const type of ['pppoe','hotspot','all']) {
  const page=await browser.newPage({viewport:{width,height:880}});
  const calls=[],history=[],errors=[];
  page.on('pageerror',e=>{errors.push(e.message); console.error(e.message);});
  page.setDefaultTimeout(4500);
  let getCalls=0, showRow=false;
  const disconnects=[];
  await page.route('**/*', route=>{
   const url=new URL(route.request().url());
   if(url.host!=='sessions.test')return route.abort();
   if(url.pathname==='/'+type)return route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><style>'+css+'</style><div id="root"></div><script src="/app.js"></script></html>'});
   if(url.pathname==='/app.js')return route.fulfill({contentType:'application/javascript',body:app.outputFiles[0].text});
   if(url.pathname==='/api/network/routers')return route.fulfill({json:{routers}});
   const routerId=url.searchParams.get('routerId');
   const sources=routers.filter(r=>!routerId||routerId===r.id).map(r=>({
     routerId:r.id,name:r.name,type,status:'failed',active:null,lastReadAt:'2026-04-01T10:04:03Z',
   }));
   if(url.pathname==='/api/sessions' && url.searchParams.has('historyOnly')){
     history.push(routerId);
     return route.fulfill({json:{allTimeStats:{totalSessions:129,totalBandwidthFormatted:'5GB',totalDurationFormatted:'77h'}}});
   }
   if(url.pathname==='/api/sessions/disconnect'){
     disconnects.push([route.request().method(),route.request().postDataJSON()]);
     return route.fulfill({json:{success:true,summary:{total:1,successful:1,failed:0},
       results:[{sessionId:'example',username:'example-user',method:'coa',success:true}]}});
   }
   if(url.pathname==='/api/sessions'){
     if(showRow) return route.fulfill({json:{
       sessions:[{id:'row-1',router:routers[0],sessionId:'example',username:'example-user',duration:10,
         startTime:'2026-04-01T10:04:03Z',lastUpdate:null,type:type==='all'?'pppoe':type}],
       stats:{total:1,pppoe:type==='hotspot'?0:1,hotspot:type==='hotspot'?1:0},
       pagination:{page:1,totalPages:1,total:1,limit:10},
       freshness:{expected:1,ready:1,pending:0,failed:0,stale:0,observations:[{...sources[0],status:'ready'}]},
     }});
     const pending=type==='all' && ++getCalls===1;
     const ready=routerId==='a'?sources.length:0;
     if(ready) sources.forEach(r=>r.status='ready');
     if(pending) sources.forEach(r=>r.status='pending');
     return route.fulfill({json:{sessions:[],stats:{total:0,pppoe:0,hotspot:0},
       freshness:{ready,oldestSampleAt:ready?sources[0].lastReadAt:null,failed:pending?0:sources.length-ready,expected:sources.length,pending:pending?sources.length:0,observations:sources}}});
   }
   if(url.pathname==='/api/sessions/sync'){
     calls.push([route.request().method(),url.searchParams.get('type'),routerId]);
     const state=['partial','complete','failed','complete'][calls.length-1];
     if(state!=='failed') Object.assign(sources[0],{active:0,status:'ready'});
     const ready=sources.filter(s=>s.status==='ready').length;
     return route.fulfill({status:state==='partial'?207:state==='failed'?503:200,json:{
       success:state==='complete',summary:{ready,total:sources.length,failed:sources.length-ready,closed:0,state,observations:sources}}});
   }
   return route.abort();
  });
  await page.goto('https://sessions.test/'+type);
  await page.getByTestId('session-coverage').waitFor();
  assert.match(await page.locator('body').innerText(),/تعذّر تحديد العدد/);
  if(type==='all'){
    await page.getByText(/تعذّرت القراءة/).first().waitFor();
    assert.ok(getCalls>=2);
    assert.equal(history.length,0);
    await page.getByRole('button',{name:/إحصاءات السجل/}).click();
    await page.getByText('77h').waitFor();
    assert.deepEqual(history,[null]);
  } else {
    const sync=page.getByRole('button',{name:'مزامنة الآن'});
    const report=page.getByTestId('sync-report');
    await sync.click();
    await report.getByText('مزامنة جزئية').waitFor();
    assert.match(await report.innerText(),/جلسات نشطة 0/);
    assert.match(await report.innerText(),/نجحت 1 من 2/);
    assert.equal(await report.locator('time').count(),2);
    await report.getByRole('button',{name:/إعادة محاولة/}).click();
    await report.getByText('اكتملت المزامنة').waitFor();
    assert.equal(await report.locator('li').count(),1);
    await sync.click();
    await report.getByText(/تعذّرت جميع القراءات/).waitFor();
    assert.equal(await report.locator('time').count(),2);
    assert.doesNotMatch(await report.innerText(),/جلسات نشطة 0|اكتملت المزامنة/);
    assert.ok(await page.evaluate(()=>document.body.scrollWidth<=innerWidth+1));
    await page.getByLabel('نطاق العرض والمزامنة').selectOption('a');
    await report.waitFor({state:'detached'});
    await page.getByText(/أقدم قراءة معروضة/).waitFor();
    assert.doesNotMatch(await page.locator('body').innerText(),/تعذّر تحديد العدد/);
    await page.getByTestId('session-coverage').locator('summary').click();
    await page.getByTestId('session-coverage').getByText(/آخر قراءة موثوقة/).waitFor();
    await sync.click();
    await report.getByText('اكتملت المزامنة').waitFor();
    assert.deepEqual(calls,[null,'b',null,'a'].map(id=>['POST',type,id]));
  }
  showRow=true;
  await page.reload();
  const checkbox=page.getByRole('checkbox',{name:'تحديد جلسة example-user'});
  await checkbox.check();
  await page.getByRole('button',{name:/disconnect \(1\)/}).click();
  await page.waitForFunction(()=>window.notice?.type==='success');
  assert.deepEqual(disconnects,[['POST',{routerId:'a',sessionIds:['example']}]]);
  assert.equal(await checkbox.isChecked(),false);
  assert.deepEqual(errors,[]);
  assert.ok(await page.evaluate(()=>document.body.scrollWidth<=innerWidth+1));
  console.log('PASS M11',width,type,'RTL, scoped disconnect,',type==='all'?'pending recheck, history only on demand':'207, retry failed router, 503, prior timestamp, explicit zero, selected scope, no overflow');
  await page.close();
 }
}finally{await browser.close();}
