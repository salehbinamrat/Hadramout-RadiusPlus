// Run after tests/router-diagnostics.lab.ts with the same ROUTER_DIAGNOSTICS_FIXTURES directory.
// Chromium receives fixture responses only. No real network requests reach a router or a server.
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const directory = process.env.ROUTER_DIAGNOSTICS_FIXTURES;
assert.ok(directory);
const fixtures = {};
for (const key of ['basic', 'failed', 'partial', 'complete', 'no-history']) {
  fixtures[key] = JSON.parse(await readFile(path.join(directory, key + '.json'), 'utf8'));
}
const stubs = {
  '@/hooks/usePermissions': 'export const usePermissions=()=>({hasPermission:()=>true,loading:false,isSuperAdmin:true});',
  '@/components/cyberpunk/CyberToast': 'export const useToast=()=>({addToast:()=>{}});',
  '@/components/MapPicker': 'export default function MapPicker(){return null}',
  '@/lib/sweetalert': 'export const showSuccess=()=>{},showError=()=>{},showConfirm=async()=>false;',
  '@/lib/api/pppoe': 'export const pppoeApi={};',
  '@/lib/api': "export async function apiAdmin(url){ if(url==='/api/network/routers/status')return {statusMap:{}}; throw Error(url); }",
  '@/lib/api/hooks': `
    const routers=['شبكة ألف','شبكة باء'].map((name,i)=>({
      id:i?'router-b':'router-a', name, nasname:'192.0.2.'+(5+i), ipAddress:'192.0.2.'+(5+i),
      shortname:'site-'+i, authMode:'radius', type:'mikrotik', isActive:true, port:8728, ports:1812,
      createdAt:'2026-01-01T00:00:00Z'
    }));
    const data={routers,vpnClients:[]};
    export const useApiQuery=()=>({data,isLoading:false}),useQueryClient=()=>({}),buildQueryKey=()=>[],useApiMutation=()=>({});
  `,
};
const bundle = await build({
  stdin: {
    resolveDir: root, loader: 'tsx', contents: `
      import { createRoot } from 'react-dom/client';
      import Page from './src/app/admin/network/routers/page';
      createRoot(document.getElementById('root')).render(<Page/>);`,
  },
  bundle: true, write: false, jsx: 'automatic', platform: 'browser', format: 'iife',
  tsconfig: path.join(root, 'tsconfig.json'),
  define: { 'process.env': '{}', 'process.env.NODE_ENV': '"production"', 'process.env.NEXT_PUBLIC_API_URL': '""' },
  plugins: [{ name: 'fixtures', setup(b) {
    b.onResolve({filter: /^@\//}, ({path}) => Object.hasOwn(stubs,path) ? {path,namespace:'stub'} : undefined);
    b.onLoad({filter: /.*/, namespace:'stub'}, ({path}) => ({contents:stubs[path],loader:'js',resolveDir:root}));
  } }],
});
const chunks = process.env.DIAGNOSTICS_CSS_DIR || path.join(root, '.next/static/chunks');
const styles = (await readdir(chunks, {recursive:true})).filter(p=>p.endsWith('.css'));
assert.ok(styles.length);
const css = (await Promise.all(styles.map(p => readFile(path.join(chunks,p),'utf8')))).join('\n');
const browser = await chromium.launch({headless:true, executablePath:process.env.CHROMIUM_PATH || undefined});
try {
  for (const width of [393, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 850 }, serviceWorkers: 'block' });
    page.setDefaultTimeout(6000);
    let deep = 'failed';
    const failures = [], calls = [];
    page.on('pageerror', e => { failures.push(e.message); console.error(e.message); });
    await page.addInitScript(() => {
      const send = window.fetch;
      window.fetch = async (url,init) => {
        if (!window.hold || !String(url).includes('/diagnostics')) return send(url,init);
        window.hold = false;
        const res = await send(url,{...init, signal:undefined});
        await new Promise(resolve => { window.release = resolve; });
        return res;
      };
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copied=text;}}});
    });
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      const respond = (contentType,body) => route.fulfill({contentType,body});
      if (url.pathname === '/') return respond('text/html; charset=utf-8',
        '<!DOCTYPE html><html lang="ar" dir="rtl"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body><div id="root"></div><script src="/app.js"></script></body></html>');
      if (url.pathname === '/app.js') return respond('text/javascript',bundle.outputFiles[0].text);
      if (url.pathname === '/style.css') return respond('text/css',css);
      if (url.pathname.endsWith('/diagnostics')) {
        calls.push([route.request().method(),url.pathname,url.search]);
        const second = url.pathname.includes('/router-b/');
        const data = structuredClone(fixtures[second ? 'no-history' : url.search ? deep : 'basic']);
        if (second) Object.assign(data.data,{routerId:'router-b',routerName:'شبكة باء'});
        return route.fulfill({json:data});
      }
      if (url.pathname.startsWith('/api/')) failures.push(url.pathname);
      return route.abort();
    });
    await page.goto('http://127.0.0.1/');
    const open = name => page.getByRole('button',{name:'تشخيص الراوتر '+name,exact:true}).click();
    const modal = page.getByRole('dialog',{name:'معالج تشخيص الراوتر وRADIUS'});
    const button = name => modal.getByRole('button',{name,exact:true});
    await open('شبكة ألف');
    await modal.getByText('منفذ MikroTik API',{exact:true}).waitFor();
    assert.equal(await page.locator('form').count(),0);
    assert.deepEqual(calls,[['GET','/api/network/routers/router-a/diagnostics','']]);
    for (deep of ['failed','partial','complete']) {
      await button('فحص عميق لـ RouterOS (قراءة فقط)').click();
      await modal.getByText(fixtures[deep].data.overallSummaryAr,{exact:true}).waitFor();
      if (deep === 'failed') assert.match(await modal.innerText(),/آخر 30 دقيقة/);
      if (deep === 'partial') await modal.getByText('غير مدعوم',{exact:true}).waitFor();
      if (process.env.ROUTER_DIAGNOSTICS_CAPTURE && deep === 'partial') {
        await page.screenshot({path:path.join(directory,'diagnostics-'+width+'.png')});
      }
      assert.equal(await modal.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
      assert.deepEqual(calls.at(-1),['GET','/api/network/routers/router-a/diagnostics','?deep=1']);
    }
    await page.evaluate(()=>{window.hold=true;});
    await button('تحديث الفحص').click();
    await page.waitForFunction(()=>!!window.release);
    await page.keyboard.press('Escape');
    await open('شبكة باء');
    await modal.getByText('العدد غير متاح',{exact:true}).waitFor();
    await page.evaluate(()=>window.release());
    await button('نسخ التقرير المنقّى').click();
    const copied = await page.evaluate(()=>window.copied);
    assert.match(copied,/شبكة باء/);
    assert.match(copied,/الجلسات المفتوحة: غير متاح/);
    assert.doesNotMatch(copied,/شبكة ألف|private-secret/);
    await modal.getByRole('button',{name:'إغلاق'}).last().click();
    assert.equal(await modal.count(),0);
    assert.deepEqual(failures,[]);
    console.log('PASS ش02',width,'px, independent dialog, failed/partial/complete, switch during pending read and copy without false zeroes.');
    await page.close();
  }
} finally {
  await browser.close();
}
