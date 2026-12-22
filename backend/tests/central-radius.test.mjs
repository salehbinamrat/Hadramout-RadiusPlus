import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  attempt,
  linkAccounting,
  noteDecision,
  recentAttempts,
  reserveAdmission,
} from '../src/server/services/radius/attempts.ts';

const source = '192.0.2.4';
const card = { id: 'voucher', routerId: 'primary' };
const record = () => attempt('secondary', source, '192.0.2.5', Date.now());

test('central diagnostics redact untrusted attributes and unowned or ambiguous sources', async () => {
  const rows = [];
  let routers = [];
  const db = {
    router: { findMany: async () => routers },
    $executeRaw: async (sql, ...values) => rows.push(values),
  };
  const body = {
    username: 'fixture-code',
    password: 'fixture-secret',
    reason: 'ACCEPT',
    declared: 'fake',
    started: -1,
  };
  const owner = { id: 'secondary', isActive: true, authMode: 'radius' };
  for (const group of [
    [],
    [owner, owner],
    [{ ...owner, isActive: false }],
    [{ ...owner, authMode: 'local' }],
  ]) {
    routers = group;
    await noteDecision(db, source, body);
  }
  assert.equal(rows.length, 0);
  routers = [owner];
  await noteDecision(db, source, body);
  assert.match(rows[0][0], /^[a-f0-9]{32}$/);
  assert.deepEqual(rows[0].slice(1), ['secondary', source, null, null, 'POLICY', null]);
  assert.doesNotMatch(JSON.stringify(rows), /fixture|fake/);
});

test('diagnostics exclude ambiguous aliases and do not expose a Class token', async () => {
  const a = record();
  const rows = await recentAttempts(
    {
      $queryRaw: async () => [
        { ...a, outcome: 'ACCEPT', card: 1n, disconnectAck: 0n },
        { ...a, source: '192.0.2.8', outcome: 'AUTH' },
      ],
    },
    a.routerId,
    [source],
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].ref, a.id.slice(-8));
  assert.equal(rows[0].disconnectAck, false);
  assert.doesNotMatch(JSON.stringify(rows), new RegExp(a.id));
});

test('session linkage requires both opaque Class and a valid SQL session key', async () => {
  const a = record();
  const data = { nasIp: source, tag: '4852' + a.id, uniqueSessionId: 'e'.repeat(32), statusType: 'Stop' };
  const statements = [];
  const db = { $executeRaw: async (sql, ...params) => statements.push({ sql: sql.join('?'), params }) };
  for (const change of [
    { tag: '' },
    { tag: '0000' + a.id },
    { nasIp: 'host' },
    { uniqueSessionId: '1234' },
  ]) {
    await linkAccounting(db, { ...data, ...change });
  }
  assert.equal(statements.length, 0);
  await linkAccounting(db, data);
  assert.equal(statements.length, 1);
  assert.match(statements[0].sql, /BINARY r.username=BINARY v.code AND r.nasipaddress=t.source_ip/);
  assert.ok(statements[0].params.includes(a.id));
});

test('admission takes a lock before reading active sessions and pending decisions together', async () => {
  for (const [limit, used, expected] of [
    [1, 1n, 'SIMULTANEOUS_LIMIT'],
    [2, 1n, 'OK'],
    [null, 0n, 'CHANGED'],
    [-1, 0n, 'CHANGED'],
  ]) {
    const queries = [];
    const tx = {
      $queryRaw: async (parts) => {
        queries.push(parts.join('?'));
        return queries.length === 1 ? [{ sharedUsers: limit }] : [{ n: used }];
      },
      $executeRaw: async (parts) => queries.push(parts.join('?')),
    };
    const result = await reserveAdmission({ $transaction: (fn) => fn(tx) }, record(), card, 'fixture');
    assert.equal(result, expected);
    assert.match(queries[0], /FOR UPDATE/);
    if (limit > 0) assert.match(queries[1], /FROM radacct[\s\S]*FROM radius_attempts/);
    assert.equal(
      queries.some((q) => q.includes('INSERT')),
      expected === 'OK',
    );
  }
});

test('installed templates match and central card operations stay independent of RouterOS API', () => {
  const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  for (const [folder, file] of [
    ['mods', 'rest'],
    ['sites', 'default'],
  ]) {
    assert.equal(
      read('freeradius-config/' + folder + '-available/' + file),
      read('freeradius-config/' + folder + '-enabled/' + file),
    );
  }
  for (const path of [
    'hotspot.service',
    'voucher-transfer',
    'voucher-issue-request',
    'radius/import-stock',
    'radius/stock-audit',
    'radius/attempts',
  ]) {
    assert.doesNotMatch(
      read('src/server/services/' + path + '.ts').replace(/^\s*\/\/.*$/gm, ''),
      /\/ip\/hotspot\/user|syncVoucherToMikrotik|syncVoucherToAssignedRouter|RouterOSAPI|\/tool\/user-manager/,
    );
  }
});
