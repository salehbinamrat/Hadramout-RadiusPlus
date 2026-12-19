// From backend/ run node --conditions=react-server --import tsx --test tests/device-options.lab.cjs
// Deliberately no database or device. Any database access fails this test.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { customerCapabilities } = require('../src/server/services/customer-capabilities.ts');

test('the bundled adapter offers no modem control, including for a linked customer', () => {
  const linked = customerCapabilities({ routerId: 'lab' });
  const unlinked = customerCapabilities({ routerId: null });
  for (const result of [linked, unlinked]) {
    assert.equal(result.wifi.available, false);
    assert.equal(result.modemRestart.available, false);
    assert.match(result.modemRestart.reason, /غير مدعومة/);
  }
  assert.match(unlinked.wifi.reason, /لم يُربط/);
  assert.match(linked.wifi.reason, /غير مفعّلة/);
});

test('both fresh and resumed issues reject unsupported binding before database access', async () => {
  globalThis.prisma = new Proxy({}, { get() { throw Error('unexpected database access'); } });
  const { generateVouchers } = require('../src/server/services/hotspot.service.ts');
  for (const lockMac of [true, 1, 'false', null]) {
    for (const part of [undefined, 2]) {
      await assert.rejects(
        generateVouchers({ lockMac, part, quantity: 1, profileId: 'test', batchCode: 'lab' }, null),
        { code: 'VALIDATION', message: /ربط الكرت/ },
      );
    }
  }
});
