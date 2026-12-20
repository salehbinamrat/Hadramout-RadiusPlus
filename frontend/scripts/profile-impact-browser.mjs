// Confirm profile impact before edits and deletions, using synthetic API responses.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {readFile,readdir} from 'node:fs/promises';
import path from 'node:path';

const frontend = path.resolve(process.argv[2] || '.', 'frontend');
const fixtures={

  '@/hooks/useTranslation':"export const useTranslation=()=>({t:s=>s})",
  '@/lib/api/hooks':`
   export const buildQueryKey=p=>[p];
   export const useApiQuery=()=>({data:{profiles:[{id:'1',updatedAt:'now',name:'باقة',costPrice:100,sellingPrice:200,resellerFee:100,speed:'2M/2M',validityValue:1,validityUnit:'DAYS',sharedUsers:1,isActive:true,agentAccess:true,eVoucherAccess:true}]}});
   export const useQueryClient=()=>({invalidateQueries:()=>{}});
  `,
  '@/lib/api':`
   export const apiAdmin=async(p,o)=>{
     if(p.includes('/impact?'))return {updatedAt:'now',name:'باقة',snapshot:'abc',local:2,total:0,active:0,sold:0,waiting:0,paused:0,expired:0,orders:0,speed:'2M/2M',sellingPrice:200};
     if(o.method==='DELETE'&&p.endsWith('expectedImpact=abc'))window.deleted=true;
     if(o.method==='PUT'&&JSON.parse(o.body).expectedImpact==='abc')window.edited=true;
     return {};
   }
  `,
  'next/link':"import React from 'react';export default function Link({children,href,...props}){return React.createElement('a',{href,...props},children)}",
  '@/hooks/useTheme':"export const useTheme=()=>({theme:'light',setTheme:()=>{},resolvedTheme:'light'});",
};
const bundle=await build({
  stdin:{contents:"import {createRoot} from 'react-dom/client';import Page from './src/app/admin/hotspot/profile/page';createRoot(document.getElementById('root')).render(<Page/>);",resolveDir:frontend,loader:'tsx'},
  bundle:true,write:false,jsx:'automatic',platform:'browser',format:'iife',
  tsconfig:path.join(frontend,'tsconfig.json'),
  define:{'process.env.NODE_ENV':'"production"','process.env.NEXT_PUBLIC_API_URL':'""'},
  plugins:[{name:'fixture-apis',setup(b){
    b.onResolve({filter:/.*/},args=>Object.hasOwn(fixtures,args.path)?{path:args.path,namespace:'fixture'}:null);
    b.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:fixtures[args.path],loader:'js',resolveDir:frontend}));
  }}],
});
const dir=path.join(frontend,'.next/static/chunks');
const styles=(await readdir(dir,{recursive:true})).filter(p=>p.endsWith('.css'));
assert.ok(styles.length,'Build the frontend to generate CSS first.');
const css=(await Promise.all(styles.map(p=>readFile(path.join(dir,p),'utf8')))).join('\n');
const server=createServer((req,res)=>{
  if(req.url==='/bundle.js'){res.writeHead(200,{'content-type':'text/javascript'});return res.end(bundle.outputFiles[0].text);}
  if(req.url==='/style.css'){res.writeHead(200,{'content-type':'text/css'});return res.end(css);}
  res.writeHead(200,{'content-type':'text/html; charset=utf-8'});
  res.end('<!doctype html><html lang="ar" dir="rtl"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body><div id="root"></div><script src="/bundle.js"></script></body></html>');
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined});
try{
  for(const width of [393,1440]){
    const page=await browser.newPage({viewport:{width,height:900}});

    page.setDefaultTimeout(4500);
    page.on('pageerror',e=>console.log(e.message));
    const confirmations=[];
    page.on('dialog',d=>{confirmations.push(d.message());d.accept()});
    await page.route('**/api/voucher-templates',r=>r.fulfill({json:[]}));
    await page.goto('http://127.0.0.1:'+server.address().port);
    if(width===393) await page.getByText('بطاقات',{exact:true}).click();
    await page.getByTitle('تعديل الباقة').filter({visible:true}).first().click();
    await page.locator('button[type=submit]').click();
    await page.waitForFunction(()=>window.edited);
    await page.getByTitle('حذف الباقة').filter({visible:true}).first().click();
    await page.waitForFunction(()=>window.deleted);
    assert.equal(confirmations.length,2);
    assert.ok(confirmations.every(x=>x.includes('النشطة 2')));
    console.log('PASS',width,'confirmed counts, speed, price and guarded delete.');
    await page.close()
  }
}finally{await browser.close();server.close()}
