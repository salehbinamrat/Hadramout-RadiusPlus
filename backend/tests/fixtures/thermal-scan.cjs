// Optional lab dependencies are installed outside the application. Only use
// the generated fixture in agent-quote.lab.cjs, never a live print payload.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const jsQR = require('jsqr');
const { PNG } = require('pngjs');

module.exports = async function scanThermalCard(result, paper, card) {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(process.env.V24_DISPOSABLE_DB, 'yes');
  assert.equal(url.host, '127.0.0.1:3306');
  assert.equal(url.pathname, '/phase2_agent');
  assert.ok(['58','80'].includes(paper));
  const width = paper === '58' ? 384 : 576;
  const cssWidth = Math.round(Number(paper) * 96 / 25.4);
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  try {
    const page = await browser.newPage({
      offline: true, javaScriptEnabled: false,
      viewport: { width: cssWidth, height: 320 }, deviceScaleFactor: width / cssWidth,
    });
    await page.setContent(result.prefix + result.parts[0] + result.suffix);
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all(Array.from(document.images, image => image.decode()));
    });
    const image = PNG.sync.read(await page.screenshot({ fullPage: true }));
    assert.equal(image.width, width);
    // Mirror the three contrast settings. Never write the image or decoded
    // credentials to disk or to an assertion message.
    for (const threshold of [98, 128, 158]) {
      const data = new Uint8ClampedArray(image.data);
      for (let i = 0; i < data.length; i += 4) {
        const luminance = 0.299 * data[i] + 0.587 * data[i+1] + 0.114 * data[i+2];
        data[i] = data[i+1] = data[i+2] = luminance < threshold ? 0 : 255;
      }
      const decoded = jsQR(data, image.width, image.height);
      assert.ok(decoded?.data === card.code + ':' + card.password, 'Thermal QR mismatch');
      console.log('Verified synthetic QR raster', width, threshold);
    }
  } finally {
    await browser.close();
  }
};
