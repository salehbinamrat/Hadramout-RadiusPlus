// Called by the invoice browser workflow. The session and every HTTP response
// are synthetic. Run the real permission hook, detail page, form and API client.
import assert from 'node:assert/strict';
import path from 'node:path';

export async function checkSubscriberInvoice({ frontend, browser, build, css }) {
  const mocks = {
    'next/navigation': 'export const useRouter=()=>({back(){},push(){}})',
    'next-auth/react': 'export const useSession=()=>window.session',
    '@/lib/sweetalert': 'export const showConfirm=()=>false, showError=()=>{}',
  };
  const bundle = await build({
    stdin: { loader: 'tsx', resolveDir: frontend, contents: `
      import {createRoot} from 'react-dom/client';
      import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
      import Detail from './src/app/admin/pppoe/users/[id]/page';
      const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
      const root=createRoot(document.getElementById('root'));
      window.render=(account,id='first')=>{
        window.session={status:'authenticated',data:{user:{id:account}}};
        root.render(<QueryClientProvider client={client}><Detail params={Promise.resolve({id})}/></QueryClientProvider>);
      };
      window.render('finance');` },
    bundle: true, write: false, jsx: 'automatic', platform: 'browser', format: 'iife',
    tsconfig: path.join(frontend, 'tsconfig.json'),
    define: { 'process.env': '{}', 'process.env.NODE_ENV': '"production"', 'process.env.NEXT_PUBLIC_API_URL': '""' },
    plugins: [{ name: 'session-fixture', setup(b) {
      b.onResolve({ filter: /.*/ }, ({ path }) => Object.hasOwn(mocks, path) ? { path, namespace: 'mock' } : undefined);
      b.onLoad({ filter: /.*/, namespace: 'mock' }, ({ path }) => ({ contents: mocks[path], loader: 'js' }));
    }}],
  });
  for (const width of [393, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, serviceWorkers: 'block' });
    page.setDefaultTimeout(5500);
    const errors = [], posts = [], blocked = [];
    const trigger = page.getByRole('button', { name: 'إنشاء فاتورة', exact: true });
    const dialog = page.getByRole('dialog', { name: 'إنشاء فاتورة لمشترك واحد' });
    const month = dialog.getByLabel('شهر الفوترة');
    const review = dialog.getByRole('button', { name: 'معاينة الفاتورة' });
    const issue = dialog.getByRole('button', { name: 'تأكيد الإصدار' });
    const subscriber = id => ({
      id, username: 'sample-' + id, name: 'المشترك ' + id, phone: '', status: 'active',
      createdAt: '2026-01-01T12:00:00Z', profile: { id: 'plan', name: 'عشرة ميجا', groupName: 'lab' },
    });
    let reads = 0;
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', async route => {
      const request = route.request(), { origin, pathname } = new URL(request.url());
      if (origin !== 'http://localhost') {
        blocked.push(origin + pathname);
        return route.abort();
      }
      const send = (json, status=200) => route.fulfill({ status, json });
      if (pathname === '/') return route.fulfill({ contentType: 'text/html',
        body: '<!doctype html><html dir="rtl" lang="ar"><meta charset="utf-8"><body><div id="root"></div></body></html>' });
      // Injected styles resolve relative ../media URLs at /media. Some builds emit absolute URLs.
      if (request.resourceType() === 'font' &&
          /^\/(?:_next\/static\/)?media\/[A-Za-z0-9_.-]+\.(?:ttf|woff2?)$/.test(pathname)) {
        return route.fulfill({ path: path.join(frontend, '.next/static/media', path.basename(pathname)) });
      }
      if (pathname.endsWith('/permissions')) {
        if (pathname.includes('/denied/')) return send({ error: 'لا توجد صلاحية' }, 403);
        return send({ success: true, userId: decodeURIComponent(pathname.split('/').at(-2)), permissions: ['customers.view','invoices.create','invoices.view'] });
      }
      if (pathname.endsWith('/billing')) {
        reads++;
        return send({ total: 0, invoices: [], unpaidAmount: 0, unpaidCount: 0, oldestUnpaid: null });
      }
      if (pathname.endsWith('/activity')) return send({ data: [] });
      if (/^\/api\/pppoe\/users\/(first|second)$/.test(pathname)) {
        return send({ user: subscriber(pathname.split('/').at(-1)), activeSession: null });
      }
      if (pathname === '/api/invoices/generate' && request.method() === 'POST') {
        const data = request.postDataJSON();
        posts.push(data);
        if (data.preview) {
          const { userId, targetMonth } = data, { name, username, profile } = subscriber(userId);
          return send({ success: true, preview: { userId, name, username, targetMonth, amount: 9900,
            profileName: profile.name, dueDate: '2028-02-29T20:59:59.999Z', token: 'a'.repeat(64) } });
        }
        return send({ success: true, generated: 1, skipped: 0, notDue: 0, errors: [] });
      }
      blocked.push(pathname);
      return route.abort();
    });
    try {
      await page.goto('http://localhost/');
      await page.addStyleTag({ content: css });
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
      await trigger.click();
      await dialog.waitFor();
      assert.doesNotMatch(await dialog.innerText(), /جميع المشتركين/);
      await month.fill('2028-02');
      await review.click();
      await issue.waitFor();
      assert.match(await dialog.innerText(), /9,900/);
      const failedFonts = await page.evaluate(async () => {
        await document.fonts.ready;
        return [...document.fonts].filter(font => font.status === 'error').map(font => font.family);
      });
      assert.deepEqual(failedFonts, []);
      const rect = await dialog.boundingBox();
      assert.ok(rect && rect.x >= -1 && rect.x + rect.width <= width + 1);
      await month.fill('2028-03');
      await issue.waitFor({ state: 'hidden' });
      await review.click();
      await issue.waitFor();
      await page.evaluate(() => window.render('finance','second'));
      await dialog.waitFor({ state: 'hidden' });
      await trigger.click();
      await month.fill('2028-02');
      await review.click();
      await issue.waitFor();
      const before = reads;
      const refreshed = page.waitForResponse(res => res.url().endsWith('/second/billing'));
      await issue.evaluate(button => { button.click(); button.click(); });
      await dialog.getByText('تم إصدار الفاتورة لهذا المشترك.').waitFor();
      await refreshed;
      assert.ok(reads > before);
      assert.deepEqual(posts, [
        { userId:'first', targetMonth:'2028-02', preview:true },
        { userId:'first', targetMonth:'2028-03', preview:true },
        { userId:'second', targetMonth:'2028-02', preview:true },
        { userId:'second', targetMonth:'2028-02', previewToken:'a'.repeat(64), skipExisting:true, sendWa:false },
      ]);
      await dialog.getByRole('button', { name: 'إغلاق' }).click();
      await dialog.waitFor({ state: 'hidden' });
      const denied = page.waitForResponse(res => res.url().endsWith('/denied/permissions'));
      await page.evaluate(() => window.render('denied', 'second'));
      await denied;
      await page.waitForFunction(() => !document.body.innerText.includes('إنشاء فاتورة'));
      assert.equal(await trigger.count(), 0);
      assert.deepEqual(errors, []);
      assert.deepEqual(blocked, []);
      console.log('PASS: scoped invoice dialog, changed account, month and subscriber, double click and billing refresh', width);
    } finally { await page.close(); }
  }
}
