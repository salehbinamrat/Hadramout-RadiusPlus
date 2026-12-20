// Real React Query reads, form submission and list refresh. Every request is intercepted.
// No transport or configuration secret is written to the test output.
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = {
  '@/hooks/usePermissions': 'export const usePermissions=()=>({hasPermission:()=>true,loading:false,isSuperAdmin:true})',
  '@/components/cyberpunk/CyberToast': 'export const useToast=()=>({addToast:()=>{}})',
  '@/components/MapPicker': 'export default ()=>null',
  '@/components/network/RadiusConnectionStatusPanel': 'export default ()=>null',
  '@/components/admin/RouterDiagnosticModal': 'export const RouterDiagnosticModal=()=>null',
  '@/lib/sweetalert': 'export const showSuccess=()=>{},showError=()=>{window.rejected=true},showConfirm=async()=>false',
  '@/hooks/useTranslation': 'export const useTranslation=()=>({t:key=>key})',
};
const bundle = await build({
  stdin: { loader: 'tsx', resolveDir: root, contents: `
    import {createRoot} from 'react-dom/client';
    import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
    import Page from './src/app/admin/network/routers/page';
    const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
    createRoot(document.getElementById('root')).render(<QueryClientProvider client={client}><Page /></QueryClientProvider>);` },
  bundle: true, write: false, jsx: 'automatic', platform: 'browser', format: 'iife', tsconfig: path.join(root,'tsconfig.json'),
  define: { 'process.env': '{}', 'process.env.NODE_ENV': '"production"', 'process.env.NEXT_PUBLIC_API_URL': '""' },
  plugins: [{ name: 'router-settings', setup(b) {
    b.onResolve({ filter: /.*/ }, ({ path }) => Object.hasOwn(fixtures, path) ? { path, namespace: 'mock' } : undefined);
    b.onLoad({ filter: /.*/, namespace: 'mock' }, ({ path }) => ({ contents: fixtures[path], loader: 'js' }));
  }}],
});
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined });
try {
  for (const width of [393, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 850 }, serviceWorkers: 'block' });
    page.setDefaultTimeout(5000);
    const edits = [], creates = [];
    let tests = 0, blocked = 0, errors = 0;
    const source = { id: 'r', username: 'lab', description: 'original', name: 'router', type: 'mikrotik', port: 8728, ports: 1812,
      isActive: true, authMode: 'radius', nasname: '192.0.2.23', ipAddress: '192.0.2.22', updatedAt: '2036-01-01T00:00:00Z',
      hasSecret: true, hasPassword: true, latitude: 3, longitude: 6 };
    page.on('pageerror', () => { errors++; });
    await page.route('**/*', async route => {
      const request = route.request(), pathname = new URL(request.url()).pathname;
      const api = '/api/network/routers';
      if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<meta charset="utf-8"><div id="root"></div>' });
      if (pathname === api && request.method() === 'GET') return route.fulfill({ json: { routers: [source], vpnClients: [] } });
      if (pathname === api + '/status') return route.fulfill({ json: { statusMap: {} } });
      if (pathname === api + '/test') {
        tests++;
        return route.fulfill({ json: { success: true, identity: 'lab', message: 'verified', usedPort: 8728 } });
      }
      if (pathname === api && request.method() === 'PUT') {
        const patch = request.postDataJSON();
        edits.push(Object.keys(patch).sort());
        Object.assign(source, patch);
        return route.fulfill({ json: { success: true, router: source } });
      }
      if (pathname === api && request.method() === 'POST') {
        const data = request.postDataJSON();
        creates.push({ type: data.type, login: !!data.username && !!data.password, tests });
        return route.fulfill({ json: { success: true, router: { id: 'new' } } });
      }
      blocked++;
      return route.abort();
    });

    await page.goto('http://localhost/');
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const form = page.locator('form');
    const field = name => form.locator(`[name="${name}"]`);
    const edit = () => page.getByTitle('تعديل الراوتر').click();
    const save = () => form.locator('[type=submit]').click();
    await edit();
    await field('description').fill('modified');
    await save();
    await page.getByText('modified', { exact: true }).waitFor();
    await edit();
    await field('latitude').fill('0');
    await field('longitude').fill('0');
    await save();
    await form.waitFor({ state: 'hidden' });
    assert.deepEqual(edits, [['description', 'expectedUpdatedAt', 'id'], ['expectedUpdatedAt', 'id', 'latitude', 'longitude']]);
    assert.equal(tests, 0);
    for (const type of ['other', 'gateway', 'mikrotik']) {
      await page.getByText('network.addRouter', { exact: true }).first().click();
      await field('name').fill('gateway-name');
      await field('type').selectOption(type);
      await field('ipAddress').fill('192.0.2.24');
      if (type === 'mikrotik') {
        await field('username').fill('lab');
        await field('password').fill(crypto.randomUUID());
        await save();
        assert.equal(await page.evaluate(() => window.rejected), true);
        const verify = async () => {
          await page.getByLabel('اختبار اتصال الجهاز').click();
          await form.getByText('verified').waitFor();
        };
        await verify();
        await field('port').fill('8730');
        await form.getByText('verified').waitFor({ state: 'hidden' });
        await verify();
      }
      await save();
      await form.waitFor({ state: 'hidden' });
    }
    assert.deepEqual(creates, [
      { type: 'other', login: false, tests: 0 }, { type: 'gateway', login: false, tests: 0 }, { type: 'mikrotik', login: true, tests: 2 },
    ]);
    assert.equal(blocked + errors, 0);
    console.info(`PASS ${width}px · metadata-only and zero coordinates, refreshed card, three device types and invalidation of a stale test.`);
    await page.close();
  }
} finally { await browser.close(); }
