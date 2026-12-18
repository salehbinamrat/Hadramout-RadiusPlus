import test from 'node:test';
import assert from 'node:assert/strict';
import {
  YEMEN_PAYMENT_PROVIDERS,
  normalizePaymentReference,
  validateYemenPaymentReference,
  convertCurrency,
  formatMultiCurrency,
} from '../src/server/finance/yemen-payments.ts';

test('YemenPayments: includes core Yemen banks and e-wallets', () => {
  const codes = new Set(YEMEN_PAYMENT_PROVIDERS.map((p) => p.code));
  for (const required of ['kuraimi', 'jawali', 'onecash', 'floosak', 'tadhamon', 'ykb']) {
    assert.equal(codes.has(required), true, `missing provider ${required}`);
  }
});

test('YemenPayments: normalizes Arabic-Indic digits and validates transfer references', () => {
  assert.equal(normalizePaymentReference('  ك-١٢٣٤٥٦٧٨  '), 'ك12345678');
  assert.equal(normalizePaymentReference('KR-٩٨٧٦ ٥٤٣٢'), 'KR98765432');

  const ok = validateYemenPaymentReference('١٢٣٤٥٦٧٨٩٠', 'kuraimi');
  assert.equal(ok.valid, true);
  assert.equal(ok.normalized, '1234567890');

  const tooShort = validateYemenPaymentReference('123', 'jawali');
  assert.equal(tooShort.valid, false);

  const badChars = validateYemenPaymentReference('12345$%^', 'kuraimi');
  assert.equal(badChars.valid, false);
});

test('YemenPayments: converts YER / SAR / USD accurately and rejects invalid rates', () => {
  const rates = { SAR: 430, USD: 1620 };
  assert.equal(convertCurrency(100, 'SAR', 'YER', rates), 43000);
  assert.equal(convertCurrency(10, 'USD', 'YER', rates), 16200);
  assert.equal(convertCurrency(43000, 'YER', 'SAR', rates), 100);
  assert.equal(convertCurrency(1620, 'YER', 'USD', rates), 1);

  assert.throws(() => convertCurrency(-5, 'YER', 'SAR', rates));
  assert.throws(() => convertCurrency(100, 'SAR', 'YER', { SAR: 0, USD: 1620 }));
  assert.equal(formatMultiCurrency(43000, 'YER'), '43,000 ر.ي');
  assert.equal(formatMultiCurrency(100, 'SAR'), '100.00 ر.س');
  assert.equal(formatMultiCurrency(25.5, 'USD'), '$25.50');
});
