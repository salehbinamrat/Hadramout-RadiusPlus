// Synthetic data only. No device, network or external process is needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { approvedStarlinkEndpoint, uniqueSettings } from '../src/lib/network/starlink-inventory.ts';
import { expectedStarlinkIdentity, starlinkReadiness } from '../src/lib/network/starlink-diagnostics.ts';

const ready = { routeConfigured: true, identityConfigured: true };
const blocked = { routeConfigured: false, identityConfigured: false };
const row = i => ({
  key: 'wan' + i,
  endpoint: '192.168.' + (100 + Math.floor(i / 150)) + '.' + (100 + i % 150),
  deviceId: 'ut01000000-00000000-' + String(i).padStart(8, '0'),
});
const legacy = n => JSON.stringify(Object.fromEntries(Array.from({length:n}, (_, i) => {
  const { key, deviceId } = row(i + 1);
  return [key, deviceId];
})));
const structured = rows => starlinkReadiness('', '', JSON.stringify(rows));

test('legacy identity list distinguishes a missing setting from the 390/410 capacity boundary', () => {
  const small = legacy(390), large = legacy(410);
  assert.equal(Buffer.byteLength(small), 15493);
  assert.equal(Buffer.byteLength(large), 16293);
  assert.equal(starlinkReadiness('', '').configuration.state, 'missing');
  const old = starlinkReadiness('', small);
  assert.equal(old.configuration.state, 'ok');
  assert.equal(Array.from({length:390}, (_, i) => old(row(i + 1).key)).filter(item => item.identityConfigured).length, 390);
  const over = starlinkReadiness('', large);
  assert.equal(over.configuration.state, 'too-large');
  assert.match(over.configuration.messageAr, /16,000/);
  assert.deepEqual(over(row(1).key), blocked);
  assert.equal(uniqueSettings(large, () => true).state, 'too-large');
  assert.equal(starlinkReadiness('', small.padEnd(16000)).configuration.state, 'ok');
  assert.equal(starlinkReadiness(small.padEnd(16001), '').configuration.state, 'too-large');
  assert.equal(starlinkReadiness('', 'أ'.repeat(8001)).configuration.state, 'too-large');
});

test('505 maximum-length keys, private addresses and UT identities fit the structured UTF-8 budget', () => {
  const rows = Array.from({length:505}, (_, i) => ({
    ...row(i), key: String(i).padStart(60, 'k'), deviceId: 'ut' + String(i).padStart(96, 'a'),
  }));
  const raw = JSON.stringify(rows);
  assert.ok(Buffer.byteLength(raw) > 16000 && Buffer.byteLength(raw) < 120000);
  const lookup = structured(rows);
  assert.deepEqual(lookup.configuration, { source: 'inventory', state: 'ok', messageAr: null });
  for (const {key, endpoint, deviceId} of rows) {
    assert.deepEqual(lookup(key), ready);
    const binding = lookup.binding(key);
    assert.ok(binding.host === endpoint && binding.expected === deviceId);
  }
  assert.deepEqual(lookup(null), blocked);
  assert.equal(starlinkReadiness('', '', raw.padEnd(120000)).configuration.state, 'ok');
  for (const oversized of [raw.padEnd(120001), 'أ'.repeat(60001)]) {
    const over = starlinkReadiness('', '', oversized);
    assert.equal(over.configuration.state, 'too-large');
    assert.match(over.configuration.messageAr, /120,000/);
    assert.deepEqual(over(rows[0].key), blocked);
  }
});

test('ambiguous or malformed structured records never select an address or an identity', () => {
  const a = row(1), b = row(2);
  for (const [field, reason] of [['key','مفتاح'],['endpoint','عنوان'],['deviceId','هوية']]) {
    const settings = structured([a, { ...b, [field]: a[field] }]);
    assert.equal(settings.configuration.state, 'conflict');
    assert.ok(settings.configuration.messageAr.includes(reason));
    assert.deepEqual(settings(a.key), blocked);
    assert.deepEqual(settings(b.key), blocked);
    assert.ok(Object.values(a).every(v => !JSON.stringify(settings.configuration).includes(v)));
  }
  for (const bad of [null, {}, [], [1], [a, {...b, key: 'bad key'}], [a,{...b, endpoint:'8.8.8.8'}],
    [{...a, endpoint:'localhost'}], [{...a, deviceId:'KIT123'}], [{...a, extra:true}]]) {
    const settings = structured(bad);
    assert.equal(settings.configuration.state, 'invalid');
    assert.deepEqual(settings(a.key), blocked);
  }
  const duplicateMember = JSON.stringify([a]).replace('"key":', '"k\\u0065y":"duplicate","key":');
  assert.equal(starlinkReadiness('', '', duplicateMember).configuration.state, 'conflict');
  assert.equal(starlinkReadiness('{"a":"10.0.0.1","\\u0061":"10.0.0.2"}','').configuration.state, 'conflict');
  assert.equal(starlinkReadiness('{}', '', JSON.stringify([a])).configuration.state, 'conflict');
});

test('legacy ambiguous entries stay blocked and warn without hiding unrelated unique rows', () => {
  const a = row(1), b = row(2);
  const hosts = JSON.stringify({[a.key]: a.endpoint, [b.key]: b.endpoint, third: b.endpoint});
  const devices = JSON.stringify({[a.key]: a.deviceId, [b.key]: b.deviceId, third: b.deviceId});
  const lookup = starlinkReadiness(hosts, devices);
  assert.equal(lookup.configuration.state, 'partial');
  assert.deepEqual(lookup(a.key), ready);
  assert.deepEqual(lookup(b.key), blocked);
  assert.deepEqual(lookup('third'), blocked);
  assert.deepEqual(lookup('constructor'), blocked);
});

test('readiness and individual checks follow changed environment without mixing old routes with new identities', () => {
  const names = ['HADRAMOUT_STARLINK_ENDPOINTS', 'HADRAMOUT_STARLINK_DEVICE_IDS', 'HADRAMOUT_STARLINK_INVENTORY'];
  const saved = names.map(key => process.env[key]);
  const first = row(1), next = {...row(2), key: first.key};
  try {
    for (const name of names) delete process.env[name];
    process.env[names[2]] = JSON.stringify([first]);
    const snapshot = starlinkReadiness();
    assert.deepEqual(snapshot(first.key), ready);
    assert.ok(approvedStarlinkEndpoint(first.key) === first.endpoint);
    assert.ok(expectedStarlinkIdentity(first.key) === first.deviceId);
    process.env[names[2]] = JSON.stringify([next]);
    assert.ok(snapshot.binding(first.key).expected === first.deviceId);
    assert.ok(expectedStarlinkIdentity(first.key) === next.deviceId);
    assert.ok(approvedStarlinkEndpoint(first.key) === next.endpoint);
    process.env[names[1]] = legacy(2);
    assert.equal(starlinkReadiness().configuration.state, 'conflict');
    assert.equal(expectedStarlinkIdentity(first.key), null);
    assert.equal(approvedStarlinkEndpoint(first.key), null);
  } finally {
    names.forEach((name,i) => { if (saved[i] === undefined) delete process.env[name]; else process.env[name] = saved[i]; });
  }
});
