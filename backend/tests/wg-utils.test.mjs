import test from 'node:test';
import assert from 'node:assert/strict';
import { isValidWireGuardPublicKey, removePeerFromConf } from '../src/lib/wg-utils.ts';

test('isValidWireGuardPublicKey accepts valid 44-char Base64 keys and rejects injection payloads', () => {
  assert.equal(isValidWireGuardPublicKey('aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789+/aBcDe='), true);
  assert.equal(isValidWireGuardPublicKey(''), false);
  assert.equal(isValidWireGuardPublicKey('shortkey='), false);
  assert.equal(isValidWireGuardPublicKey('aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789+/aBc;id'), false);
  assert.equal(isValidWireGuardPublicKey('$(whoami)'), false);
});

test('removePeerFromConf rejects malformed public keys before touching filesystem or shell', async () => {
  await assert.rejects(
    () => removePeerFromConf('bad-key; rm -rf /'),
    /Invalid WireGuard public key format/,
  );
});
