// Test the real admin dashboard with a synthetic, fully local transport.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { dashboardBundle, dashboardExtra } from './display-observation-browser.mjs';
const root=path.resolve(process.argv[2]||'.');
const {style,script}=await dashboardBundle(root);
const font=await readFile(path.join(root,'frontend/public/fonts/Cairo-Regular.ttf'));
const totals={collected:628500,paymentCount:133,voucherSales:241000,voucherCount:372,missingPrices:0};
const value = (row, key) => key==='collected'? row.collected:row.voucherSales;
const names=['تريم','سيئون','غيل بن يمين','المكلا','الشحر','القطن'];
const routers=names.map((name,i)=>({name,id:'lab'+i,nasname:'fixture'+i}));
function distribute(parts,key) {
  const weight=parts.reduce((s,p)=>s+p,0);
  let used=0;
  return parts.map((p,i)=>{
    const n=i===parts.length-1 ? totals[key]-used : Math.floor(p*totals[key]/weight);
    used+=n;
    return n;
  });
}
function split(parts) {
  const series = Object.entries(totals).map(([k])=>[k,distribute(parts,k)]);
  return parts.map((_,i)=>Object.fromEntries(series.map(([k,vs])=>[k,vs[i]])));
}
function result(month,router) {
  const daily=split([3,7,6,10,13,8,2,8,5,12,8,15,6,4,9,5,11,14,9]).map((r,i)=>({...r,date:month+'-'+String(i+1).padStart(2,'0')}));
  const sites=split(router?[1]:[8,15,35,10,11,21]).map((r,i)=>({...r,name:names[i],routerId:'lab'+i}));
  return {totals,previous:{...totals,collected:560500},daily,sites,currency:'YER',timezone:'Asia/Aden',monthKey:month,voucherSalesAvailable:!router};
}

const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined, headless:true});
try {
  for (const [width,dark] of [[393,false],[1440,true],[393,true],[1440,false]]) {
    const page=await browser.newPage({viewport:{width,height:960},hasTouch:width===393,locale:'ar-YE'});
    page.setDefaultTimeout(8000);
    const errors=[],requests=[];
    page.on('pageerror',e=>errors.push(e.message));
    let calls=0, drift=false;
    await page.clock.setFixedTime(new Date('2026-12-19T16:30:00Z'));
    await page.route('**/*',async route=>{
      const {pathname,searchParams:q}=new URL(route.request().url());
      if (pathname==='/') return route.fulfill({contentType:'text/html',body:'<!doctype html><html dir="rtl" lang="ar" class="'+(dark?'dark':'')+'"><meta charset="utf-8"><body style="padding:12px"><div id="root"></div></body></html>'});
      if (pathname==='/cairo.ttf') return route.fulfill({body:font,contentType:'font/ttf'});
      const month=q.get('month'), router=q.get('routerId');
      requests.push([pathname,month,router]);
      if (!pathname.endsWith('/stats')) return route.fulfill({json:dashboardExtra(pathname)});
      const financials=result(month,router);
      if(drift)financials.sites[0].collected++;
      const index=calls++;
      const partial=index===2;
      const measuredAt=new Date(Date.UTC(2026,11,19,16,20,index*30)).toISOString();
      return route.fulfill({json:{success:true,scope:{isGlobal:true},routers,financials,
        stats:{totalVouchers:2040,unusedVouchers:920,activeVouchers:816,expiredVouchers:304,disabledVouchers:2,
          activeSessionsHotspot:2,onlineHotspotUsers:1,activeSessionsPPPoE:43+(index*7%13),onlinePppoeUsers:40,
          totalPppoeUsers:110,activePppoeUsers:89,isolatedCount:7,suspendedCount:14,unpaidInvoicesCount:9,upcomingInvoices:[]},
        quality:{unavailable:[],incompleteRouters:partial?1:0,measuredAt},
        sessionFreshness:{expected:2,ready:partial?1:2,pending:0,failed:partial?1:0,oldestAgeMs:10,oldestSampleAt:null,ttlMs:30000,
          observations:[{type:'pppoe',status:'ready'},{type:'hotspot',status:partial?'failed':'ready'}]},
      }});
    });
    await page.goto('http://localhost/');
    await page.addStyleTag({content:style+'\n@font-face{font-family:Cairo;src:url(/cairo.ttf)} body,button,input,select{font-family:Cairo,sans-serif}'});
    await page.addScriptTag({content:script});
    const section=page.locator('[data-monthly]');
    const sessions=page.locator('[data-dashboard-chart=sessions]');
    await section.waitFor(); await sessions.waitFor(); await page.evaluate(()=>document.fonts.ready);
    const service=sessions.locator('[data-service=hotspot]');
    assert.deepEqual(await service.locator('bdi').allTextContents(),['1','2']);
    for(let i=2;i<=7;i++) {
      await page.locator('section:has(#dashboard-router-filter) button').last().click();
      await sessions.locator('summary').filter({hasText:'· '+i}).waitFor();
      if(i===3)assert.match(await service.innerText(),/غير متاح/);
    }
    assert.deepEqual(await sessions.locator('[data-line=hotspot] [data-segment]').evaluateAll(els=>els.map(x=>x.getAttribute('data-segment'))),['2','4']);
    assert.equal(await sessions.locator('[data-line=pppoe] [data-segment]').count(),1);
    assert.equal(await sessions.locator('tbody tr').count(),14);
    if(process.env.PHASE4_SCREENSHOTS) {
      const name = width+'-'+(dark?'dark':'light')+'.png';
      await section.screenshot({path:path.join(process.env.PHASE4_SCREENSHOTS,'finance-'+name)});
      await sessions.screenshot({path:path.join(process.env.PHASE4_SCREENSHOTS,'sessions-'+name)});
    }
    for(const key of ['collected','voucherSales']) {
      const n=value(totals,key);
      await section.locator('button:has([data-value="'+n+'"])').click();
      assert.equal(await section.getAttribute('data-monthly'),key);
      const selected=section.getByRole('slider',{name:'تحديد اليوم'});
      await selected.press('Home');
      assert.match(await selected.getAttribute('aria-valuetext'),/2026-12-01/);
      await selected.press('End');
      for(const chart of ['daily','sites']) {
        const frame=section.locator('[data-dashboard-chart='+chart+']');
        await frame.locator('summary').click();
        const rows=await frame.locator('tbody tr td:last-child').allTextContents();
        assert.equal(rows.length,chart==='sites'?6:19);
        assert.equal(rows.reduce((s,v)=>s+Number(v.replaceAll(',','')),0),n);
        assert.equal(await frame.locator('tfoot td:last-child').innerText(),n.toLocaleString('en-US'));
        await frame.locator('summary').click();
      }
    }
    assert.ok(await section.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    assert.ok(await sessions.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await page.selectOption('#dashboard-router-filter','lab0');
    await section.getByRole('button',{name:/خارج نطاق صلاحية الحساب/}).waitFor();
    assert.equal(await section.getAttribute('data-monthly'),'collected');
    assert.equal(await sessions.locator('tbody tr').count(),2);
    await page.locator('[aria-label="الفترة"] button').first().click();
    await section.getByText(/2026-11-19/).first().waitFor();
    const scoped=requests.filter(([,m,r])=>m==='2026-11'&&r==='lab0');
    assert.equal(new Set(scoped.map(([p])=>p)).size,5);
    drift=true;
    await page.locator('section:has(#dashboard-router-filter) button').last().click();
    await page.getByText(/التفاصيل لا تطابق الإجمالي/).waitFor();
    assert.equal(await section.count(),0);
    assert.deepEqual(errors,[]);
    console.log('PASS',width,dark?'dark':'light','month + site in all five requests, daily and site totals, 1 account/2 devices, gap, change of scope, mismatched detail');
    await page.close();
  }
} finally { await browser.close(); }
