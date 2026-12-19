// Run with a built frontend, esbuild and Playwright available.
// No provider traffic. The browser never follows the external draft URL.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = {
  '@/components/collector/ScopeFilter': 'export const ScopeFilter=()=>null,scopeQuery=()=>"";',
  '@/lib/invoice-print': 'export const printInvoiceStandard=()=>{},printInvoiceThermal=()=>{};',
  '@/lib/bluetooth-printer': 'export class BluetoothPrinter {}',
  '@/lib/sweetalert': 'export const showSuccess=()=>{},showError=msg=>window.warnings.push(msg),showWarning=showError;',
  '@/lib/api/client': `
    export class ApiError extends Error {}
    const invoices = [1,2].map(n=>({id:'bill-'+n,userId:'subscriber',invoiceNumber:'LAB-0'+n,amount:4500,
      dueDate:'2027-01-0'+n+'T00:00:00.000Z',status:'PENDING',collectionLabel:'تجديد',collectionKind:'RENEWAL'}));
    window.calls=[];window.warnings=[];
    export async function apiAdmin(path,options) {
      if (!options) return {users:[{id:'subscriber',name:'مشترك تجريبي',username:'test',phone:'700000000',
        status:'active',unpaid_amount:9000,unpaid_count:2,invoices}]};
      const body=JSON.parse(options.body);window.calls.push({path,body});
      return {invoiceId:body.invoiceId,invoiceNumber:body.expectedInvoiceNumber,phone:'967700000000',
        success:true,status:'paid',message:body.expectedInvoiceNumber+' '+(body.action||'')};
    }
  `,
};
const bundle = await build({
  stdin: {
    contents: `import {createRoot} from 'react-dom/client';
      import Page from './src/app/collector/(portal)/billing/page';
      createRoot(document.getElementById('root')).render(<Page/>);`,
    resolveDir: root, loader: 'tsx',
  },
  bundle: true, write: false, jsx: 'automatic', platform: 'browser', format: 'iife',
  tsconfig: path.join(root, 'tsconfig.json'),
  define: { 'process.env.NODE_ENV': '"production"', 'process.env.NEXT_PUBLIC_API_URL': '""' },
  plugins: [{name:'synthetic-api',setup(b) {
    b.onResolve({filter:/^@\//}, ({path})=> Object.hasOwn(fixtures,path) ? {path,namespace:'mock'} : undefined);
    b.onLoad({filter:/.*/,namespace:'mock'}, ({path})=>({contents:fixtures[path],loader:'js',resolveDir:root}));
  }}],
});
const chunks = path.join(root, '.next/static/chunks');
const css = (await readdir(chunks,{recursive:true})).filter(p=>p.endsWith('.css'));
assert.ok(css.length);
const styles = (await Promise.all(css.map(file => readFile(path.join(chunks,file),'utf8')))).join('\n');
const browser = await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined});
try {
  for (const width of [393,1440]) {
    const page = await browser.newPage({viewport:{width,height:900},permissions:['geolocation'],geolocation:{latitude:15,longitude:48}});
    const errors = [];
    page.on('pageerror', e=>errors.push(e.message));
    page.setDefaultTimeout(4500);
    await page.route('**/*', route => route.request().isNavigationRequest()
      ? route.fulfill({contentType:'text/html',body:'<!doctype html><html dir="rtl" lang="ar"><meta charset="utf-8"><body><div id="root"></div></body></html>'})
      : route.abort());
    await page.goto('https://collector.invalid/?q=test&userId=subscriber');
    await page.addStyleTag({content:styles});
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    const row = page.locator('li:visible').filter({hasText:'LAB-02'}).filter({hasNotText:'LAB-01'});
    const dialog = page.getByRole('dialog');
    const button = (el,name)=>el.getByRole('button',{name,exact:true});
    for (const [label,action] of [['تذكير واتساب','reminder'],['رابط الدفع','payment-link']]) {
      await button(row,label).click();
      const link = dialog.getByRole('link',{name:'فتح واتساب'});
      const target = new URL(await link.getAttribute('href'));
      assert.equal(target.searchParams.get('text'),'LAB-02 '+action);
      await button(dialog,'إلغاء').click();
    }
    await button(row,'وعد بالسداد').click();
    assert.match(await dialog.innerText(),/LAB-02/);
    await dialog.locator('#promise-date').fill(new Date(Date.now()+3*86400000).toISOString().slice(0,10));
    await button(dialog,'حفظ الوعد').click();
    await dialog.waitFor({state:'hidden'});
    await button(row,'سداد نقدي').click();
    assert.match(await dialog.innerText(),/LAB-02/);
    await button(dialog,'تأكيد السداد').click();
    await dialog.waitFor({state:'hidden'});
    const calls = await page.evaluate(()=>window.calls);
    assert.deepEqual(calls.map(c=>c.path.split('/').pop()),['invoice-draft','invoice-draft','promise','mark-paid']);
    for (const {body} of calls) {
      assert.equal(body.invoiceId,'bill-2');
      assert.equal(body.expectedInvoiceNumber,'LAB-02');
      assert.equal(body.expectedAmount,4500);
      assert.equal(body.expectedDueDate,'2027-01-02T00:00:00.000Z');
    }
    assert.deepEqual(await page.evaluate(()=>window.warnings),[]);
    assert.deepEqual(errors,[]);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth + 1));
    await page.close();
    console.log('PASS M16 RTL',width,'two equal invoices, all four actions target selected LAB-02, no external delivery.');
  }
} finally {
  await browser.close();
}
