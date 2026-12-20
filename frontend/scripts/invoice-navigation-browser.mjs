// M24. Run after the production frontend build with Node 24, Playwright and
// Chromium. The Next server and the synthetic backend listen on loopback only.
// Usage: node frontend/scripts/invoice-navigation-browser.mjs "$PWD" [evidence-dir]
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';

const root = path.resolve(process.argv[2] || '.');
const evidence = process.argv[3];
const host = '127.0.0.1';
const port = 3410;
const origin = `http://${host}:${port}`;
const fixture = createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json');
  if (req.url === '/api/admin/auth/verify' && req.method === 'POST') {
    return res.end(JSON.stringify({ id: 'fixture', username: 'fixture', name: 'موظف تجريبي', role: 'FINANCE' }));
  }
  if (req.url === '/api/company/info') return res.end(JSON.stringify({ name: 'شبكة الاختبار' }));
  res.writeHead(404).end('{}');
});
const routerId = 'm24-network';
const base = {
  customerName: 'مشترك تجريبي', amount: 1250, user: null, customerUsername: 'sample',
  createdAt: '2026-11-01T08:00:00Z', dueDate: '2026-11-15T08:00:00Z',
};
const paid = { ...base, id: 'paid', status: 'PAID', invoiceNumber: 'INV-24+7/01', paidAt: '2026-11-03T08:00:00Z' };
const unpaid = { ...base, id: 'pending', status: 'PENDING', invoiceNumber: 'OLD-901', paidAt: null };
const stats = { total: 2, paid: 1, unpaid: 1, overdue: 0, pending: 1, totalPaidAmount: 1250, totalUnpaidAmount: 1250 };

async function check(browser, width) {
  const page = await browser.newPage({ viewport: { width, height: 960 }, serviceWorkers: 'block' });
  const errors = [], searches = [], lists = [];
  page.setDefaultTimeout(9000);
  page.on('pageerror', e => errors.push(e.message));
  // Use the real NextAuth credentials flow with a disposable fixture backend.
  const { csrfToken } = await (await page.request.get(origin + '/api/auth/csrf')).json();
  const login = await page.request.post(origin + '/api/auth/callback/credentials', {
    form: { csrfToken, username: 'fixture', password: 'fixture', json: 'true' },
  });
  assert.ok(login.ok());
  assert.equal((await (await page.request.get(origin + '/api/auth/session')).json()).user?.id, 'fixture');
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    const { pathname, searchParams: params } = url;
    if (!pathname.startsWith('/api/') || pathname.startsWith('/api/auth/')) return route.continue();
    const send = json => route.fulfill({ json });
    if (pathname === '/api/admin/search') {
      searches.push(Object.fromEntries(params));
      const old = params.get('q') === 'OLD';
      if (old) await delay(700);
      return send({ success: true, customers: [], invoices: [old ? unpaid : paid], tickets: [] });
    }
    if (pathname === '/api/invoices') {
      lists.push(Object.fromEntries(params));
      const rows = [paid, unpaid].filter(row =>
        (!params.get('search') || row.invoiceNumber.includes(params.get('search'))) &&
        (!params.get('status') || params.get('status') === 'all' || row.status === params.get('status')) &&
        (!params.get('installerId') || row.id === 'pending') &&
        (!params.get('month') || row.id === 'pending'));
      return send({ invoices: rows, total: rows.length, totalPages: 1, stats });
    }
    if (pathname.endsWith('/permissions')) return send({ success: true, userId: decodeURIComponent(pathname.split('/').at(-2)), permissions: ['invoices.view'] });
    if (pathname === '/api/pppoe/installers') return send({ installers: [] });
    if (pathname === '/api/company/info') return send({ name: 'شبكة الاختبار' });
    return send({ success: true, data: [], notifications: [], unreadCount: 0 });
  });

  const start = origin + '/admin/invoices?status=PENDING&search=OLD&installerId=none&month=2026-11&routerId=' + routerId;
  const input = page.getByRole('searchbox', { name: 'بحث في الفواتير' });
  const row = invoice => page.getByText(invoice.invoiceNumber, { exact: true }).filter({ visible: true });
  const tab = page.getByRole('tab', { selected: true });
  async function checkMobileControls() {
    if (width >= 768) return;
    const controls = await page.locator(
      'header.salfanet-portal-header button, [data-invoice-list] :is(button, select, input), ' +
      '[role="dialog"][aria-label="بحث"] :is(button, input)',
    ).evaluateAll(elements => elements.flatMap(el => {
      // Label clicks toggle the native checkbox without enlarging its glyph.
      const target = el.type === 'checkbox' ? el.closest('label') || el : el;
      const { width, height, left, right } = target.getBoundingClientRect();
      return width && height ? [{
        name: el.getAttribute('aria-label') || el.title || el.textContent.slice(0, 30),
        width, height, offscreen: left < -1 || right > innerWidth + 1,
      }] : [];
    }));
    assert.ok(controls.length >= 20);
    assert.deepEqual(controls.filter(c => c.width < 44 || c.height < 44 || c.offscreen), []);
    console.log('PASS M24', width, controls.length, 'visible targets at least 44px within viewport');
  }
  async function checkPaid() {
    await row(paid).waitFor();
    assert.equal(await input.inputValue(), paid.invoiceNumber);
    assert.match(await tab.innerText(), /مدفوع|مسدد|مسدّد/);
    assert.deepEqual(Object.fromEntries(new URL(page.url()).searchParams),
      { status: 'PAID', search: paid.invoiceNumber, routerId });
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth + 1));
  }
  try {
    await page.goto(start);
    await row(unpaid).waitFor();
    if (width < 768) await page.getByRole('button', { name: 'بحث', exact: true }).click();
    const search = page.getByRole('combobox', { name: /بحث عن مشترك أو فاتورة أو قائمة/ });
    const first = req => new URL(req.url()).searchParams.get('q') === 'OLD';
    const olderResponse = page.waitForResponse(first);
    await Promise.all([page.waitForRequest(first), search.fill('OLD')]);
    await search.fill('INV-24');
    const option = page.getByRole('option', { name: /INV-24/ });
    await option.waitFor();
    // The slower, earlier request must not replace the active result.
    await olderResponse;
    assert.match(await option.innerText(), /مسدّدة/);
    assert.deepEqual(searches.map(q => q.routerId), [routerId, routerId]);
    assert.doesNotMatch(await search.getAttribute('placeholder'), /تذكرة/);
    await checkMobileControls();
    if (evidence) await page.screenshot({ path: path.join(evidence, `m24-search-${width}.png`) });
    if (width < 768) await option.click();
    else await search.press('Enter');
    await checkPaid();
    assert.equal(lists.at(-1).status, 'PAID');
    assert.equal(lists.at(-1).search, paid.invoiceNumber);
    assert.equal(lists.at(-1).routerId, routerId);
    await checkMobileControls();
    if (evidence) await page.screenshot({ fullPage: true, path: path.join(evidence, `m24-paid-${width}.png`) });
    await page.goBack();
    await row(unpaid).waitFor();
    assert.equal(page.url(), start);
    assert.equal(await input.inputValue(), 'OLD');
    assert.equal(await page.getByLabel('تصفية حسب فني التركيب').inputValue(), 'none');
    assert.match(await page.getByTitle('عرض جميع الأشهر').innerText(), /نوفمبر 2026/);
    await page.goForward();
    await checkPaid();
    const listStart = lists.length;
    await page.reload();
    await checkPaid();
    assert.ok(lists.length > listStart && lists.slice(listStart).every(q => q.status === 'PAID' && q.search === paid.invoiceNumber));
    // A deliberate tab change is another history entry, with the same search.
    await page.getByRole('tab').first().click();
    await page.waitForURL(url => url.searchParams.get('status') === 'PENDING');
    await page.goBack();
    await checkPaid();
    await page.goto(origin + '/admin/invoices?search=' + encodeURIComponent(paid.invoiceNumber));
    await row(paid).waitFor();
    assert.equal(lists.at(-1).status, 'all');
    assert.deepEqual(errors, []);
    console.log('PASS M24', width, 'Next App Router, scoped search, delayed response, paid invoice, Back, Forward, reload, tab and legacy link');
  } catch (error) {
    if (evidence) await page.screenshot({ path: path.join(evidence, `m24-error-${width}.png`) });
    console.error({ url: page.url(), searches, lists, errors });
    throw error;
  } finally {
    await page.close();
  }
}

if (evidence) await mkdir(evidence, { recursive: true });
fixture.listen(0, host);
await once(fixture, 'listening');
const next = spawn(process.execPath, ['.next/standalone/frontend/server.js'], {
  cwd: path.join(root, 'frontend'), stdio: 'inherit',
  env: {
    ...process.env, HOSTNAME: host, PORT: String(port), NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1',
    NEXTAUTH_URL: origin, NEXTAUTH_SECRET: randomBytes(32).toString('hex'),
    SERVER_API_URL: `http://${host}:${fixture.address().port}`,
  },
});
let browser;
try {
  for (let remaining = 100; remaining > 0; remaining--) {
    assert.equal(next.exitCode, null, 'Next exited during startup');
    const response = await fetch(origin + '/api/auth/providers').catch(() => null);
    if (response?.ok) break;
    assert.ok(remaining > 1, 'Next did not start in time');
    await delay(200);
  }
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined });
  for (const width of [393, 1440]) await check(browser, width);
} finally {
  await browser?.close();
  next.kill();
  fixture.close();
}
