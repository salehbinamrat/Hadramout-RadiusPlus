// Local, synthetic account and map permissions. No tile, ONT or router calls leave the browser.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {readFile,readdir} from 'node:fs/promises';
import path from 'node:path';

const frontend = path.resolve(process.argv[2] || '.', 'frontend');

const api = `
  export class ApiError extends Error {}
  export const onUnauthorized = () => {};
  const mode = new URLSearchParams(location.search).get('mode');
  export async function apiCustomer(url) {
    window.calls.push(url);
    if (url === '/api/customer/me') return {
      success: true, capabilities: mode === 'old' ? undefined :
        { wifi: { available: mode === 'enabled', reason: 'إدارة المودم غير مفعلة في موقع الاختبار.' } },
    };
    if (url === '/api/customer/wifi') return { success: false, reason: 'not_configured' };
    return {};
  }
  export async function apiAdmin(url, opts) {
    window.calls.push(url);
    if (opts?.method) throw Error('Unexpected map mutation');
    if (url.startsWith('/api/network/nodes')) return {
      success:true, scopeToken:mode, pagination:{page:1,limit:2000,total:1,totalPages:1,hasMore:false},
      capabilities: { connections: mode === 'global' }, data: [{
        id:'one', type:'ODC', code:'A', name:'نقطة اختبار', status:'active',
        latitude:window.center[0], longitude:window.center[1], metadata:{portCount:4},
      }],
    };
    if (url.startsWith('/api/customers/with-location')) return { success:true, scopeToken:mode, pagination:{page:1,limit:2000,total:0,totalPages:0,hasMore:false}, data:[] };
    if (url === '/api/network/connections') return { scopeToken:mode, connections:[] };
    throw Error(url);
  }
`;
const fixtures={
  '@/lib/tracking-default-map':"export const SUWAYRI_CENTER=[0,-1],SUWAYRI_ZOOM=10;",

  '@/app/admin/admin-context':`
    const mode = new URLSearchParams(location.search).get('mode');
    export const useAdminPermissions = () => mode === 'denied' ? [] :
      mode === 'global' ? ['network.view','customers.view'] : ['network.view'];
  `,
  '@/lib/api':api,
  '@/lib/api/client':api,
  'next/dynamic':"import React from 'react'; export default fn => React.lazy(fn);",
  'next/navigation':"const router={push:p=>location.assign(p+'?mode=enabled')};export const useRouter=()=>router; export const usePathname=()=>location.pathname;export const useSearchParams=()=>new URLSearchParams(location.search);",
  'next/image':'export default function Image(){return null}',
  '@/components/HadramoutBrand':'export const HadramoutBrand=()=>null;',
  '@/hooks/useApkRelease':'export const useApkRelease=()=>null;',
  '@/components/ao':'export const ThemeSwitcher=()=>null;',
  '@/components/cyberpunk':'export function CyberCard({children}){return children};export const CyberButton=CyberCard;',
  '@/components/push/SidebarPushToggle':'export default function Toggle(){return null}',
  '@/lib/sweetalert':'export const registerGlobalToast=()=>{},registerGlobalConfirm=()=>{},showConfirm=async()=>false;',
  '@/hooks/useTranslation':'export const useTranslation=()=>({t:k=>k});',
  '@tanstack/react-query':'const query={clear(){}};export const useQueryClient=()=>query;',
};
const bundle=await build({
  stdin:{contents:`
    import { createRoot } from 'react-dom/client';
    import MapPage from './src/app/admin/network/unified-map/page';
    import Layout from './src/app/customer/CustomerClientLayout';
    import Wifi from './src/app/customer/wifi/page';
    import { SUWAYRI_CENTER } from '@/lib/tracking-default-map';
    window.calls=[];
    window.center=SUWAYRI_CENTER;
    localStorage.setItem('customer_token','fixture');
    const customer = location.pathname.startsWith('/customer');
    createRoot(document.getElementById('root')).render(customer
      ? <Layout>{location.pathname === '/customer/wifi' ? <Wifi/> : null}</Layout>
      : <MapPage/>);
  `,resolveDir:frontend,loader:'tsx'},
  loader:{'.png':'dataurl','.css':'empty'},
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
    const errors=[];
    page.setDefaultTimeout(6000);
    page.on('pageerror',e=>errors.push(e.message));

    const base = 'http://127.0.0.1:' + server.address().port;
    await page.route('**/*', route => {
      const url = route.request().url();
      if (!url.startsWith(base)) return route.abort();
      if (url.includes('/api/public/company')) return route.fulfill({json:{success:false}});
      return route.continue();
    });
    const calls = () => page.evaluate(() => window.calls);
    page.on('pageerror', error => console.error(error.message));
    for (const mode of ['old', 'disabled']) {
      await page.goto(base+'/customer/wifi?mode='+mode);
      await page.getByText('إدارة الشبكة اللاسلكية', {exact:true}).waitFor();
      await page.getByText(/إعادة تشغيل المودم عن بُعد غير مدعومة/).waitFor();
      assert.equal(await page.getByRole('button',{name:'WiFi',exact:true,includeHidden:true}).count(),0);
      assert.ok(!(await calls()).some(p=>p.includes('/wifi') || p.includes('/reboot')));
    }
    await page.goto(base+'/customer?mode=enabled');
    const menu = page.getByRole('button',{name:'WiFi',exact:true,includeHidden:true});
    await menu.waitFor({state:'attached'});
    await menu.evaluate(b=>b.click());
    await page.getByText('لم تتم تهيئة GenieACS').waitFor();
    assert.equal((await calls()).filter(p=>p==='/api/customer/wifi').length,1);
    await page.goto(base+'/admin/network/unified-map?mode=denied');
    await page.getByText(/الخريطة تتطلب صلاحية/).waitFor();
    assert.deepEqual(await calls(),[]);
    for (const mode of ['site','global']) {
      await page.goto(base+'/admin/network/unified-map?addMode=true&nodeType=ODC&mode='+mode);
      await page.locator('.custom-marker').first().click();
      await page.getByRole('button',{name:'عرض التفاصيل'}).click();
      await page.getByText('عدد المنافذ').waitFor();
      const expected = ['/api/network/nodes?page=1&limit=2000'];
      if(mode==='global') expected.push('/api/customers/with-location?page=1&limit=2000','/api/network/connections');
      assert.deepEqual((await calls()).sort(),expected.sort());
    }
    assert.deepEqual(errors,[]);
    console.log('PASS',width,'RTL customer WiFi (legacy, disabled, enabled menu), scoped network map and read-only legacy URL');
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}
