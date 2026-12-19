// Started by backend/tests/phase3-web.lab.cjs from a disposable database.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {dashboardBundle} from './display-observation-browser.mjs';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {gzipSync} from 'node:zlib';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
const upstream=process.env.DASHBOARD_ORIGIN;
assert.match(upstream,/^http:\/\/127\.0\.0\.1:\d+$/);
const root=process.argv[2];
const bundle=await dashboardBundle(root);
const js=gzipSync(bundle.script);
const font=await readFile(path.join(root,'frontend/public/fonts/Cairo-Regular.ttf'));
const css=gzipSync(bundle.style+'\n@font-face{font-family:Cairo;src:url(/cairo.ttf)} body{font-family:Cairo,sans-serif}');
function measure(){
  window.measured={};
  const endpoints=new Set();
  new PerformanceObserver(entries=>{
    for(const e of entries.getEntries()){
      const {pathname}=new URL(e.name);
      if(pathname.startsWith('/api/dashboard/')&&e.responseStatus===200) endpoints.add(pathname);
    }
    window.calls=[...endpoints];
  }).observe({type:'resource',buffered:true});
  function probe(){
    const state=document.querySelector('[data-session-status]')?.dataset.sessionStatus;
    const charts=document.querySelectorAll('[data-dashboard-chart] svg').length;
    if(endpoints.size===5 && charts>=2 && (state==='pending'||state==='ready')){
      const t=window.measured;
      if(!t.paint) t.paint=Math.round(performance.now());
      if(state==='ready'){
        t.complete=Math.round(performance.now());
        t.charts=charts;
        return;
      }
    }
    requestAnimationFrame(probe);
  }
  requestAnimationFrame(probe);
}
const html='<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><link rel="stylesheet" href="/dashboard.css"></head><body><div id="root"></div><script>('+measure.toString()+')()</script><script src="/dashboard.js"></script></body></html>';
const server=createServer(async(req,res)=>{
  try{
    if(req.method!=='GET')return res.writeHead(405).end();
    const u=req.url;
    if(u==='/')return res.writeHead(200,{'content-type':'text/html;charset=utf-8'}).end(html);
    if(u==='/dashboard.css')return res.writeHead(200,{'content-type':'text/css','content-encoding':'gzip'}).end(css);
    if(u==='/dashboard.js')return res.writeHead(200,{'content-type':'text/javascript','content-encoding':'gzip'}).end(js);
    if(u==='/cairo.ttf')return res.writeHead(200,{'content-type':'font/ttf'}).end(font);
    if(!u.startsWith('/api/dashboard/'))return res.writeHead(404).end();
    const r=await fetch(upstream+u);
    return res.writeHead(r.status,{'content-type':'application/json','cache-control':'no-store'}).end(await r.text());
  }catch(e){console.error(e);res.writeHead(500).end()}
});
const report=async()=>await(await fetch(upstream+'/measure')).json();
const levels=process.env.DASHBOARD_LEVEL?[Number(process.env.DASHBOARD_LEVEL)]:[1,5,20];
const repeats=Number(process.env.DASHBOARD_REPEATS||1);
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined});
try{
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  for(const tabs of levels){
    assert.ok([1,5,20].includes(tabs));
    const errors=[];
    const pages=await Promise.all(Array.from({length:tabs},async()=>{
      const page=await browser.newPage({viewport:{width:1440,height:960},locale:'ar-YE',timezoneId:'Asia/Aden'});
      page.on('pageerror',e=>errors.push(e.message));
      return page;
    }));
    for(let wave=1;wave<=repeats;wave++){
      await fetch(upstream+'/reset');
      const points=await Promise.all(pages.map(async page=>{
        await page.goto(origin,{waitUntil:'domcontentloaded'});
        try {
          await page.waitForFunction(()=>window.measured?.complete,null,{timeout:15000});
        }catch(e){
          console.error(errors.slice(0,3),await report(),await page.evaluate(()=>({
            state:document.querySelector('[data-session-status]')?.dataset.sessionStatus,
            charts:document.querySelectorAll('[data-dashboard-chart]').length,calls:window.calls,
            timing:window.measured,body:document.body.innerText.slice(0,340)
          })));
          throw e;
        }
        return page.evaluate(()=>window.measured);
      }));
      const api=await report();
      const p95=key=>points.map(p=>p[key]).sort((a,b)=>a-b)[Math.ceil(tabs*.95)-1];
      console.log(JSON.stringify({event:'chromium',tabs,wave,browser:browser.version(),api,
        paintP95:p95('paint'),completeP95:p95('complete'),points,errors}));
      assert.deepEqual(errors,[]);
      assert.deepEqual(api.failures,[]);
      assert.equal(api.polls,4);
      assert.equal(api.ready,tabs);
      assert.equal(api.routes.length,5);
      if(tabs===1 && wave===1){
        const page=pages[0];
        const responses=api.routes.map(path=>page.waitForResponse(response=>{
          const u=new URL(response.url());
          return u.pathname===path && u.searchParams.get('routerId')==='p3-ui-fast' && response.status()===200;
        },{timeout:8000}));
        await page.selectOption('#dashboard-router-filter','p3-ui-fast');
        await Promise.all(responses);
        await page.waitForFunction(()=>document.querySelector('[data-dashboard-chart="status"]')?.textContent.includes('500'));
        await page.waitForSelector('[data-session-status="ready"]');
        const after=await report();
        assert.equal(after.polls,4);
        assert.deepEqual(after.failures,[]);
        console.log(JSON.stringify({event:'scoped',routes:api.routes.length,before:1000,after:500,extraReads:after.polls-api.polls}));
      }
      await Promise.all(pages.map(page=>page.goto('about:blank')));
    }
    await Promise.all(pages.map(page=>page.close()));
  }
}finally{server.close();await browser.close()}
