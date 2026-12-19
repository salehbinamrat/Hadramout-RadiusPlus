// Chart interactions and values on the actual Arabic dashboard with deterministic demo data.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {dashboardBundle,dashboardExtra} from './display-observation-browser.mjs';
const root=path.resolve(process.argv[2]||'.');
const {style,script}=await dashboardBundle(root);
const font=await readFile(path.join(root,'frontend/public/fonts/Cairo-Regular.ttf'));
const months=['يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'];
const makeSeries=n=>Array.from({length:n},(_,i)=>({
  label:(i%30+1)+' ديسمبر',month:months[i],
  previousIncome:76123+i*1000,income:100000+Math.round((i+1)*3000+18000*Math.sin(i*.65)),expense:62000+Math.round(i*800+13000*Math.sin(i*.48)),
}));
const byStatus=[{name:'active',value:752},{name:'isolated',value:146},{name:'suspended',value:102}];
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,headless:true});
try{
  for(const [width,dark] of [[393,false],[1440,false],[393,true],[1440,true]]){
    const page=await browser.newPage({viewport:{width,height:1050},colorScheme:dark?'dark':'light',hasTouch:width===393});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(8000);
    await page.route('**/*',async route=>{
      const {pathname,searchParams}=new URL(route.request().url());
      if(pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><html dir="rtl" lang="ar" class="'+(dark?'dark':'')+'"><meta charset="utf-8"><body style="padding:12px"><div id="root"></div></body></html>'});
      if(pathname==='/cairo.ttf')return route.fulfill({body:font,contentType:'font/ttf'});
      if(pathname.endsWith('/stats'))return route.fulfill({json:{success:true,scope:{isGlobal:width===1440},stats:{upcomingInvoices:[],totalPppoeUsers:1000}}});
      if(pathname.endsWith('/analytics'))return route.fulfill({json:{success:true,data:{users:{byStatus},financial:{incomeExpense:makeSeries(6)}}}});
      if(pathname.endsWith('/revenue-trend')){
        const series=makeSeries(Number(searchParams.get('days')));
        const sum=k=>series.reduce((s,p)=>s+p[k],0);
        return route.fulfill({json:{success:true,series,totals:{income:sum('income'),expense:sum('expense'),previousIncome:0}}});
      }
      return route.fulfill({json:dashboardExtra(pathname)});
    });
    await page.goto('http://localhost/');
    await page.addStyleTag({content:style+'\n@font-face{font-family:Cairo;src:url(/cairo.ttf)} body{font-family:Cairo,sans-serif}'});
    await page.addScriptTag({content:script});
    const ring=page.locator('[data-dashboard-chart="status"]');
    const plot=page.getByRole('slider');
    await ring.waitFor(); await plot.waitFor();
    await page.evaluate(()=>document.fonts.ready);
    assert.match(await ring.innerText(),/1,000/);
    assert.match(await ring.innerText(),/75.2%/);
    assert.deepEqual(await ring.locator('circle[stroke-dasharray]').evaluateAll(items=>items.map(n=>Math.round(10*parseFloat(n.getAttribute('stroke-dasharray'))))),[752,146,102]);
    const table=page.locator('[data-dashboard-chart="trend"] details');
    await table.locator('summary').click();
    assert.equal(await table.locator('tbody tr').count(),30);
    assert.equal(await table.locator('thead th').count(),width===1440?4:3);
    assert.match(await table.innerText(),/76,123/);
    assert.equal((await table.innerText()).includes('المصروفات'),width===1440);
    await table.locator('summary').click();
    const region=page.getByRole('tablist',{name:'فترة الرسم البياني'}).locator('xpath=ancestor::*[.//*[@data-dashboard-chart="status"]][1]');
    assert.equal(await region.count(),1);
    await region.scrollIntoViewIfNeeded();
    const [w,sw]=await region.evaluate(el=>[el.clientWidth,el.scrollWidth]);
    assert.ok(sw<=w+1,[width,sw,w].join(','));
    if(process.env.PHASE3_SCREENSHOTS)await region.screenshot({path:path.join(process.env.PHASE3_SCREENSHOTS,'chart-'+width+'-'+(dark?'dark':'light')+'.png')});
    for(const [name,n] of [['30 يومًا',30],['7 أيام',7],['90 يومًا',90],['6 أشهر',6]]){
      await page.getByRole('tab',{name,exact:true}).click();
      await page.waitForSelector('[role="slider"][aria-valuemax="'+(n-1)+'"]');
      await plot.press('Home');
      assert.match(await plot.getAttribute('aria-valuetext'),/103,000/);
      await plot.press('ArrowRight');
      assert.equal(await plot.getAttribute('aria-valuenow'),'1');
      await plot.press('End');
      const value=makeSeries(n).at(-1).income.toLocaleString('en-US');
      assert.ok((await plot.getAttribute('aria-valuetext')).includes(value));
      const box=await plot.boundingBox();
      const point={position:{x:1,y:box.height/2}};
      if(width===393) await plot.tap(point); else await plot.click(point);
      assert.equal(await plot.getAttribute('aria-valuenow'),'0');
    }
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({width,dark,scope:'dashboard',total:1000,percent:[75.2,14.6,10.2],periods:[30,7,90,6],pointer:width===393?'tap':'click',keyboard:true,overflow:sw-w,errors}));
    await page.close();
  }
}finally{await browser.close()}
