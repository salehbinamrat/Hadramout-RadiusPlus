// Run with node after the frontend CSS build. All network responses are fixtures.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../',import.meta.url));
const labels = JSON.parse(await readFile(path.join(root,'src/locales/ar.json'),'utf8')).techPortal;
const mocks = {
  '@/components/cyberpunk/CyberToast':'const addToast=()=>{}; export const useToast=()=>({addToast})',
  '@/components/field/CustomerDetailSheet':'export default function Detail(){return null}',
  '@/lib/timezone':'export const formatWIB=()=>"12:00"',
  '@/hooks/useTranslation':'const labels='+JSON.stringify(labels)+'; export const useTranslation=()=>({t:key=>labels[key.split(".")[1]]??key})',
};
const bundle = await build({
  stdin:{resolveDir:root,loader:'tsx',contents:`
    import {createRoot} from 'react-dom/client';
    import Monitor from './src/app/technician/(portal)/monitor/page';
    import Offline from './src/app/technician/(portal)/offline/page';
    const Page=location.pathname==='/offline'?Offline:Monitor;
    createRoot(document.getElementById('root')).render(<Page/>);`},
  bundle:true, write:false, jsx:'automatic', platform:'browser', format:'iife',
  tsconfig:path.join(root,'tsconfig.json'),
  define:{'process.env.NODE_ENV':'"production"','process.env.NEXT_PUBLIC_API_URL':'""'},
  plugins:[{name:'fixtures',setup(b){
    b.onResolve({filter:/.*/},({path})=>Object.hasOwn(mocks,path)?{path,namespace:'mock'}:undefined);
    b.onLoad({filter:/.*/,namespace:'mock'},({path})=>({contents:mocks[path],loader:'js',resolveDir:root}));
  }}],
});
const chunks = path.join(root,'.next/static/chunks');
const css = (await readdir(chunks,{recursive:true})).filter(p=>p.endsWith('.css'));
const styles = (await Promise.all(css.map(file=>readFile(path.join(chunks,file),'utf8')))).join('\n');
assert.ok(styles.length);
const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined});
try {
  for(const width of [393,1440]) for(const view of ['monitor','offline']){
    const page=await browser.newPage({viewport:{width,height:900}});
    page.setDefaultTimeout(4000);
    const online=view==='monitor', n=online?301:101;
    const rows=Array.from({length:n},(_,i)=>({
      id:String(i), uniqueId:String(i), username:'user-'+(i+1),
      name:'مشترك '+(i+1), customerName:'مشترك '+(i+1), source:'radius', connection:'offline',
      routerName:'حضرموت', framedIp:'192.0.2.5', uptimeSec:3600, download:'5 MB', upload:'2 MB',
    }));
    let fail=true;
    const calls=[];
    await page.route('**/*', async route=>{
      const req=route.request(), url=new URL(req.url());
      if(req.isNavigationRequest()) return route.fulfill({contentType:'text/html',body:'<!DOCTYPE html><html lang="ar" dir="rtl" class="'+(width===393?'dark':'')+'"><meta charset="utf-8"><body class="bg-background text-foreground p-4"><div id="root"></div></body></html>'});
      if(url.pathname!=='/api/technician/'+view) return route.abort();
      const p=url.searchParams, current=Number(p.get('page')), limit=Number(p.get('limit')), search=p.get('search');
      calls.push(url.search);
      if(search && fail){fail=false;return route.fulfill({status:503,json:{error:'تعذرت القراءة'}});}
      const matched=rows.filter(r=>!search||r.username===search);
      const result=matched.slice((current-1)*limit,current*limit);
      return route.fulfill({json:{
        stats:{online:301,offline:101,unknown:0,isolated:0,active:402,stopped:0,total:402},
        pagination:{page:current,limit,total:matched.length,totalPages:Math.ceil(matched.length/limit)},
        summary:{offline:matched.length,unknown:0,unreachableRouters:[]},
        users:result,sessions:result,isolatedCustomers:[],unreachableRouters:[],
      }});
    });
    await page.goto('https://fixture.invalid/'+view);
    await page.addStyleTag({content:styles});
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    const checkTargets = async () => assert.deepEqual(await page.locator('button:visible,input:visible,select:visible').evaluateAll(elements =>
      elements.filter(el=>el.offsetWidth<44 || el.offsetHeight<44).map(el=>[el.outerHTML.slice(0,120),el.offsetWidth,el.offsetHeight])),[]);
    await page.getByRole('button',{name:'2',exact:true}).waitFor();
    await checkTargets();
    await page.getByRole('button',{name:'2',exact:true}).click();
    await page.waitForFunction(()=>document.body.innerText.includes('مشترك '+(location.pathname==='/monitor'?31:51)));
    await page.getByRole('searchbox').fill('user-'+n);
    await page.getByText('إعادة المحاولة').waitFor();
    await checkTargets();
    await page.getByText('إعادة المحاولة').click();
    await page.waitForFunction(n=>document.body.innerText.includes('مشترك '+n),n);
    if (online) assert.match(await page.locator('body').innerText(), /ساعة/);
    await checkTargets();
    assert.equal(calls.at(-1),calls.at(-2));
    assert.equal(new URLSearchParams(calls.at(-1)).get('page'),'1');
    assert.ok(!await page.evaluate(()=>document.body.scrollWidth>innerWidth));
    if(process.env.TECH_SCREENSHOTS) await page.screenshot({path:path.join(process.env.TECH_SCREENSHOTS,'m22-'+view+'-'+width+'.png')});
    console.log(view,width,'page 2 → first-page search → retry →',n);
    await page.close();
  }
} finally {await browser.close();}
