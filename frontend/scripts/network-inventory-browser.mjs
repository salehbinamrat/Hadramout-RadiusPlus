// Offline RTL inventory acceptance. Real component, request client and application CSS.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const frontend = path.resolve(process.argv[2] ?? '.', 'frontend');
const require = createRequire(import.meta.url);
const tailwind = require('@tailwindcss/postcss');
const postcss = createRequire(require.resolve('@tailwindcss/postcss'))('postcss');
const from = path.join(frontend, 'src/app/globals.css');
const css = (await postcss([tailwind({ base: path.join(frontend, 'src/app/admin/network/inventory') })])
  .process(await readFile(from, 'utf8'), { from })).css;
const bundle = await build({
  stdin: { loader: 'tsx', resolveDir: frontend, contents: `
    import {createRoot} from 'react-dom/client';
    import Page from './src/app/admin/network/inventory/page';
    createRoot(document.getElementById('root')).render(<Page/>);
  ` },
  bundle: true, jsx: 'automatic', write: false, tsconfig: path.join(frontend, 'tsconfig.json'),
  define: { 'process.env': '{}', 'process.env.NODE_ENV': '"production"' },
  plugins: [{ name: 'local-fixture', setup(b) {
    b.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: 'router', namespace: 'stub' }));
    b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
      contents: 'export const useSearchParams=()=>new URLSearchParams(location.search);',
    }));
    b.onResolve({ filter: /^@\/lib\/api$/ }, () => ({ path: path.join(frontend, 'src/lib/api/client.ts') }));
  } }],
});
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined });
try {
  for (const width of [360, 1440]) {
    const errors = [], writes = [], reads = [];
    let canManage = true, fault = false;
    const page = await browser.newPage({ viewport: { width, height: 960 }, timezoneId: 'UTC' });
    page.setDefaultTimeout(4000);
    page.on('pageerror', e => errors.push(e.message));
    const routerId = 'router-aaa', areaId = 'zone-bbb';
    const base = {
      name: 'نقطة الساحل', id: 'dev1', assetTag: 'AP-A', kind: 'AP', version: 1,
      routerId, areaId, routerName: 'الراوتر', areaName: 'الساحل', port: 'ether1', linkType: 'إيثرنت',
      capacityMbps: null, apTag: null, customerUsername: null, lastSeenAt: null, reading: null,
    };
    const devices = [
      { ...base, reading: { status: 'ONLINE', source: 'MANUAL', observedAt: '2025-01-01T11:00:00Z',
        frequencyMHz: 5200, signalDbm: null, connectedClients: 0 } },
      { ...base, name: 'هوائي الموقع', id: 'dev2', assetTag: 'ANT-2', kind: 'ANTENNA' },
      { ...base, name: 'طرفي', id: 'dev3', assetTag: 'CLIENT-3', kind: 'CLIENT', apTag: 'AP-A' },
    ];
    await page.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.hostname !== 'localhost') return route.abort();
      if (url.pathname === '/') return route.fulfill({ contentType: 'text/html; charset=utf-8',
        body: '<!doctype html><html dir="rtl" lang="ar"><meta charset="utf-8"><body><div id="root"></div></body></html>' });
      if (url.pathname !== '/api/network/inventory') return route.abort();
      if (request.method() === 'GET') {
        reads.push(Object.fromEntries(url.searchParams));
        if (fault) return route.fulfill({ status: 503, json: { error: 'توقّف مصدر الجرد' } });
        const query = reads.at(-1);
        const rows = devices.filter(d => !query.q || d.assetTag.includes(query.q));
        return route.fulfill({ json: { success: true, devices: rows, total: rows.length, linkedAccounts: canManage ? 0 : null,
          page: 1, totalPages: 1, canManage, canLink: canManage,
          routers: [{ id: routerId, name: base.routerName }], areas: [{ id: areaId, name: base.areaName }] } });
      }
      const data = request.postDataJSON();
      writes.push({ method: request.method(), data });
      if (writes.length === 1) return route.fulfill({ status: 409, json: { error: 'المعرّف مكرر' } });
      const item = devices.find(d => d.id === data.id);
      if (item) item.version++;
      return route.fulfill({ json: { success: true, device: item ?? { id: 'dev4', assetTag: data.assetTag, version: 1 } } });
    });
    const button = name => page.getByRole('button', { name, exact: true });
    const dialog = page.getByRole('dialog');
    const noOverflow = async () => {
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      if (await dialog.count()) assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    };
    await page.goto('http://localhost/?routerId=' + routerId);
    await page.addStyleTag({ content: css });
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await page.getByText('عدد المتصلين 0').waitFor();
    assert.equal(reads[0].routerId, routerId);
    await page.getByText('الإشارة غير متاح').first().waitFor();
    assert.equal(await page.getByRole('article').filter({ hasText: 'ANT-2' }).getByText('تسجيل قراءة').count(), 0);
    await noOverflow();
    await button('تسجيل جهاز').click();
    await dialog.locator('[name=assetTag]').fill('AP-A');
    await dialog.locator('[name=name]').fill('النقطة الثانية');
    await dialog.locator('[name=areaId]').selectOption(areaId);
    await dialog.locator('[name=port]').fill('ether1');
    await dialog.locator('[name=linkType]').fill('إيثرنت');
    await dialog.locator('[name=capacityMbps]').fill('١٠٠');
    await noOverflow();
    await button('حفظ').click();
    await dialog.getByText('المعرّف مكرر').waitFor();
    await dialog.locator('[name=assetTag]').fill('AP-B');
    await button('حفظ').click();
    await page.getByText('تم حفظ الجهاز AP-B').waitFor();
    assert.equal(writes[1].data.capacityMbps, 100);
    assert.equal(writes[1].data.routerId, routerId);
    await page.getByRole('article').filter({ hasText: 'CLIENT-3' }).getByText('تعديل أو نقل').click();
    await dialog.locator('[name=apTag]').fill('AP-B');
    await button('حفظ').click();
    await page.getByText('تم حفظ الجهاز CLIENT-3').waitFor();
    assert.equal(writes[2].method, 'PUT');
    assert.equal(writes[2].data.id, 'dev3');
    assert.equal(writes[2].data.apTag, 'AP-B');
    await button('تسجيل قراءة').first().click();
    await dialog.locator('[name=time]').fill('2026-01-04T13:00');
    await dialog.locator('select').selectOption('OFFLINE');
    assert.equal(await dialog.locator('[name=signalDbm]').count(), 0);
    await button('حفظ').click();
    await page.getByText('تم حفظ الجهاز AP-A').waitFor();
    assert.deepEqual(writes[3], { method: 'PATCH', data: {
      id: 'dev1', version: 1, status: 'OFFLINE', observedAt: '2026-01-04T10:00:00.000Z',
      signalDbm: null, frequencyMHz: null, connectedClients: null,
    } });
    fault = true;
    await button('تحديث').click();
    await page.getByText('توقّف مصدر الجرد').waitFor();
    assert.equal(await page.getByRole('article').count(), 0);
    fault = false;
    canManage = false;
    await button('إعادة المحاولة').click();
    await page.getByText('عدد المتصلين 0').waitFor();
    assert.equal(await button('تسجيل جهاز').count(), 0);
    assert.equal(await button('تسجيل قراءة').count(), 0);
    assert.equal(await button('تعديل أو نقل').count(), 0);
    await page.getByRole('searchbox').fill('CLIENT-3');
    await button('بحث').click();
    await page.getByText('أجهزة مسجّلة 1').waitFor();
    assert.deepEqual(errors, []);
    console.log('PASS RTL network inventory', width, 'scoped router, passive, zero vs missing, duplicate, roaming, Aden clock, read only, retry, search');
    await page.close();
  }
} finally { await browser.close(); }
