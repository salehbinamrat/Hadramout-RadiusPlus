// Isolated component exercise. No live card records or network requests.
import { chromium } from 'playwright';
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFile } from 'node:fs/promises';

const root = path.resolve(process.argv[2] || '.', 'frontend');
const { outputFiles } = await build({
  stdin: {
    contents: `
      import { createRoot } from 'react-dom/client';
      import { VoucherBalance } from './src/app/admin/hotspot/voucher/_components/VoucherBalance';
      createRoot(document.getElementById('root')).render(<VoucherBalance id="card-id" profile="الشبكة التجريبية" />);
    `,
    resolveDir: root, loader: 'tsx',
  },
  bundle: true, jsx: 'automatic', write: false, format: 'iife', platform: 'browser',
  tsconfig: path.join(root, 'tsconfig.json'),
  define: { 'process.env': '{}', 'process.env.NODE_ENV': '"production"' },
});

const css = process.env.VOUCHER_TEST_CSS ? await readFile(process.env.VOUCHER_TEST_CSS, 'utf8') : '';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
try {
  for (const width of [360, 768, 1440]) {
    const p = await browser.newPage({ viewport: { width, height: width === 360 ? 820 : 980 }, locale: 'ar-YE' });
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    p.setDefaultTimeout(4000);
    await p.setContent('<!doctype html><html lang="ar" dir="rtl"><body><main id="root"></main></body></html>');
    await p.addStyleTag({ content: css });
    await p.evaluate(() => {
      window.requests = [];
      window.fetch = async (url, options) => {
        window.requests.push([url, options.cache]);
        return new Promise(resolve => {
          window.respond = (data, status = 200) => resolve(Response.json({ balance: data }, { status }));
        });
      };
    });
    await p.addScriptTag({ content: outputFiles[0].text });
    const trigger = p.getByRole('button', { name: 'رصيد الكرت' });
    await trigger.waitFor();
    assert.equal(await p.evaluate(() => window.requests.length), 0);
    await p.keyboard.press('Tab');
    await p.keyboard.press('Enter');
    const dialog = p.getByRole('dialog');
    await dialog.getByRole('status').waitFor();
    await p.evaluate(() => window.respond(null, 503));
    await dialog.getByRole('alert').waitFor();
    await dialog.getByRole('button', { name: 'إعادة المحاولة' }).click();
    const data = {
      checkedAt: '2026-12-21T21:30:00Z', expiresAt: '2026-12-22T21:30:00Z', frozenSeconds: null,
      status: 'ACTIVE', sessionCount: 2, activeSessionCount: 1, hasArchive: false,
      partialTime: false, partialBytes: false, uploadBytes: '536870912', downloadBytes: '2684354560',
      usedBytes: '3221225472', remainingBytes: '5368709120', limitBytes: '8589934592',
      remainingSeconds: 5400, usedSeconds: 1800, limitSeconds: 7200,
    };
    const respond = data => p.evaluate(value => window.respond(value), data);
    await respond(data);
    await dialog.getByText('5.00 GiB').waitFor();
    await dialog.getByText('01:30:00').waitFor();
    assert.equal(await dialog.getByRole('progressbar').getAttribute('aria-valuenow'), '37.5');
    assert.equal(await dialog.locator('time').innerText(), await p.evaluate(date => new Date(date).toLocaleString('ar-YE',
      { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Aden' }), data.checkedAt));
    await p.evaluate(() => document.fonts.ready);
    if (process.env.VOUCHER_TEST_SHOTS) {
      await p.screenshot({ path: path.join(process.env.VOUCHER_TEST_SHOTS, 'voucher-' + width + '.png') });
    }
    const refresh = dialog.getByRole('button', { name: 'تحديث الرصيد' });
    await refresh.click();
    await dialog.getByRole('status').waitFor();
    await respond({ ...data, hasArchive: true, status: 'EXPIRED', usedBytes: '9007199254740993',
      uploadBytes: '9007199254740993', downloadBytes: '0', remainingBytes: '0' });
    await dialog.locator('summary').click();
    assert.equal(await dialog.getByText('9007199254740993', { exact: true }).count(), 2);
    assert.equal(await dialog.getByRole('progressbar').getAttribute('aria-valuenow'), '100');
    if (css) {
      for (const zoom of [1, 1.5]) {
        await p.evaluate(z => { document.documentElement.style.zoom = String(z); }, zoom);
        assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      }
      await p.evaluate(() => { document.documentElement.style.zoom = '1'; });
    }
    await refresh.click();
    await respond({ ...data, sessionCount: 0, activeSessionCount: 0, status: 'WAITING',
      uploadBytes: null, downloadBytes: null, usedBytes: null, remainingBytes: data.limitBytes,
      usedSeconds: null, remainingSeconds: 7200 });
    await dialog.getByText(/لم تُسجّل جلسات/).waitFor();
    assert.equal(await dialog.getByRole('progressbar').count(), 0);
    await refresh.click();
    await p.evaluate(() => window.respond(null, 403));
    await dialog.getByText(/صلاحياتك الحالية/).waitFor();
    assert.equal(await dialog.locator('time').count(), 0);
    await p.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    await p.waitForFunction(() => document.activeElement.textContent.trim() === 'رصيد الكرت');
    const requests = await p.evaluate(() => window.requests);
    assert.equal(requests.length, 5);
    assert.ok(requests.every(([url, cache]) => url === '/api/hotspot/voucher/card-id' && cache === 'no-store'));
    assert.deepEqual(errors, []);
    console.log('Voucher balance, exact usage, errors, keyboard and refresh passed', width, css ? 'styled' : 'unstyled');
    await p.close();
  }
} finally {
  await browser.close();
}
