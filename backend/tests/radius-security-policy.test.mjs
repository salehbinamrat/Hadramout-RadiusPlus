import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveBlastRadiusPolicy,
  redactSensitiveSecrets,
} from '../src/lib/radius-security-policy.ts';

test('BlastRADIUS policy defaults to RouterOS v6 compatible mode when unset', () => {
  const policy = resolveBlastRadiusPolicy({});
  assert.equal(policy.requireMessageAuthenticator, 'no');
  assert.equal(policy.limitProxyState, 'no');
  assert.equal(policy.hardened, false);
  assert.match(policy.recommendationAr, /RouterOS v6/);
});

test('BlastRADIUS policy supports auto and yes hardening for RouterOS v7.15.3+', () => {
  const autoPolicy = resolveBlastRadiusPolicy({
    FREERADIUS_REQUIRE_MESSAGE_AUTHENTICATOR: 'auto',
    FREERADIUS_LIMIT_PROXY_STATE: 'auto',
  });
  assert.equal(autoPolicy.requireMessageAuthenticator, 'auto');
  assert.equal(autoPolicy.limitProxyState, 'auto');
  assert.equal(autoPolicy.hardened, true);

  const strictPolicy = resolveBlastRadiusPolicy({
    FREERADIUS_REQUIRE_MESSAGE_AUTHENTICATOR: 'YES',
    FREERADIUS_LIMIT_PROXY_STATE: 'true',
  });
  assert.equal(strictPolicy.requireMessageAuthenticator, 'yes');
  assert.equal(strictPolicy.limitProxyState, 'yes');
  assert.equal(strictPolicy.hardened, true);
});

test('BlastRADIUS policy falls back safely on invalid env values', () => {
  const policy = resolveBlastRadiusPolicy({
    FREERADIUS_REQUIRE_MESSAGE_AUTHENTICATOR: 'invalid_value',
  });
  assert.equal(policy.requireMessageAuthenticator, 'no');
  assert.equal(policy.hardened, false);
});

test('redactSensitiveSecrets strips known secrets, RouterOS params, headers, and DB URLs', () => {
  const raw =
    'Router login failed for admin with password=MySuperSecret99! and secret="RadiusKey#2026" ' +
    'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig ' +
    'mysql://root:DbPass123@127.0.0.1:3306/hadramout ' +
    'raw-token=CustomKnownSecret42';

  const cleaned = redactSensitiveSecrets(raw, ['CustomKnownSecret42', 'MySuperSecret99!']);
  assert.ok(!cleaned.includes('MySuperSecret99!'));
  assert.ok(!cleaned.includes('RadiusKey#2026'));
  assert.ok(!cleaned.includes('eyJhbGciOiJIUzI1NiJ9'));
  assert.ok(!cleaned.includes('DbPass123'));
  assert.ok(!cleaned.includes('CustomKnownSecret42'));
  assert.ok(cleaned.includes('[REDACTED]'));
  assert.ok(cleaned.includes('mysql://root:[REDACTED]@127.0.0.1:3306/hadramout'));
});
