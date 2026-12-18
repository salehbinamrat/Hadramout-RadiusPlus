import test from 'node:test';
import assert from 'node:assert/strict';
import {
  encryptSecret,
  decryptSecret,
  isEncryptedSecret,
  maskSecret,
  rotateSecret,
  decryptSecretForRollback,
  decryptSecretSafe,
} from '../src/server/crypto/secret-vault.ts';

const MASTER_KEY = 'hadramout-test-master-key-2026-secure';
const OTHER_KEY = 'different-master-key-should-fail-decrypt';

test('SecretVault: AES-256-GCM roundtrip encrypts and decrypts router credentials cleanly', () => {
  const plain = 'MikroTik#API$Pass!967';
  const enc = encryptSecret(plain, MASTER_KEY);

  assert.equal(isEncryptedSecret(enc), true);
  assert.notEqual(enc, plain);
  assert.equal(decryptSecret(enc, MASTER_KEY), plain);
  // Idempotent: encrypting an already encrypted value returns it unchanged
  assert.equal(encryptSecret(enc, MASTER_KEY), enc);
});

test('SecretVault: random IV produces distinct ciphertexts for identical plaintexts', () => {
  const a = encryptSecret('same-secret', MASTER_KEY);
  const b = encryptSecret('same-secret', MASTER_KEY);
  assert.notEqual(a, b);
  assert.equal(decryptSecret(a, MASTER_KEY), 'same-secret');
  assert.equal(decryptSecret(b, MASTER_KEY), 'same-secret');
});

test('SecretVault: fails closed on wrong key or tampered ciphertext', () => {
  const enc = encryptSecret('radius-shared-secret', MASTER_KEY);
  assert.throws(() => decryptSecret(enc, OTHER_KEY));

  // Flip first byte of GCM authTag to deterministically verify tamper rejection
  const parts = enc.split(':');
  const tagBuf = Buffer.from(parts[3], 'base64url');
  tagBuf[0] ^= 0xff;
  parts[3] = tagBuf.toString('base64url');
  const tampered = parts.join(':');
  assert.throws(() => decryptSecret(tampered, MASTER_KEY));
  assert.throws(() => decryptSecret('enc:v1:invalid', MASTER_KEY));
});

test('SecretVault: transparently passes through legacy plaintext values and masks safely', () => {
  assert.equal(isEncryptedSecret('legacy-plain-pass'), false);
  assert.equal(decryptSecret('legacy-plain-pass', MASTER_KEY), 'legacy-plain-pass');
  assert.equal(maskSecret('1234567890'), '••••••7890');
  assert.equal(maskSecret(encryptSecret('secret', MASTER_KEY)), '•••••••• (مشفّر)');
});

test('SecretVault: supports zero-downtime key rotation, previous-key fallback, and rollback', () => {
  const oldKey = 'old-master-secret-key-at-least-32-chars!!';
  const newKey = 'new-master-secret-key-at-least-32-chars!!';
  const encOld = encryptSecret('mikrotik-api-pass-99', oldKey);

  // Previous-key fallback works during gradual rotation
  const readDuringRotation = decryptSecretSafe(encOld, {
    SECRETS_ENCRYPTION_KEY: newKey,
    SECRETS_ENCRYPTION_KEY_PREVIOUS: oldKey,
  });
  assert.equal(readDuringRotation, 'mikrotik-api-pass-99');

  // Rotate to new key and verify rollback
  const encNew = rotateSecret(encOld, oldKey, newKey);
  assert.equal(decryptSecret(encNew, newKey), 'mikrotik-api-pass-99');
  assert.equal(decryptSecretForRollback(encNew, newKey), 'mikrotik-api-pass-99');
});

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

test('SecretVault wiring: all RADIUS services and router API call sites decrypt secrets before use', () => {
  const root = join(process.cwd());
  const agentSessions=readFileSync(join(root,'backend/src/app/api/agent/sessions/route.ts'),'utf8')+readFileSync(join(root,'backend/src/server/services/radius/agent-session-page.ts'),'utf8');
  assert.doesNotMatch(agentSessions,/\.password|\.secret|decryptSecret|fetchLiveHotspotTrafficMap/);
  assert.match(agentSessions,/FROM radacct/);
  const requiredDecryptedFiles = [
    'backend/src/server/services/radius/coa-handler.service.ts',
    'backend/src/server/services/radius/freeradius.service.ts',
    'backend/src/app/api/network/routers/[id]/setup-radius/route.ts',
    'backend/src/app/api/pppoe/profiles/sync-mikrotik/route.ts',
    'backend/src/app/api/pppoe/users/sync-audit/route.ts',
    'backend/src/app/api/pppoe/users/sync-mikrotik/route.ts',
    'backend/src/app/api/sessions/disconnect/route.ts',
    'backend/src/app/api/sessions/realtime/route.ts',
  ];
  for (const rel of requiredDecryptedFiles) {
    const content = readFileSync(join(root, rel), 'utf8');
    assert.ok(content.includes('decryptSecret('), `${rel} must decrypt router/NAS secrets via decryptSecret`);
  }
  const frontendNext = readFileSync(join(root, 'frontend/next.config.ts'), 'utf8');
  for (const domain of ['midtrans.com', 'xendit.co', 'duitku.com', 'tripay.co.id']) {
    assert.ok(!frontendNext.includes(domain), `frontend/next.config.ts CSP must not allow Indonesian gateway ${domain}`);
  }
  const backendProxy = readFileSync(join(root, 'backend/src/proxy.ts'), 'utf8');
  for (const domain of ['fonnte.com', 'wablas.com', 'kirimi.id']) {
    assert.ok(!backendProxy.includes(domain), `backend/src/proxy.ts CSP must not allow Indonesian provider ${domain}`);
  }
});
