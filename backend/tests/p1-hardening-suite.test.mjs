import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const REPO_ROOT = path.resolve(process.cwd());

function loadPureTsModule(relPath) {
  const fullPath = path.join(REPO_ROOT, relPath);
  const src = fs.readFileSync(fullPath, 'utf8');

  const js = src
    .replace(/export\s+type\s+\w+\s*=[\s\S]*?;\n/g, '')
    .replace(/export\s+interface\s+\w+\s*\{[\s\S]*?\}\n/g, '')
    .replace(/\bprivate\s+readonly\s+/g, '')
    .replace(/\breadonly\s+/g, '')
    .replace(/new\s+(Map|Set)<[^>]+>\(/g, 'new $1(')
    // Remove function/method return types
    .replace(/\)\s*:\s*(?:void|boolean|number|string|bigint|ResolvedVoucherCredentials|NasDiagnosticsSnapshot|ServiceHealthState)\s*\{/g, ') {')
    // Remove parameter & variable type annotations
    .replace(/(\w+)\??\s*:\s*(?:VoucherLoginMode|ServiceHealthState|ProbeOutcome\s*\|\s*null|Date\s*\|\s*null|'radius'\s*\|\s*'local'|string\s*\|\s*null\s*\|\s*undefined|string\s*\|\s*null|string|number|boolean|Date)/g, '$1')
    // Remove inline object param type annotation in evaluateNasDiagnostics(params: { ... })
    .replace(/\(params:\s*\{[\s\S]*?\}\)/g, '(params)')
    .replace(/export\s+const\s+(\w+)\s*=/g, 'var $1 = exports.$1 =')
    .replace(/export\s+function\s+(\w+)/g, 'var $1 = exports.$1 = function $1')
    .replace(/export\s+class\s+(\w+)/g, 'var $1 = exports.$1 = class $1');

  const exportsObj = {};
  const sandbox = {
    exports: exportsObj,
    process,
    Date,
    Number,
    String,
    Math,
    RegExp,
    console,
  };
  vm.runInNewContext(js, sandbox, { filename: relPath });
  return exportsObj;
}

const loginPolicy = loadPureTsModule('backend/src/lib/voucher-login-policy.ts');
const nasDiag = loadPureTsModule('backend/src/lib/nas-diagnostics.ts');
const sanitizer = loadPureTsModule('frontend/src/lib/sanitize-html.ts');

test('P1-LoginModes: Normalizes Arabic-Indic & Persian digits in username only while preserving password verbatim', () => {
  assert.equal(loginPolicy.normalizeVoucherUsername('١٢٣٤٥-۶۷۸۹۰'), '12345-67890');

  // username-only mode
  const uo = loginPolicy.resolveVoucherCredentials('username-only', ' ٩٨٧٦٥ ', null);
  assert.equal(uo.ok, true);
  assert.equal(uo.username, '98765');
  assert.equal(uo.password, '');

  // different mode preserves exact spaces and case in password
  const diff = loginPolicy.resolveVoucherCredentials('different', '١٠٢٠', ' Pass Word! ');
  assert.equal(diff.ok, true);
  assert.equal(diff.username, '1020');
  assert.equal(diff.password, ' Pass Word! ');

  // same mode rejects mismatch
  const badSame = loginPolicy.resolveVoucherCredentials('same', '1020', '9999');
  assert.equal(badSame.ok, false);
});

test('P1-NAS-Diagnostics: API success NEVER marks RADIUS as connected when RADIUS auth is untested/down', () => {
  const now = new Date('2026-12-13T12:00:00Z');
  const snap = nasDiag.evaluateNasDiagnostics({
    routerId: 'r-main',
    routerName: 'MAIN-RB1100',
    authMode: 'radius',
    apiProbe: { ok: true, latencyMs: 12, checkedAt: now.toISOString(), error: null },
    radiusAuthProbe: { ok: false, latencyMs: null, checkedAt: now.toISOString(), error: 'Timeout' },
    lastAccountingPacketAt: null,
    now,
  });

  assert.equal(snap.api.state, 'connected');
  assert.equal(snap.radiusAuth.state, 'disconnected');
  assert.equal(snap.radiusAccounting.state, 'disconnected');
  assert.match(snap.overallSummaryAr, /لا يُعد الجهاز متصلاً بـ RADIUS/);
});

test('P1-XSS: sanitizeHtml strips script tags, event handlers, and javascript: URIs', () => {
  const dirty = '<div onclick="alert(1)"><script>evil()</script><a href="javascript:steal()">Link</a><img src="x" onerror="pwn()"><b>Safe</b></div>';
  const clean = sanitizer.sanitizeHtml(dirty);
  assert.doesNotMatch(clean, /<script/i);
  assert.doesNotMatch(clean, /onclick=/i);
  assert.doesNotMatch(clean, /onerror=/i);
  assert.doesNotMatch(clean, /javascript:/i);
  assert.match(clean, /<b>Safe<\/b>/);
});

test('P1-Hardening: db/client fatal uncaughtException handling, SQL indexes, CI concurrency, and XSS wiring', () => {
  const dbClient = fs.readFileSync(path.join(REPO_ROOT, 'backend/src/server/db/client.ts'), 'utf8');
  assert.match(dbClient, /isKnownRouterOsEmptyReplyError/);
  assert.match(dbClient, /process\.exit\(1\)/);

  const sqlMig = fs.readFileSync(path.join(REPO_ROOT, 'backend/prisma/migrations/20261213120000_hadramout_p0_indexes/migration.sql'), 'utf8');
  assert.match(sqlMig, /CREATE INDEX IF NOT EXISTS idx_radacct_user_stop_start/);
  assert.match(sqlMig, /CREATE INDEX IF NOT EXISTS idx_hotspot_vouchers_status_expires/);

  const ci = fs.readFileSync(path.join(REPO_ROOT, '.github/workflows/check-web.yml'), 'utf8');
  assert.match(ci, /cancel-in-progress:\s*true/);
  assert.match(ci, /p1-hardening-suite\.test\.mjs/);

  const emailPage = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/app/admin/settings/email/page.tsx'), 'utf8');
  assert.match(emailPage, /sanitizeHtml\(viewingEmail\.body\)/);
});
