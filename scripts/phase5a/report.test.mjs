import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { verifyReport } from './report.mjs';

const script = fileURLToPath(new URL('./report.mjs', import.meta.url));
const commit = '38e20caa'.repeat(5);
const firstBoot = 'bf328452-ec82-4e95-a83f-9596ae03327a';
const secondBoot = 'd76f4dc4-b25e-4d83-846b-06f25de2d61d';
const names = ['salfanet-frontend', 'salfanet-backend', 'salfanet-cron', 'salfanet-wa'];
const privateText = 'guest-only-do-not-publish';
function fixture(debian = '12') {
  return {
    commit, debian, firstBoot, secondBoot, interfaces: ['lo'], uptimeMs: 24801, pm2: [...names],
    pm2Installer: { ok: true, saved:true, retryBlocked:true, unitRestored:true },
    nginx: true, mariadb: true, freeradius: true, health: true, outage503: true, recoveryMs: 1640,
    login: { ok: true, loopbackOnly:true, rebooted:true, nginx:true, loginRecorded:true, scopedDashboard:true, signedOut:true, fixtureDisabled:true },
    rollback: { ok: true, restoredCommit:commit, prePm2:true, healthVerified:true,
      journalClosed:true, singleHistoryEntry:true, balancePreserved:true, configurationPreserved:true },
    database: { ok: true, restoreMs: 217.25, allRowsMatch:true, schemaMatches:true, radiusTriggersVerified:true, laterWritePreserved:true },
    files: { ok: true, restoreMs: 1.591, synthetic:true, ownershipTest:"mixed-uid-gid", distinctOwners:2, distinctGroups:3 },
  };
}
const verify = report => verifyReport(report, commit, '12', firstBoot);

test('both Debian guests pass and PM2 ordering is immaterial', () => {
  for (const major of ['12', '13']) {
    const raw = fixture(major);
    raw.pm2.reverse();
    assert.deepEqual(verifyReport(raw, commit, major, firstBoot), fixture(major));
  }
});

test('the guest cannot supply the expected revision, release or first boot', () => {
  const raw = fixture();
  for (const field of ['commit', 'debian', 'firstBoot', 'secondBoot']) {
    assert.throws(() => verify({ ...raw, [field]: privateText }));
  }
  assert.throws(() => verifyReport(raw, 'c'.repeat(40), '12', firstBoot));
  assert.throws(() => verifyReport(raw, commit, '13', firstBoot));
  assert.throws(() => verifyReport(raw, commit, '12', secondBoot));
  assert.throws(() => verifyReport({ ...raw, commit: 'abcd' }, 'abcd', '12', firstBoot));
  assert.throws(() => verifyReport(fixture('11'), commit, '11', firstBoot));
  assert.throws(() => verifyReport(fixture(12), commit, 12, firstBoot));
  assert.throws(() => verifyReport({ ...raw, firstBoot: 'bad' }, commit, '12', 'bad'));
  for (const same of [firstBoot, firstBoot.toUpperCase()]) {
    assert.throws(() => verify({ ...raw, secondBoot: same }));
  }
});

test('every top-level field, check and restore measurement is mandatory', () => {
  for (const field of Object.keys(fixture())) {
    const raw = fixture();
    delete raw[field];
    assert.throws(() => verify(raw), field);
  }
  for (const field of ['nginx', 'mariadb', 'freeradius', 'health', 'outage503']) {
    for (const value of [false, 1, 'true']) assert.throws(() => verify({ ...fixture(), [field]: value }), field);
  }
  for (const field of ['login', 'database', 'files', 'rollback', 'pm2Installer']) {
    for (const invalid of [null, [], {}, { ok: false, restoreMs: 12 }, { ok: 'true', restoreMs: 12 }]) {
      assert.throws(() => verify({ ...fixture(), [field]: invalid }), field);
    }
    if (field !== 'login') assert.throws(() => verify({ ...fixture(), [field]: { ok: true } }));
  }
  for (const invalid of [null, [], 'guest', false]) assert.throws(() => verify(invalid));
});

test('a positive section flag cannot conceal a contradictory fixture result', () => {
  for (const [part, flag] of [['login', 'loopbackOnly'], ['login', 'signedOut'],
    ['database', 'schemaMatches'], ['database', 'allRowsMatch'], ['files', 'synthetic']]) {
    const raw = fixture();
    raw[part][flag] = false;
    assert.throws(() => verify(raw));
    raw[part][flag] = true;
    assert.deepEqual(verify(raw), fixture());
  }
});

test('a manual PM2 unit or partial installer evidence cannot qualify boot recovery', () => {
  for (const field of Object.keys(fixture().pm2Installer)) {
    for (const invalid of [undefined, false, 'true', 1]) {
      const raw = fixture();
      raw.pm2Installer[field] = invalid;
      assert.throws(() => verify(raw), field);
    }
  }
});

test('require the restored Git identity and each recovery checkpoint', () => {
  for (const field of Object.keys(fixture().rollback)) {
    const raw = fixture();
    raw.rollback[field] = field === 'restoredCommit' ? 'e'.repeat(40) : false;
    assert.throws(() => verify(raw), field);
  }
});

test('reject extra network interfaces and missing, repeated or unknown processes', () => {
  for (const interfaces of [[], 'lo', ['eth0'], ['lo', 'eth0'], ['lo', 'lo']]) {
    assert.throws(() => verify({ ...fixture(), interfaces }));
  }
  for (const pm2 of [names.join(','), names.slice(1), [...names, privateText],
    [...names.slice(1), names[1]], [...names.slice(1), privateText]]) {
    assert.throws(() => verify({ ...fixture(), pm2 }));
  }
});

test('refuse invented timings, type coercion and nonfinite values', () => {
  for (const value of [NaN, Infinity, -1, null, false, '1', {}, [10], 1e30]) {
    for (const key of ['uptimeMs', 'recoveryMs']) assert.throws(() => verify({ ...fixture(), [key]: value }));
    for (const key of ['database', 'files']) {
      assert.throws(() => verify({ ...fixture(), [key]: { ...fixture()[key], restoreMs: value } }));
    }
  }
  assert.throws(() => verify({ ...fixture(), uptimeMs: 0 }));
});

function run(t, contents, { args = [commit, '12', firstBoot], summary = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'phase5a-report-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, privateText + '.json');
  const destination = join(dir, 'summary.md');
  writeFileSync(file, contents);
  if (summary) writeFileSync(destination, 'Existing summary\n');
  const result = spawnSync(process.execPath, [script, file, ...args], {
    encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: summary ? destination : '' },
  });
  assert.ifError(result.error);
  const markdown = summary ? readFileSync(destination, 'utf8') : '';
  assert.ok(!(result.stdout + result.stderr + markdown).includes(privateText));
  return { ...result, markdown };
}

test('CLI emits only the allowlisted JSON and appends an Arabic job summary', t => {
  const raw = fixture();
  raw.notes = privateText;
  for (const part of ['login', 'database', 'files', 'rollback', 'pm2Installer']) {
    raw[part].private = { text: privateText };
    raw[part].details = [privateText];
  }
  raw.login.restoreMs = privateText;
  const result = run(t, JSON.stringify(raw));
  assert.equal(result.status, 0);
  assert.equal(result.stderr, '');
  assert.equal(result.stdout, JSON.stringify(fixture()) + '\n');
  assert.match(result.markdown, /^Existing summary\n/);
  assert.match(result.markdown, /Debian 12/);
  assert.match(result.markdown, /استعادة قاعدة البيانات/);
  assert.match(result.markdown, /استعادة الملفات/);
  assert.ok(result.markdown.includes(commit));
  const local = run(t, JSON.stringify(raw), { summary: false });
  assert.equal(local.status, 0);
  assert.equal(local.stdout, result.stdout);
});

test('CLI errors produce no artifact and do not quote malformed JSON, paths or untrusted arguments', t => {
  for (const failed of [
    run(t, '{"broken":' + privateText),
    run(t, JSON.stringify({ ...fixture(), login: { ok: false, details: privateText } })),
    run(t, JSON.stringify(fixture()), { args: [privateText, '12', firstBoot] }),
    run(t, JSON.stringify(fixture()), { args: [commit, '12'] }),
  ]) {
    assert.equal(failed.status, 1);
    assert.equal(failed.stdout, '');
    assert.match(failed.stderr, /فشل التحقق/);
    assert.match(failed.markdown, /فشل التحقق/);
  }
});
