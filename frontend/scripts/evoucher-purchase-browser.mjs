// Actual checkout component and compiled CSS, with a synthetic local API and no delivery.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {fileURLToPath} from 'node:url';
import {readFile,readdir} from 'node:fs/promises';
import path from 'node:path';
const root = fileURLToPath(new URL('../',import.meta.url));
const stubs = {
  'next/navigation': 'export const useRouter=()=>({push: dest=> window.dest = dest})',
  '@/lib/sweetalert': 'export const showWarning=alert, showError=msg=> window.err=msg',
};
const app=await build({
  stdin:{contents:`import React from 'react'; import {createRoot} from 'react-dom/client';
    import Page from './src/app/evoucher/page'; createRoot(document.getElementById("root")).render(<Page/>);`, loader:'tsx',resolveDir:root},
  bundle:true,write:false,jsx:'automatic',tsconfig:path.join(root,'tsconfig.json'),
  define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'mock',setup(b){
    b.onResolve({filter:/.*/},a=>Object.hasOwn(stubs,a.path)?{path:a.path,namespace:'mock'}:undefined);
    b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:stubs[a.path],loader:'js'}));
  }}]
});
const chunks=path.join(root,'.next/static/chunks');
const styles=(await readdir(chunks,{recursive:true})).filter(f=>f.endsWith('.css'));
assert.ok(styles.length);
const css=(await Promise.all(styles.map(s=>readFile(path.join(chunks,s),'utf8')))).join('\n');
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,headless:true});
try {
 for(const width of [393,1440]) {
  const page=await browser.newPage({viewport:{width,height:880}});
  const calls=[];let price=200;
  page.setDefaultTimeout(4500);
  await page.route('**/*', route=>{
   const url=new URL(route.request().url());
   if(url.host!=='checkout.test')return route.abort();
   if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><style>'+css+'</style><div id="root"></div><script src="/app.js"></script></html>'});
   if(url.pathname==='/app.js')return route.fulfill({contentType:'application/javascript',body:app.outputFiles[0].text});
   if(url.pathname==='/api/company/info')return route.fulfill({json:{}});
   if(url.pathname==='/api/evoucher/profiles')return route.fulfill({json:{profiles:[{id:'p',name:'اليومية',speed:'2M',validityValue:1,validityUnit:'DAYS',sellingPrice:price}]}});
   if(url.pathname==='/api/evoucher/purchase'){
    calls.push(route.request().postDataJSON());
    if(calls.length===1){price=250;return route.fulfill({status:409,json:{error:'تغيّر السعر'}});}
    if(calls.length===2)return route.abort();
    return route.fulfill({json:{replayed:true,order:{paymentLink:'/fixture'}}});
   }
   return route.abort();
  });
  await page.goto('https://checkout.test/');
  const choose=page.getByRole('button',{name:'اختيار اليومية'});
  const pay=page.getByRole('button',{name:'اشتر الآن'});
  await choose.click();
  await page.getByLabel('الاسم الكامل').fill('مشترك تجريبي');
  await page.locator('input[value="whatsapp"]').check();
  await page.getByLabel('رقم الواتساب').fill('000000000');
  await pay.click();
  await page.getByText('250 ر.ي').waitFor();
  assert.ok(await pay.isDisabled());
  await choose.click();await pay.click();
  await page.waitForFunction(()=>window.err?.includes('لم يصل'));
  await pay.click();await page.waitForFunction(()=>window.dest==='/fixture');
  assert.deepEqual(calls.map(x=>x.expectedSellingPrice),[200,250,250]);
  assert.match(calls[1].requestKey,/^[0-9a-f]{64}$/);
  assert.notEqual(calls[0].requestKey,calls[1].requestKey);
  assert.deepEqual(calls[1],calls[2]);
  assert.ok(await page.evaluate(()=>document.body.scrollWidth<=innerWidth+1));
  console.log('PASS M13',width,'RTL, repricing requires reselection, lost reply retries identical request, one checkout destination.');
  await page.close();
 }
}finally{await browser.close();}
