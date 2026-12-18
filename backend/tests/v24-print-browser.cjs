// Optional offline lab. Requires Playwright, Chromium and pdfinfo, outside the server dependencies.
// Render v24-print-live.cjs to an empty V24_PRINT_DIR before running this file.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

async function main() {
  const directory = process.env.V24_PRINT_DIR;
  assert.ok(directory && path.isAbsolute(directory), 'Set V24_PRINT_DIR to an absolute local test directory');
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined, headless: true,
    args: ['--disable-dev-shm-usage'],
  });
  try {
    const page = await browser.newPage({
      viewport: {width: 794, height: 1123}, locale: 'ar-YE', timezoneId: 'Asia/Aden',
    });
    await page.route('**/*', route => route.abort());
    await page.emulateMedia({media: 'print'});
    for (const paper of ['a4', '58', '80']) {
      const file = path.join(directory, paper);
      await page.setContent(fs.readFileSync(file + '.html', 'utf8'), {waitUntil: 'load'});
      const result = await page.evaluate(async () => {
        await document.fonts.ready;
        const card = document.querySelector('.hr-voucher-card');
        const rect = card.getBoundingClientRect();
        const bounds = document.body.getBoundingClientRect();
        const left = rect.left - bounds.left;
        const right = bounds.right - rect.right;
        const qr = card.querySelector('img[alt="QR"]');
        const bg = getComputedStyle(document.querySelector('.hr-bg-layer')).backgroundImage;
        return {
          rtl: getComputedStyle(document.body).direction === 'rtl',
          font: Array.from(document.fonts).some(f => f.status === 'loaded' && f.family === 'Cairo'),
          raster: bg.startsWith('url("data:image/png'),
          qr: qr.naturalWidth,
          inBounds: left >= -0.1 && right >= -0.1,
          inset: Math.min(left, right),
          imbalance: Math.abs(left - right),
          overflow: card.scrollHeight - card.clientHeight,
        };
      });
      assert.ok(result.rtl && result.font && result.raster && result.inBounds);
      if(paper !== 'a4') {
        assert.ok(result.inset >= 4 * 96 / 25.4, 'Thermal card touches the page edge');
        assert.ok(result.imbalance < 1, 'Thermal card must be horizontally centred');
      }
      assert.equal(result.qr, 240);
      assert.ok(result.overflow <= 1);
      const [width, height] = paper === 'a4' ? [210,297] : [Number(paper),80];
      await page.pdf({
        path: file + '.pdf', printBackground: true, preferCSSPageSize: true,
        width: width + 'mm', height: height + 'mm',
      });
      const info = execFileSync('pdfinfo', [file + '.pdf'], {encoding:'utf8',env:{...process.env,LC_ALL:'C'}});
      assert.match(info, /^Pages:\s+1\s*$/m);
      const size = info.match(/^Page size:\s+([\d.]+) x ([\d.]+) pts/m);
      assert.ok(size);
      assert.ok(Math.abs(Number(size[1]) * 25.4 / 72 - width) <= 0.5);
      assert.ok(Math.abs(Number(size[2]) * 25.4 / 72 - height) <= 0.5);
      console.log(paper, JSON.stringify(result), size[0]);
    }
  } finally {
    await browser.close();
  }
}
main().catch(error => {console.error(error.message);process.exitCode=1;});
