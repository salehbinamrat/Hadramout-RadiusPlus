// Static, in-memory fixture. No backend, socket probes or device credentials.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const dir = fileURLToPath(new URL('../', import.meta.url));
const app = await build({
  stdin: { loader: 'tsx', resolveDir: dir, contents: `
    import {createRoot} from 'react-dom/client';
    import {useRouterStatus, ProbeBadge, ProbeDetails} from './src/app/admin/network/routers/router-status';
    const devices = ['good', 'partial', 'missing', 'disabled', 'gateway'].map(id =>
      ({ id, isActive: id !== 'disabled', type: id === 'gateway' ? 'gateway' : 'mikrotik' }));
    function Page() {
      const probes = useRouterStatus(devices);
      return <main><button onClick={probes.refresh} disabled={probes.pending}>تحديث</button>
        <output>{probes.total}</output>
        {devices.map(d => <section key={d.id} id={d.id}>
          <ProbeBadge {...probes.view(d)}/><ProbeDetails {...probes.view(d)}/>
        </section>)}</main>;
    }
    createRoot(document.getElementById('root')).render(<Page/>);` },
  bundle: true, write: false, jsx: 'automatic', tsconfig: dir + 'tsconfig.json',
  define: { 'process.env.NODE_ENV': '"production"', 'process.env.NEXT_PUBLIC_API_URL': '""' },
  plugins: [{ name: 'client-only', setup(b) {
    b.onResolve({ filter: /^@\/lib\/api$/ }, () => ({ path: dir + 'src/lib/api/client.ts' }));
  } }],
});
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
try {
  for (const width of [390, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 850 }, serviceWorkers: 'block' });
    page.setDefaultTimeout(4000);
    await page.clock.install();
    const errors = [], calls = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', route => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === '/') return route.fulfill({ contentType: 'text/html', body:
        '<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><body><div id="root"></div></body></html>' });
      if (pathname !== '/api/network/routers/status') { errors.push(pathname); return route.abort(); }
      calls.push(route.request().postDataJSON().routerIds);
      const good = { state: 'ready', reachable: true, source: 'RouterOS', latencyMs: 0, ttlMs: 1800000,
        lastSuccessfulAt: '2026-12-20T03:00:00Z', ageMs: 1790000, health: { severity: 'healthy', reasons: [] } };
      return calls.length > 1 ? route.fulfill({ status: 500, json: { error: 'failed' } }) : route.fulfill({
        json: { statusMap: { good, partial: { ...good, state: 'partial', identity: 'branch-2', ageMs: 3600000,
          health: { severity: 'degraded', reasons: ['تعذّرت قراءة الموارد'] } } } },
      });
    });
    await page.goto('https://routers.invalid/');
    await page.addScriptTag({ content: app.outputFiles[0].text });
    await page.getByText('قراءة مكتملة', { exact: true }).waitFor();
    assert.equal(await page.locator('output').innerText(), '1 / 3');
    assert.match(await page.locator('#partial').innerText(), /تعذّرت قراءة الموارد/);
    assert.match(await page.locator('#partial').innerText(), /منذ 60 دقيقة/);
    assert.match(await page.locator('#good').innerText(), /زمن الاتصال 0/);
    assert.match(await page.locator('#missing').innerText(), /لا تتوفر قراءة/);
    assert.match(await page.locator('#disabled').innerText(), /معطّل/);
    assert.match(await page.locator('#gateway').innerText(), /غير مدعوم/);
    await page.clock.fastForward(16000);
    await page.getByText('قراءة قديمة', { exact: true }).waitFor();
    await page.getByRole('button').click();
    await page.locator('output').getByText('غير متاح').waitFor();
    assert.doesNotMatch(await page.locator('main').innerText(), /branch-2/);
    assert.deepEqual(calls, Array(2).fill(['good', 'partial', 'missing']));
    assert.deepEqual(errors, []);
    await page.close();
    console.log('PASS router status', width, 'px, partial, missing, disabled, unsupported, expiry and failed refresh');
  }
} finally { await browser.close(); }
