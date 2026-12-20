// Run from the repo root after a frontend build with Playwright and esbuild.
// Real upgrade component + HTTP client, anonymous local fixtures only.
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const frontend = path.resolve(process.argv[2] ?? '.', 'frontend');
const bundle = await build({
  stdin: { loader: 'tsx', resolveDir: frontend, contents: `
    import {createRoot} from 'react-dom/client';
    import Page from './src/app/customer/upgrade/page';
    import {registerGlobalToast} from './src/lib/sweetalert';
    registerGlobalToast(t => window.notice = t.description);
    localStorage.setItem('customer_token', 'fixture');
    createRoot(document.getElementById('root')).render(<Page/>);
  ` },
  bundle: true, jsx: 'automatic', write: false, tsconfig: path.join(frontend, 'tsconfig.json'),
  define: { 'process.env': '{}', 'process.env.NODE_ENV': '"production"' },
  plugins: [{ name: 'test-router', setup(b) {
    b.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: 'router', namespace: 'stub' }));
    b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
      contents: 'const router={push(path){window.target = path}}; export const useRouter=()=>router;',
    }));
    b.onResolve({ filter: /^@\/lib\/api$/ }, () => ({ path: path.join(frontend, 'src/lib/api/client.ts') }));
  } }],
});
const dir = path.join(frontend, '.next/static/chunks');
const names = (await readdir(dir, { recursive: true })).filter(p => p.endsWith('.css'));
assert.ok(names.length);
const css = (await Promise.all(names.map(n => readFile(path.join(dir, n), 'utf8')))).join('\n');
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined });
try {
  for (const width of [360, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 920 } });
    page.setDefaultTimeout(5000);
    const errors = [], posts = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.hostname !== 'localhost') return route.abort();
      switch (url.pathname) {
        case '/': return route.fulfill({ contentType: 'text/html; charset=utf-8',
          body: '<!doctype html><html dir="rtl" lang="ar"><meta charset="utf-8"><body><div id="root"></div></body></html>' });
        case '/api/customer/me': return route.fulfill({ json: { success: true, user: {
          expiredAt: '2027-01-01T00:00:00Z', profile: { id: 'old', name: 'الحالية', price: 1000 },
        } } });
        case '/api/public/profiles': return route.fulfill({ json: { success: true, profiles: [
          { id: 'a', name: 'باقة قديمة', price: 2000 },
          { id: 'b', name: 'باقة مختبر', price: posts.length ? 5005 : 5000, displayPrice: posts.length ? 5506 : 5500, ppnRate: 10 },
        ] } });
        case '/api/public/payment-gateways': return route.fulfill({ json: { success: true, gateways: [], yemenProviders: [{ code: 'kuraimi' }] } });
        case '/api/customer/upgrade-package':
          posts.push(request.postDataJSON());
          if (posts.length === 1) return route.fulfill({ status: 409, json: { error: 'راجع المبلغ' } });
          return route.fulfill({ json: { success: true, invoice: { id: 'test', invoiceNumber: 'INV-LAB', amount: 5506 } } });
        default: return route.abort();
      }
    });
    await page.goto('http://localhost/');
    await page.addStyleTag({ content: css });
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const plan = page.getByRole('button').filter({ hasText: 'باقة مختبر' });
    const submit = page.getByRole('button', { name: 'إنشاء فاتورة' });
    await plan.getByText(/5,500 ر.ي/).waitFor();
    await page.getByText(/2,000 ر.ي/).waitFor();
    assert.equal(await page.getByText(/5,000 ر.ي/).count(), 0);
    await plan.click();
    assert.equal(await page.getByRole('button', { name: 'ادفع الآن' }).count(), 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await submit.click();
    await plan.getByText(/5,506 ر.ي/).waitFor();
    assert.equal(await submit.count(), 0);
    await plan.click();
    await submit.click();
    await page.waitForFunction(() => !!window.notice);
    assert.match(await page.evaluate(() => window.notice), /INV-LAB.*5,506 ر.ي/);
    assert.equal(await page.evaluate(() => window.target), '/customer/invoices?invoiceId=test');
    assert.deepEqual(posts, [{ packageId: 'b', expectedAmount: 5500 }, { packageId: 'b', expectedAmount: 5506 }]);
    assert.deepEqual(errors, []);
    console.log('PASS RTL upgrade', width, 'legacy price, 5500, stale quote, reselect 5506, no gateway, invoice by id');
    await page.close();
  }
} finally { await browser.close(); }
