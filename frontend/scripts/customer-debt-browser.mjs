// After frontend build: run with esbuild, Playwright and a local Chromium.
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readdir, readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const frontend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixture = {
  'next/navigation': `
    const router = { push: path => location.assign(path) }
    export const useRouter = () => router
    export const useSearchParams = () => new URLSearchParams(location.search)
  `,
  '@/lib/api': `
    export class ApiError extends Error {}
    export const apiCustomer = async (path, options) => {
      if (!path.startsWith('/api/customer/invoices?') || options) throw new Error('Read-only fixture')
      const p = new URL(path, location.href).searchParams
      const id = p.get('invoiceId')
      const due = { id:'due', invoiceNumber:'INV-DUE-051', status:'OVERDUE', amount:4500,
        dueDate:'2025-02-01T00:00:00Z', invoiceType:'MONTHLY', canSubmitProof:true, canPayOnline:true }
      const recent = { ...due, id:'paid', invoiceNumber:'INV-PAID', status:'PAID', amount:3000 }
      const cancelled = { ...due, id:'cancel', invoiceNumber:'INV-CANCEL', status:'CANCELLED' }
      const waiting = { ...due, id:'wait', invoiceNumber:'INV-WAIT', manualPaymentStatus:'pending' }
      const selected = [due, recent, cancelled, waiting].find(i => i.id === id)
      const invoices = id ? selected ? [selected] : [] : p.get('status') === 'paid' ? [recent] : [cancelled, recent]
      return { success:true, data:{ invoices, oldestOpenInvoice:due, pagination:{ page:1, limit:10, total:invoices.length, totalPages:1 } } }
    }
  `,
  '@/lib/invoice-print': 'export function printInvoiceStandard(){} export function printInvoiceThermal(){}',
};
const bundle = await build({
  stdin: { resolveDir: frontend, loader:'tsx', contents:`
    import React from 'react';
    import {createRoot} from 'react-dom/client';
    import Page from './src/app/customer/invoices/page';
    import {CyberToastProvider} from './src/components/cyberpunk/CyberToast';
    localStorage.setItem('customer_token', 'fixture');
    createRoot(document.getElementById('root')).render(<CyberToastProvider><Page/></CyberToastProvider>);
  ` },
  bundle:true, write:false, jsx:'automatic', platform:'browser',
  tsconfig: path.join(frontend,'tsconfig.json'),
  define:{'process.env.NODE_ENV':'"production"', 'process.env.NEXT_PUBLIC_TIMEZONE':'"Asia/Aden"', 'process.env.NEXT_PUBLIC_API_URL':'""'},
  plugins: [{ name:'fixture', setup(b) {
    b.onResolve({filter:/.*/}, args => Object.hasOwn(fixture,args.path) ? { path:args.path, namespace:'test' } : undefined);
    b.onLoad({filter:/.*/,namespace:'test'},args=>({ contents:fixture[args.path], loader:'js', resolveDir:frontend }));
  } }],
});
const chunks = path.join(frontend,'.next/static/chunks');
const files = (await readdir(chunks, {recursive:true})).filter(p=>p.endsWith('.css'));
assert.ok(files.length);
const css = (await Promise.all(files.map(p => readFile(path.join(chunks,p),'utf8')))).join('\n');
const browser = await chromium.launch({headless:true, executablePath:process.env.CHROMIUM_PATH || undefined});
try {
  for (const width of [393,1440]) {
    const page = await browser.newPage({viewport:{width,height:900}});
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on('pageerror', e=>errors.push(e.message));
    await page.route('**/*', route=>{
      const url = new URL(route.request().url());
      if (url.hostname !== 'localhost') return route.abort();
      if (url.pathname === '/page.js') return route.fulfill({contentType:'text/javascript',body:bundle.outputFiles[0].text});
      if (url.pathname === '/app.css') return route.fulfill({contentType:'text/css',body:css});
      if (url.pathname === '/api/company/info') return route.fulfill({json:{success:true,data:{bankAccounts:[]}}});
      return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><body><div id="root"></div><script src="/page.js"></script></body></html>'});
    });
    const check = async (q,label,count)=>{
      await page.goto('http://localhost/customer/invoices'+q);
      await page.getByText(label,{exact:true}).waitFor();
      assert.equal(await page.getByText('إرسال الإثبات',{exact:true}).count(),count);
      assert.equal(await page.getByText('الدفع الإلكتروني',{exact:true}).count(),count);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'horizontal overflow');
    };
    await check('','أقدم استحقاق',1);
    assert.equal(await page.getByText('INV-DUE-051',{exact:true}).count(),1);
    await page.getByRole('button',{name:'مسددة',exact:true}).click();
    await page.getByText('أقدم استحقاق',{exact:true}).waitFor({state:'hidden'});
    assert.equal(await page.getByText('إرسال الإثبات',{exact:true}).count(),0);
    await check('?invoiceId=due','INV-DUE-051',1);
    await check('?invoiceId=cancel','ملغاة',0);
    await check('?invoiceId=wait','INV-WAIT',0);
    await check('?invoiceId=gone','لا توجد فواتير',0);
    assert.deepEqual(errors,[]);
    console.log('PASS customer invoices RTL',width,'old debt, paid filter, direct link, cancelled, pending review, missing invoice.');
    await page.close();
  }
} finally { await browser.close(); }
