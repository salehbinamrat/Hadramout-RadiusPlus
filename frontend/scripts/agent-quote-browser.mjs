// node frontend/scripts/agent-quote-browser.mjs "$PWD" after a frontend build.
// Render the actual dashboard with its API client; only the router and HTTP
// responses are fixtures. This complements the agent-quote MariaDB tests.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import path from 'node:path';
import { readFile, readdir } from 'node:fs/promises';

const frontend = path.resolve(process.argv[2] ?? '.', 'frontend');
const bundle = await build({
  stdin: {
    contents: "import {bindAgentSession} from './src/lib/api/agent-session';bindAgentSession('10000000-0000-4000-8000-000000000001');import React from 'react';import {createRoot} from 'react-dom/client';import Page from './src/app/agent/dashboard/page';createRoot(document.getElementById('root')).render(<Page/>);",
    resolveDir:frontend, loader:'tsx',
  },
  bundle:true, write:false, jsx:'automatic', platform:'browser', format:'iife',
  tsconfig:path.join(frontend,'tsconfig.json'),
  define:{'process.env':'{}','process.env.NODE_ENV':'"production"', 'process.env.NEXT_PUBLIC_API_URL':'""'},
  plugins:[{name:'fixture-router',setup(b){
    b.onResolve({filter:/^next\/navigation$/},()=>({path:'router',namespace:'stub'}));
    b.onLoad({filter:/.*/,namespace:'stub'},()=>({contents:'const router={push(){}}; export function useRouter(){ return router; }'}));
    b.onResolve({filter:/^@\/lib\/api$/},()=>({path:path.join(frontend,'src/lib/api/client.ts')}));
  }}],
});
const dir=path.join(frontend,'.next/static/chunks');
const names=(await readdir(dir,{recursive:true})).filter(n=>n.endsWith('.css'));
assert.ok(names.length);
const style=(await Promise.all(names.map(n=>readFile(path.join(dir,n),'utf8')))).join('\n');
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined});
try {
  for (const width of [393,1440]) {
    const page=await browser.newPage({viewport:{width,height:900}});
    page.setDefaultTimeout(5000);
    const errors=[], posts=[], confirmations=[];
    page.on('pageerror',e=>{errors.push(e.message);console.error(e.stack);});
    page.on('dialog',async dialog=>{confirmations.push(dialog.message());await dialog.accept();});
    const agent={id:'agent',balance:1700,minBalance:300};
    const profiles=[{id:'plan',name:'باقة المختبر',validityUnit:'DAYS',validityValue:1}];
    const today = {count:2, income:1000, total:100, unestablishedCount:0, missingSalePrices:0, missingFees:0, missingCosts:0};
    const stats = {today, currentMonth:{...today,total:350}, allTime:{...today,total:750}, waiting:4, used:6};
    let revision=0, lastQuote;
    await page.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url());
      if(url.pathname==='/')return route.fulfill({
        contentType:'text/html; charset=utf-8',
        body:'<!doctype html><html lang="ar" dir="rtl"><meta name="viewport" content="width=device-width,initial-scale=1"><body><div id="root"></div></body></html>',
      });
      if(url.pathname.startsWith('/api/agent/')) {
        assert.equal(req.headers()['x-hadramout-agent'],'10000000-0000-4000-8000-000000000001');
        assert.equal(req.headers().authorization,undefined);
      }
      if(url.pathname==='/api/company/info')return route.fulfill({json:{data:{}}});
      if(url.pathname==='/api/agent/dashboard')return route.fulfill({json:{agent,profiles,stats}});
      if(url.pathname!=='/api/agent/generate-voucher')return route.abort();
      if(req.method()==='POST'){
        posts.push(req.postDataJSON());
        if(posts.length===1) return route.fulfill({status:409,json:{error:'تغيّر عرض السعر'}});
        agent.balance=200;
        return route.fulfill({json:{vouchers:Array.from({length:10},(_,i)=>({id:String(i),code:'DEMO_ONLY_'+i,profileName:profiles[0].name})),batchCode:'AGENT-FIXTURE',cost:1500,newBalance:200,replayed:false}});
      }
      const quantity=Number(url.searchParams.get('quantity'));
      const remaining=agent.balance-150*quantity;
      const deficit=Math.max(0,agent.minBalance-remaining);
      lastQuote={id:'fixture'+(++revision),agentId:'agent',routerId:'router',profileId:'plan',profileName:profiles[0].name,
        quantity,version:'demo',sellingPrice:200,costPrice:150,margin:50,resellerFee:50,totalCost:150*quantity,
        balance:agent.balance,minBalance:agent.minBalance,remaining,deficit,eligible:deficit===0};
      return route.fulfill({json:{quote:lastQuote}});
    });
    await page.goto('http://localhost/');
    await page.addStyleTag({content:style});
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    const amount=page.getByRole('spinbutton').first();
    const button=page.getByRole('button',{name:'إنشاء كروت',exact:true});
    const refresh=page.getByRole('button',{name:'تحديث العرض',exact:true});
    // The same two 500 YER vouchers earn a commission of just 50 each.
    const card = name => page.locator('.ao-stat').filter({has:page.getByText(name,{exact:true})});
    const reload = async () => {
      const response=page.waitForResponse(r=>r.url().includes('/api/agent/dashboard?'));
      await page.getByRole('button',{name:'إعادة التحميل'}).click();
      await response;
    };
    await card('مبيعات اليوم').getByText('1,000 ر.ي',{exact:true}).waitFor();
    await card('عمولة اليوم').getByText('100 ر.ي',{exact:true}).waitFor();
    await card('عمولة هذا الشهر').getByText('350 ر.ي',{exact:true}).waitFor();
    await card('إجمالي العمولة').getByText('750 ر.ي',{exact:true}).waitFor();
    const complete={...today};
    Object.assign(today,{count:3,unestablishedCount:1,missingSalePrices:1,total:125,
      incompleteVouchers:[{id:'fixture',code:'DEMO_GAP',sellingPrice:null,resellerFee:25,missingCost:false}]});
    await reload();
    await page.getByText(/أسعار بيع \(1\)/).waitFor();
    await card('مبيعات اليوم').getByText('1,000 ر.ي',{exact:true}).waitFor();
    await card('عمولة اليوم').getByText('125 ر.ي',{exact:true}).waitFor();
    await page.locator('summary').filter({hasText:'سجلات اليوم'}).click();
    await page.getByText('DEMO_GAP',{exact:true}).waitFor();
    assert.ok(await page.locator('body').evaluate(el=>el.scrollWidth<=innerWidth+1));
    Object.assign(today,{count:1,income:0,total:0});
    await reload();
    await card('مبيعات اليوم').getByText('غير موثّق',{exact:true}).waitFor();
    await card('عمولة اليوم').getByText('0 ر.ي',{exact:true}).waitFor();
    Object.assign(today,complete,{incompleteVouchers:[]});
    await reload();
    await page.getByText(/أسعار بيع \(1\)/).waitFor({state:'hidden'});
    console.log('PASS agent RTL '+width+'px, sales 1,000 vs fee 100, scoped gaps, unknown price vs zero commission.');
    await amount.fill('10');
    await page.getByText(/ينقصك 100/).waitFor();
    assert.ok(await button.isDisabled());
    assert.equal(posts.length,0);
    const values=await page.locator('[aria-live] dd').allTextContents();
    assert.deepEqual(values.map(v=>v.split(' ')[0]),['200','150','50','1,500','1,700','300','200','50']);
    assert.ok(await page.locator('body').evaluate(el=>el.scrollWidth<=innerWidth+1));
    agent.minBalance=0;
    await refresh.click();
    await button.click();
    assert.equal(posts.length,1);
    assert.equal(posts[0].quote.totalCost,1500);
    assert.match(confirmations[0],/1,500/);
    assert.match(confirmations[0],/200/);
    await button.click();
    await page.getByText('DEMO_ONLY_0').waitFor();
    await page.getByText('AGENT-FIXTURE').waitFor();
    assert.equal(posts.length,2);
    assert.notEqual(posts[0].quote.id,posts[1].quote.id);
    assert.equal(posts[1].quote.remaining,200);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('PASS actual agent dashboard + fixture API, RTL '+width+'px, 10 × 150, 100 shortfall, stale 409, fresh confirmation, 200 remaining.');
  }
} finally { await browser.close(); }
