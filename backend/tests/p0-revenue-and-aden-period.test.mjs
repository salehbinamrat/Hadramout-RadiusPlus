import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseAdenMonthRange,
  startOfAdenDayUtc,
  combineComprehensiveRevenue,
  formatHadramoutCurrency,
} from '../src/server/finance/aden-period.ts';
import { resolveVoucherPricing, snapshotVoucherPrices } from '../src/server/finance/historical-pricing.ts';

test('Order 05 P0: Asia/Aden half-open month boundaries are UTC+3 exact', () => {
  const res = parseAdenMonthRange('2026-03', new Date('2026-03-15T10:00:00Z'));
  assert.equal(res.valid, true);
  if (!res.valid) return;
  // 2026-03-01 00:00:00+03:00 == 2026-02-28 21:00:00Z
  assert.equal(res.startUtc.toISOString(), '2026-02-28T21:00:00.000Z');
  // 2026-04-01 00:00:00+03:00 == 2026-03-31 21:00:00Z
  assert.equal(res.endExclusiveUtc.toISOString(), '2026-03-31T21:00:00.000Z');
  assert.equal(res.isCurrentMonth, true);
  assert.equal(res.periodLabel, 'مارس 2026');
});

test('Order 05 P0: strict month validation rejects 00, 13, 99, and malformed strings', () => {
  for (const bad of ['2026-00', '2026-13', '2026-99', '2026-3', 'invalid', '1999-05']) {
    const res = parseAdenMonthRange(bad);
    assert.equal(res.valid, false, `Expected ${bad} to be rejected`);
  }
});

test('Order 05 P0: startOfAdenDayUtc rolls over at 21:00Z (00:00 Asia/Aden)', () => {
  // 2026-03-10 20:59:59Z is still 2026-03-10 23:59:59 in Aden -> start is 2026-03-09 21:00:00Z
  assert.equal(
    startOfAdenDayUtc(new Date('2026-03-10T20:59:59Z')).toISOString(),
    '2026-03-09T21:00:00.000Z',
  );
  // 2026-03-10 21:00:00Z is 2026-03-11 00:00:00 in Aden -> start is 2026-03-10 21:00:00Z
  assert.equal(
    startOfAdenDayUtc(new Date('2026-03-10T21:00:00Z')).toISOString(),
    '2026-03-10T21:00:00.000Z',
  );
});

test('Order 05 P0: historical voucher price snapshot is never overwritten by later profile price edits', () => {
  const snap = snapshotVoucherPrices({ costPrice: 400, sellingPrice: 500, resellerFee: 100 });
  // Later the operator edits profile sellingPrice to 800
  const resolved = resolveVoucherPricing({
    ...snap,
    profile: { costPrice: 600, sellingPrice: 800, resellerFee: 200 },
  });
  assert.equal(resolved.sellingPrice, 500);
  assert.equal(resolved.costPrice, 400);
  assert.equal(resolved.isHistoricalSnapshot, true);
});

test('Order 05 P0: comprehensive total revenue sums disjoint streams with English numerals and YER', () => {
  const rev = combineComprehensiveRevenue({
    hotspotVoucherRevenue: 125000,
    broadbandInvoiceRevenue: 340000,
  });
  assert.equal(rev.total, 465000);
  assert.equal(formatHadramoutCurrency(rev.total), '465,000 ر.ي');
});
