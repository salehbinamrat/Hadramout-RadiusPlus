import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertPrintHtmlBudget,
  createVoucherBackgroundRegistry,
  fillVisualVoucher,
  inspectRasterDataUrlDimensions,
  MAX_PRINT_HTML_BYTES,
  estimatePrintHtmlBytes,
  resolveVoucherPrintPassword,
} from '../src/lib/voucher-print-policy.ts';

function makePngDataUrl(width, height, extraPayloadBytes = 0) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrLen = Buffer.alloc(4);
  ihdrLen.writeUInt32BE(13, 0);
  const ihdrType = Buffer.from('IHDR', 'ascii');
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 2; // color type
  const crc = Buffer.alloc(4);
  const extra = extraPayloadBytes > 0 ? Buffer.alloc(extraPayloadBytes, 0x41) : Buffer.alloc(0);
  const full = Buffer.concat([sig, ihdrLen, ihdrType, ihdrData, crc, extra]);
  return `data:image/png;base64,${full.toString('base64')}`;
}

test('Order 06: 500 visual vouchers embed shared background image strictly once', () => {
  const largeBg = makePngDataUrl(1200, 600, 60_000); // ~80 KB base64
  const template = '<div class="hr-voucher-card"><img src="{{backgroundImage}}" alt="" style="position:absolute;inset:0;object-fit:cover;" /><span>{{username}}</span><span>{{password}}</span></div>';
  const registry = createVoucherBackgroundRegistry();
  const bgClass = registry.register(largeBg);
  assert.equal(bgClass, 'hr-bg-0');
  assert.equal(registry.size(), 1);

  const cards = [];
  for (let i = 0; i < 500; i++) {
    cards.push(
      fillVisualVoucher(
        template,
        { username: `HR-${String(i).padStart(4, '0')}`, password: `PW-${i}` },
        '',
        largeBg,
        { backgroundClassName: bgClass },
      ),
    );
  }
  const fullHtml = `<head>${registry.buildStyleTag()}</head><body>${cards.join('\n')}</body>`;

  const occurrences = fullHtml.split(largeBg).length - 1;
  assert.equal(occurrences, 1, 'Background data URL must appear exactly once across 500 vouchers');
  assert.ok(fullHtml.includes('class="hr-bg-layer hr-bg-0"'));
  assert.ok(Buffer.byteLength(fullHtml, 'utf8') < 500_000, '500 cards with 80KB bg should stay under 500KB total');
});

test('Order 06: resolveVoucherPrintPassword handles username_only, same, and different without fake passwords', () => {
  const userOnly = resolveVoucherPrintPassword('username_only', 'USR100', 'IGNORED');
  assert.deepEqual(userOnly, { mode: 'username_only', passwordDisplay: '', valid: true });

  const same = resolveVoucherPrintPassword('same', 'USR200', null);
  assert.deepEqual(same, { mode: 'same', passwordDisplay: 'USR200', valid: true });

  const diffOk = resolveVoucherPrintPassword('different', 'USR300', 'SEC300');
  assert.deepEqual(diffOk, { mode: 'different', passwordDisplay: 'SEC300', valid: true });

  const diffMissing = resolveVoucherPrintPassword('different', 'USR400', null);
  assert.equal(diffMissing.valid, false);
  assert.equal(diffMissing.passwordDisplay, '');
});

test('Order 06: inspectRasterDataUrlDimensions blocks pixel bombs and accepts valid rasters', () => {
  const okPng = makePngDataUrl(1024, 640);
  const resOk = inspectRasterDataUrlDimensions(okPng);
  assert.equal(resOk.ok, true);
  assert.equal(resOk.width, 1024);
  assert.equal(resOk.height, 640);

  const bombPng = makePngDataUrl(9000, 9000);
  const resBomb = inspectRasterDataUrlDimensions(bombPng);
  assert.equal(resBomb.ok, false);
  assert.equal(resBomb.reason, 'PIXEL_BOMB_EXCEEDED');

  const svgReject = inspectRasterDataUrlDimensions('data:image/svg+xml;base64,PHN2Zz4=');
  assert.equal(svgReject.ok, false);
});

test('Order 06: assertPrintHtmlBudget enforces explicit byte cap', () => {
  assert.equal(assertPrintHtmlBudget('<html>ok</html>').ok, true);
  const over = assertPrintHtmlBudget('a'.repeat(1024), 512);
  assert.equal(over.ok, false);
  assert.equal(over.bytes, 1024);
  assert.equal(MAX_PRINT_HTML_BYTES, 24 * 1024 * 1024);
});

test('estimatePrintHtmlBytes fails fast before assembly when estimated output exceeds 24 MiB', () => {
  const safe = estimatePrintHtmlBytes({
    voucherCount: 500,
    uniqueBackgroundBytes: 1_400_000,
    maxTemplateHtmlBytes: 4000,
    includeQr: true,
  });
  assert.equal(safe.ok, true);

  const oversized = estimatePrintHtmlBytes({
    voucherCount: 500,
    uniqueBackgroundBytes: 2_000_000,
    maxTemplateHtmlBytes: 60_000,
    includeQr: true,
  });
  assert.equal(oversized.ok, false);
  assert.ok(oversized.estimatedBytes > oversized.maxBytes);
});
