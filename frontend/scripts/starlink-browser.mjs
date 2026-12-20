// The actual page, API client and React Query use an intercepted browser fixture.
// No request can reach a real dish, the public internet or a backend.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const frontend = process.argv[2] ? path.resolve(process.argv[2], 'frontend') : fileURLToPath(new URL('../', import.meta.url));
const bundle = await build({
  stdin: { contents: `
    import {createRoot} from 'react-dom/client';
    import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
    import {AdminPermissionsContext} from './src/app/admin/admin-context';
    import Page from './src/app/admin/network/starlink/page';
    const perms=location.search?['network.view']:['network.view','network.edit'];
    createRoot(document.getElementById('root')).render(
      <QueryClientProvider client={new QueryClient()}>
        <AdminPermissionsContext.Provider value={perms}><Page/></AdminPermissionsContext.Provider>
      </QueryClientProvider>);`, resolveDir: frontend, loader: 'tsx' },
  bundle: true, write: false, jsx: 'automatic', platform: 'browser', format: 'iife',
  nodePaths: [fileURLToPath(new URL('./node_modules', import.meta.url))],
  define: { 'process.env.NEXT_PUBLIC_API_URL': '""', 'process.env.NODE_ENV': '"production"' },
  plugins: [{ name: 'source', setup(b) {
    b.onResolve({ filter: /^@\/lib\/api(\/client|\/hooks)?$/ }, args => ({
      path: path.join(frontend,'src/lib/api',args.path.endsWith('/hooks') ? 'hooks.ts' : 'client.ts'),
    }));
  } }],
});
const chunks = process.env.STARLINK_CSS_DIR;
const css = chunks ? (await Promise.all((await readdir(chunks, { recursive: true }))
  .filter(name => name.endsWith('.css')).map(name => readFile(path.join(chunks, name), 'utf8')))).join('\n') : '';
const routers = [{ id: 'r1', name: 'راوتر الوادي' }, { id: 'r2', name: 'راوتر الساحل' }];
const areas = [{ id: 'a1', name: 'الوادي' }, { id: 'a2', name: 'الساحل' }];
const time = n => new Date(Date.UTC(2026, 11, 20, 4, n)).toISOString();
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined });
try {
  for (const width of [390, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 820 }, serviceWorkers: 'block' });
    page.setDefaultTimeout(6000);
    const errors = [], patches = [], calls = [];
    let mode = 'ok', saved, posted, canEdit = true, generation = 0;
    let configuration = { source: 'inventory', state: 'ok', messageAr: null };
    const rows = Array.from({ length: 505 }, (_, i) => ({
      id: 'dish-' + i, name: 'صحن ' + (i + 1), site: 'موقع ' + i, latitude: null, longitude: null,
      kitNumber: null, notes: null, updatedAt: time(0), endpointKey: 'path' + i, linked: i !== 24,
      routerId: i === 24 ? null : 'r1', areaId: i === 24 ? null : 'a1', wanPort: i === 24 ? null : 'wan' + i,
      routerName: routers[0].name, areaName: areas[0].name, identityConfigured: true, routeConfigured: true, history: [],
    }));
    page.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
    await page.route('**/*', async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.pathname === '/') return route.fulfill({ contentType: 'text/html; charset=utf-8', body:
        '<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body><div id="root"></div></body></html>' });
      if (url.pathname !== '/api/network/starlink') return route.abort();
      const json = (value, status = 200) => route.fulfill({ status, json: value });
      const q = url.searchParams.get('q');
      const number = Number(url.searchParams.get('page'));
      calls.push([number, q, req.method()]);
      if (req.method() === 'GET') {
        const selected = q ? rows.filter(row => row.name === q) : rows;
        return json({ success: true, terminals: selected.slice(24 * (number - 1), 24 * number), tools: { grpcurl: true, definition: true },
          routers, areas, canEdit, configuration, total: selected.length, page: number, pageSize: 24, hasMore: number * 24 < selected.length });
      }
      const data = req.postDataJSON();
      if (req.method() === 'POST') { posted = data; return json({ success: true, terminal: { ...data, id: 'created' } }, 201); }
      const dish = rows.find(r => r.id === data.id);
      if (!dish || dish.updatedAt !== data.updatedAt) return json({ error: 'version' }, 409);
      if (req.method() === 'PUT') {
        saved = data;
        Object.assign(dish, data, { linked: true, routerName: routers.find(r => r.id === data.routerId).name,
          areaName: areas.find(a => a.id === data.areaId).name, history: [], updatedAt: time(++generation) });
        return json({ success: true, terminal: dish });
      }
      patches.push(data);
      const common = { success: true, id: data.id, checkedAt: time(++generation), updatedAt: dish.updatedAt };
      if (data.action === 'reachability') return json(dish.id === 'dish-1'
        ? { ...common, state: 'port-unreachable', latencyMs: 9999 } : { ...common, state: 'port-reachable', latencyMs: 17 });
      if (mode === 'wrong-dish') return json({ ...common, id: 'dish-1', state: 'diagnostics-verified', diagnostics: { softwareVersion: 'wrong-dish' } });
      if (mode === 'mismatch') return json({ ...common, state: 'identity-mismatch', diagnostics: { id: 'PRIVATE-UT' } });
      if (mode === 'conflict' || mode === 'stale') {
        Object.assign(dish, { updatedAt: time(++generation), wanPort: 'changed-' + mode, history: [] });
        if (mode === 'conflict') return json({ error: 'PRIVATE-UT' }, 409);
        return json({ ...common, state: 'diagnostics-verified', diagnostics: { softwareVersion: 'stale-result' } });
      }
      const diagnostics = {
        id: 'PRIVATE-UT', activeAlerts: mode === 'ok' ? ['obstructed'] : [],
        softwareVersion: 'lab-' + dish.id, disablementCode: 'NO_ACTIVE_ACCOUNT',
      };
      dish.history.unshift({ checkedAt: common.checkedAt, diagnostics,
        recoveredAlerts: mode === 'recovery' ? ['obstructed'] : null });
      return json({ ...common, state: 'diagnostics-verified', diagnostics });
    });
    const open = async query => {
      await page.goto('https://starlink.invalid/' + query);
      if (css) await page.addStyleTag({ content: css });
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
      await page.getByRole('heading', { name: 'صحن 1', exact: true }).waitFor();
    };
    const first = page.locator('article').first(), second = page.locator('article').nth(1);
    const button = (name, root = page) => root.getByRole('button', { name, exact: true });
    const show = text => page.getByText(text).first().waitFor();
    const diagnose = () => button('قراءة التشخيص', first).click();
    await open('');
    assert.equal(patches.length, 0);
    await show('505');
    await button('فحص الوصول', first).click();
    await show('زمن فتح المنفذ 17');
    await button('فحص الوصول', second).click();
    await show('تعذر الوصول إلى منفذ الإدارة');
    assert.doesNotMatch(await second.innerText(), /9999|17 ملّي|صحن 1\b/);
    await diagnose();
    await show('عوائق أمام الصحن');
    await show('لا يوجد اشتراك نشط');
    await show('زمن فتح المنفذ 17');
    assert.doesNotMatch(await second.innerText(), /عوائق أمام الصحن/);
    mode = 'recovery';
    await diagnose();
    await first.locator('summary').click();
    await show('زالت التنبيهات');
    assert.equal(await first.locator('li').count(), 2);
    mode = 'wrong-dish';
    await diagnose();
    await show('تعذّر إكمال الفحص');
    assert.doesNotMatch(await first.innerText(), /wrong-dish/);
    mode = 'mismatch';
    await diagnose();
    await show('لا يطابق الإعداد');
    assert.doesNotMatch(await first.innerText(), /lab-dish|PRIVATE-UT|عوائق أمام الصحن/);
    await button('تعديل', first).click();
    await page.getByLabel('خط العرض (اختياري)').fill('١٥٫٩');
    await page.getByLabel('خط الطول (اختياري)').fill('٤٨');
    await page.getByLabel('الموقع المسجّل').selectOption('a2');
    await page.getByLabel('الراوتر').selectOption('r2');
    assert.equal(await page.getByLabel('واجهة WAN').inputValue(), '');
    await page.getByLabel('واجهة WAN').fill('ether2');
    assert.ok(await button('حفظ').isDisabled());
    await page.getByRole('checkbox').check();
    await button('حفظ').click();
    await show('تم حفظ الجهاز.');
    await show('ether2');
    assert.equal(saved.updatedAt, time(0));
    assert.deepEqual([saved.latitude, saved.longitude, saved.areaId, saved.routerId, saved.wanPort, saved.confirmRelink],
      [15.9,48,'a2','r2','ether2',true]);
    assert.doesNotMatch(await first.innerText(), /17 ملّي|لا يطابق الإعداد/);
    assert.match(await second.innerText(), /تعذر الوصول إلى منفذ الإدارة/);
    mode = 'stale';
    await diagnose();
    await show('changed-stale');
    assert.doesNotMatch(await first.innerText(), /stale-result/);
    mode = 'conflict';
    await diagnose();
    await show('changed-conflict');
    assert.doesNotMatch(await page.locator('main').innerText(), /PRIVATE-UT/);
    assert.deepEqual(patches.slice(0,2).map(item => item.id), ['dish-0', 'dish-1']);
    assert.ok(patches.every(p => p.updatedAt));
    await button('التالي').click();
    await page.getByRole('heading', { name: 'صحن 25', exact: true }).waitFor();
    assert.ok(await button('فحص الوصول', first).isDisabled());
    assert.ok(await button('قراءة التشخيص', first).isDisabled());
    await page.getByRole('searchbox').fill('اسم تجريبي');
    await show('لا توجد أجهزة مطابقة.');
    assert.deepEqual(calls.at(-1), [1,'اسم تجريبي','GET']);
    await page.getByRole('searchbox').fill('صحن 505');
    await show('صحن 505');
    await button('إضافة جهاز').click();
    await page.getByLabel('اسم الجهاز').fill('صحن جديد');
    await page.getByLabel('وصف الموقع').fill('الموقع الرئيسي');
    await button('حفظ').click();
    assert.equal(posted, undefined);
    await page.getByLabel('الموقع المسجّل').selectOption('a1');
    await page.getByLabel('الراوتر').selectOption('r1');
    await page.getByLabel('واجهة WAN').fill('wan501');
    await button('حفظ').click();
    await page.locator('form').waitFor({ state: 'hidden' });
    assert.deepEqual([posted.areaId, posted.routerId, posted.wanPort], ['a1','r1','wan501']);
    configuration = { source:'legacy', state:'too-large', messageAr:'تجاوز إعداد الهويات 16,000 بايت' };
    await button('تحديث السجل').click();
    await show('تجاوز إعداد الهويات');
    assert.ok(await button('قراءة التشخيص', first).isDisabled());
    configuration = { source:'legacy', state:'partial', messageAr:'بعض الهويات غير صالحة' };
    await button('تحديث السجل').click();
    await show('بعض الهويات غير صالحة');
    assert.ok(await button('قراءة التشخيص', first).isEnabled());
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true);
    canEdit = false;
    await button('تحديث السجل').click();
    await button('تعديل', first).waitFor({ state:'hidden' });
    canEdit = true;
    await open('?view');
    assert.equal(await button('تعديل').count(), 0);
    assert.equal(await button('قراءة التشخيص').count(), 0);
    assert.deepEqual(errors, []);
    console.log('PASS Starlink', width, 'px, 505 dishes, paging, permissions, separate outages, manual checks, recovery, relink and stale responses.');
    await page.close();
  }
} finally {
  await browser.close();
}
