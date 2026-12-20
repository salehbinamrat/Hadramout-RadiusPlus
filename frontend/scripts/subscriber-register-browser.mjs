// Run in frontend with node scripts/subscriber-register-browser.mjs.
// No Next server or provider credentials. Chromium intercepts every request.
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = {
  'next/navigation': 'const params=new URLSearchParams();export const useSearchParams=()=>params,useRouter=()=>({push(){}})',
  '@/hooks/usePermissions': 'export const usePermissions=()=>({hasPermission:()=>true,loading:false})',
  '@/components/MapPicker': 'export default ()=>null',
  '@/components/CameraPhotoInput': 'export const CameraPhotoInput=()=>null',
  '@/components/CameraViewfinder': 'export const CameraViewfinder=()=>null',
  '@/components/UserDetailModal': 'export default ()=>null',
  './_components/AddPppoeUserModal': 'export const AddPppoeUserModal=()=>null',
};
const bundle = await build({
  stdin: { loader: 'tsx', resolveDir: root, contents: `
    import {createRoot} from 'react-dom/client';
    import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
    import List from './src/app/admin/pppoe/users/page';
    import Detail from './src/app/admin/pppoe/users/[id]/page';
    const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
    const root=createRoot(document.getElementById('root'));
    window.render=id=>root.render(<QueryClientProvider client={client}>
      {id ? <Detail params={Promise.resolve({id})} /> : <List />}
    </QueryClientProvider>);
    window.render();` },
  bundle: true, write: false, jsx: 'automatic', platform: 'browser', format: 'iife', tsconfig: path.join(root,'tsconfig.json'),
  define: { 'process.env': '{}', 'process.env.NODE_ENV': '"production"', 'process.env.NEXT_PUBLIC_API_URL': '""' },
  plugins: [{ name: 'register-lab', setup(b) {
    b.onResolve({ filter: /.*/ }, ({ path }) => Object.hasOwn(fixtures, path) ? { path, namespace: 'mock' } : undefined);
    b.onLoad({ filter: /.*/, namespace: 'mock' }, ({ path }) => ({ contents: fixtures[path], loader: 'js' }));
  }}],
});
const customer = id => ({
  id, username: 'username-' + id, customerId: id, name: 'subscriber-' + id, status: 'active', phone: '771234567',
  createdAt: '2036-01-01T00:00:00Z', profile: { id: 'p', name: 'test', groupName: 'test' },
});
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const errors = [], rejected = [], requests = [];
  page.on('pageerror', error => { errors.push(error.message); console.error(error.stack); });
  const list = '/api/pppoe/users';
  let failBilling = true;
  let finishSlow;
  const pending = new Promise(resolve => { finishSlow = resolve; });
  await page.route('**/*', async route => {
    const req = route.request();
    const { pathname, searchParams: params } = new URL(req.url());
    if (req.method() !== 'GET') {
      rejected.push(req.method() + ' ' + pathname);
      return route.abort();
    }
    if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
    if (pathname === '/api/network/routers') return route.fulfill({ json: { routers: [{ id: 'slow', name: 'A' }, { id: 'fast', name: 'B' }] } });
    if (pathname === list) {
      requests.push(Object.fromEntries(params));
      const id = params.get('routerId') || 'all';
      if (id === 'slow') await pending;
      return route.fulfill({ json: {
        users: [customer(id)], total: 1, totalPages: 1, invoiceCounts: { [id]: 2 },
        summary: { total: 100, active: 100, registrationsThisMonth: 50, renewalsThisMonth: 1 },
      } });
    }
    if (pathname === list + '/fast') return route.fulfill({ json: { user: customer('fast') } });
    if (pathname === list + '/fast/activity') return route.fulfill({ json: { data: [{ id: '1', startTime: '2036-01-01T12:00:00Z' }] } });
    if (pathname === list + '/fast/billing') {
      if (failBilling) return route.fulfill({ status: 503, json: { error: 'billing unavailable' } });
      const oldestUnpaid = { id: 'old', invoiceNumber: 'OLD-001', status: 'PENDING', amount: 201 };
      return route.fulfill({ json: {
        total: 21, unpaidCount: 1, unpaidAmount: 201, oldestUnpaid,
        invoices: Array.from({ length: 20 }, (_, i) => ({
          id: String(i), invoiceNumber: 'PAID-' + i, status: 'PAID', amount: 100, dueDate: '2036-01-31T00:00:00Z',
        })),
      } });
    }
    return route.fulfill({ json: {} });
  });
  await page.goto('http://localhost/');
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const router = page.locator('select:has(option[value="slow"])');
  await router.waitFor();
  const pendingRequest = page.waitForRequest(req => req.url().includes('routerId=slow'));
  await router.selectOption('slow');
  await pendingRequest;
  await router.selectOption('fast');
  await page.getByText('subscriber-fast', { exact: true }).first().waitFor();
  const finished = page.waitForResponse(res => res.url().includes('routerId=slow'));
  finishSlow();
  await finished;
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await page.getByText('subscriber-slow', { exact: true }).count(), 0);
  await page.locator('select:has(option[value="unpaid"])').selectOption('unpaid');
  await page.locator('select:has(option[value="online"])').selectOption('online');
  await page.getByText('subscriber-fast', { exact: true }).first().waitFor();
  assert.ok(requests.some(q => q.routerId === 'fast' && q.session === 'online' && q.paymentStatus === 'unpaid' && q.includeDebt === '1'));
  await page.evaluate(() => window.render('fast'));
  await page.getByText('إعادة تحميل الفواتير').waitFor();
  assert.ok(await page.getByText('subscriber-fast', { exact: true }).isVisible());
  await page.getByText('سجل الجلسات').waitFor();
  failBilling = false;
  await page.getByText('إعادة تحميل الفواتير').click();
  await page.getByText('تذكير واتساب بالفاتورة OLD-001').waitFor();
  assert.ok((await page.locator('body').innerText()).includes('أقدم فاتورة OLD-001'));
  assert.equal(await page.getByText(/^PAID-[0-9]+$/).count(), 20);
  assert.deepEqual(errors, []);
  assert.deepEqual(rejected, []);
  console.log('PASS slow A → fast B, filters before paging, failed billing retained profile and sessions, retry exposed oldest debt behind 20 paid bills. No writes.');
} finally {
  await browser.close();
}
