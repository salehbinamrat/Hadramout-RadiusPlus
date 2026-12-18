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
    .replace(/\)\s*:\s*ParsedProfileUsageDuration\s*\|\s*null\s*\{/g, ') {')
    .replace(/^import\s+['"][^'"]+['"];?\s*$/gm, '')
    .replace(/^import\s+type\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '')
    .replace(/export\s+type\s+\w+\s*=[\s\S]*?;\n/g, '')
    .replace(/export\s+interface\s+\w+\s*\{[\s\S]*?\}\n/g, '')
    .replace(/\bprivate\s+readonly\s+/g, '')
    .replace(/\breadonly\s+/g, '')
    .replace(/new\s+(Map|Set)<[^>]+>\(/g, 'new $1(')
    .replace(/\(\s*(\w+)\s*:\s*\{[\s\S]*?\}\s*\)/g, '($1)')
    .replace(/(\w+)\?\s*:\s*\{[^}]*\}/g, '$1')
    .replace(/\)\s*:\s*(?:void|boolean|number|string|bigint|Set<string>|Record<string,\s*string>|LocalRouterGuardDecision|MikrotikByteLimitAttrs|VoucherAuthorizationDecision|VoucherLoginMode|AccountAuthOwnership|NormalizedVoucherCreationMode\s*\|\s*null|ResolvedVoucherCredentials|string\s*\|\s*null|number\s*\|\s*null|\{[\s\S]*?\})\s*\{/g, ') {')
    .replace(/(\w+)\??\s*:\s*(?:bigint\s*\|\s*number\s*\|\s*string\s*\|\s*null\s*\|\s*undefined|bigint\s*\|\s*number\s*\|\s*null\s*\|\s*undefined|number\s*\|\s*string\s*\|\s*null\s*\|\s*undefined|string\s*\|\s*null\s*\|\s*undefined|number\s*\|\s*null\s*\|\s*undefined|number\s*\|\s*null|string\s*\|\s*undefined|string\s*\|\s*null|RouterAuthModeLike\s*\|\s*null\s*\|\s*undefined|AccountOwnershipContext\s*\|\s*null\s*\|\s*undefined|AccountOwnershipContext\s*\|\s*null|Headers\s*\|\s*Record<string,\s*string\s*\|\s*undefined>|'IEC'\s*\|\s*'SI'|Record<string,\s*string>|LocalMikrotikTarget|AccountingPacketSample\[\]|VoucherQuotaInput|VoucherLoginMode|PortalKind|CookieHeaderSource|HeaderLike|number\[\]|bigint|number|string|boolean|unknown)/g, '$1')
    .replace(/export\s+const\s+(\w+)(?:\s*:\s*[^=]+)?\s*=/g, 'var $1 = exports.$1 =')
    .replace(/export\s+function\s+(\w+)/g, 'var $1 = exports.$1 = function $1')
    .replace(/export\s+class\s+(\w+)/g, 'var $1 = exports.$1 = class $1');

  const exportsObj = {};
  const sandbox = {
    exports: exportsObj,
    process,
    URL,
    Date,
    BigInt,
    Number,
    String,
    Math,
    Map,
    Set,
    RegExp,
    Headers,
    console,
  };
  vm.runInNewContext(js, sandbox, { filename: relPath });
  return exportsObj;
}

const radiusQuota = loadPureTsModule('backend/src/lib/radius-quota.ts');
const voucherGuard = loadPureTsModule('backend/src/lib/mikrotik-voucher-guard.ts');
const creationMode = loadPureTsModule('backend/src/lib/voucher-creation-mode.ts');
const loginPolicy = loadPureTsModule('backend/src/lib/voucher-login-policy.ts');
const portalCookie = loadPureTsModule('backend/src/server/auth/portal-cookie.ts');

const MiB = 1024n * 1024n;
const GiB = 1024n * 1024n * 1024n;
const TiB = 1024n * GiB;
const TWO_POW_32 = 4294967296n;

test('P0.1-CentralPolicy: Strictly blocks RADIUS vouchers, unassigned vouchers, unknown ownership, User Manager, and RADIUS routers', () => {
  const localRouter = { id: 'r-local', name: 'Local-NAS', authMode: 'local', isActive: true };
  const radiusRouter = { id: 'r-rad', name: 'Radius-NAS', authMode: 'radius', isActive: true };

  // 1. RADIUS-owned voucher MUST NEVER be written even to a local router
  const r1 = voucherGuard.evaluateLocalHotspotWriteGuard(localRouter, {
    accountId: 'v1',
    username: 'RAD100',
    accountAuthType: 'radius',
    assignedRouterId: 'r-local',
    isRadiusManaged: true,
  });
  assert.equal(r1.allowed, false);
  assert.equal(r1.code, 'ACCOUNT_RADIUS_OWNED');

  // 2. Unknown account type MUST be rejected (Fail-Closed)
  const r2 = voucherGuard.evaluateLocalHotspotWriteGuard(localRouter, {
    accountId: 'v2',
    username: 'UNK100',
    accountAuthType: 'unknown',
    assignedRouterId: 'r-local',
    isRadiusManaged: false,
  });
  assert.equal(r2.allowed, false);
  assert.equal(r2.code, 'ACCOUNT_TYPE_UNKNOWN');

  // 3. RADIUS router MUST NEVER receive local /ip/hotspot/user or /ppp/secret writes
  const r3 = voucherGuard.evaluateLocalPppSecretWriteGuard(radiusRouter, {
    accountId: 'p1',
    username: 'ppp01',
    accountAuthType: 'local',
    assignedRouterId: 'r-rad',
    isRadiusManaged: false,
  });
  assert.equal(r3.allowed, false);
  assert.equal(r3.code, 'ROUTER_NOT_LOCAL');

  // 4. User Manager is unconditionally forbidden
  const r4 = voucherGuard.evaluateCentralAccountWritePolicy({
    target: 'user_manager',
    router: localRouter,
    account: { accountId: 'v3', username: 'LOC1', accountAuthType: 'local', assignedRouterId: 'r-local', isRadiusManaged: false },
  });
  assert.equal(r4.allowed, false);
  assert.equal(r4.code, 'USER_MANAGER_FORBIDDEN');

  // 5. Router scope mismatch blocked
  const r5 = voucherGuard.evaluateLocalHotspotWriteGuard(localRouter, {
    accountId: 'v4',
    username: 'LOC2',
    accountAuthType: 'local',
    assignedRouterId: 'r-other',
    isRadiusManaged: false,
  });
  assert.equal(r5.allowed, false);
  assert.equal(r5.code, 'ROUTER_SCOPE_MISMATCH');

  // 6. Strictly isolated local-only account on matching local router is allowed
  const r6 = voucherGuard.evaluateLocalHotspotWriteGuard(localRouter, {
    accountId: 'v5',
    username: 'LOC3',
    accountAuthType: 'local',
    assignedRouterId: 'r-local',
    isRadiusManaged: false,
  });
  assert.equal(r6.allowed, true);
  assert.equal(r6.code, 'ALLOWED_LOCAL');
});

test('P0.4-QuotaMatrix: Exact 64-bit BigInt & Gigawords for all 14 mandatory sizes (100 MB .. 1 TB + Unlimited)', () => {
  const sizes = [
    ['100 MiB', 100n * MiB],
    ['500 MiB', 500n * MiB],
    ['1 GiB', 1n * GiB],
    ['5 GiB', 5n * GiB],
    ['10 GiB', 10n * GiB],
    ['25 GiB', 25n * GiB],
    ['50 GiB', 50n * GiB],
    ['100 GiB', 100n * GiB],
    ['150 GiB', 150n * GiB],
    ['160 GiB', 160n * GiB],
    ['200 GiB', 200n * GiB],
    ['500 GiB', 500n * GiB],
    ['1 TiB', 1n * TiB],
  ];

  for (const [label, bytes] of sizes) {
    const attrs = radiusQuota.splitMikrotikTotalLimit(bytes);
    const reconstructed =
      BigInt(attrs.totalLimitGigawords) * TWO_POW_32 + BigInt(attrs.totalLimitLow);
    assert.equal(
      reconstructed,
      bytes,
      `${label} failed exact 64-bit round-trip (${reconstructed} !== ${bytes})`,
    );
  }

  // Unlimited profile (usageQuotaBytes = null) returns no limit attributes and allows access
  const unlimited = radiusQuota.evaluateVoucherAuthorization({
    code: 'UNLIM1',
    status: 'ACTIVE',
    expiresAt: new Date('2027-01-01T00:00:00Z'),
    now: new Date('2026-12-13T00:00:00Z'),
    usageQuotaBytes: null,
    isLimitedQuotaProfile: false,
    sessions: [],
  });
  assert.equal(unlimited.allowed, true);
  assert.equal(unlimited.remainingBytes, null);

  // Fail-closed: limited profile with missing/corrupt quota MUST NOT become unlimited
  const corruptLimited = radiusQuota.evaluateVoucherAuthorization({
    code: 'LIMBAD1',
    status: 'ACTIVE',
    expiresAt: new Date('2027-01-01T00:00:00Z'),
    now: new Date('2026-12-13T00:00:00Z'),
    usageQuotaBytes: null,
    isLimitedQuotaProfile: true,
    sessions: [],
  });
  assert.equal(corruptLimited.allowed, false);
});

test('P0.5-RadacctRetention: 90-day archived usage preserves exact remaining balance before & after cleanup', () => {
  const now = new Date('2026-12-13T00:00:00Z');
  const expiresAt = new Date('2027-06-01T00:00:00Z');
  const quota = 50n * GiB;

  // Before cleanup: 12 GiB in old (>90d) radacct session + 3 GiB in recent session = 15 GiB used, 35 GiB remaining
  const beforeCleanup = radiusQuota.evaluateVoucherAuthorization({
    code: 'RET90',
    status: 'ACTIVE',
    expiresAt,
    now,
    usageQuotaBytes: quota,
    archivedBytes: 0n,
    sessions: [
      { sessionKey: 'old-95d', inputOctets: 0, inputGigawords: 1, outputOctets: 0, outputGigawords: 2 },
      { sessionKey: 'recent-1d', inputOctets: Number(1n * GiB), inputGigawords: 0, outputOctets: Number(2n * GiB), outputGigawords: 0 },
    ],
  });

  // After cleanup: old-95d deleted from radacct, its 12 GiB atomically archived in radacct_usage_archive
  const afterCleanup = radiusQuota.evaluateVoucherAuthorization({
    code: 'RET90',
    status: 'ACTIVE',
    expiresAt,
    now,
    usageQuotaBytes: quota,
    archivedBytes: 12n * GiB,
    sessions: [
      { sessionKey: 'recent-1d', inputOctets: Number(1n * GiB), inputGigawords: 0, outputOctets: Number(2n * GiB), outputGigawords: 0 },
    ],
  });

  assert.equal(beforeCleanup.allowed, true);
  assert.equal(afterCleanup.allowed, true);
  assert.equal(beforeCleanup.usedBytes, 15n * GiB);
  assert.equal(afterCleanup.usedBytes, 15n * GiB);
  assert.equal(beforeCleanup.remainingBytes, 35n * GiB);
  assert.equal(afterCleanup.remainingBytes, 35n * GiB);
});

test('P0.3-VoucherModes: Creation & login normalization preserve all 3 modes (username_only, same, different)', () => {
  assert.equal(creationMode.normalizeVoucherCreationMode('username-only'), 'username_only');
  assert.equal(creationMode.normalizeVoucherCreationMode('username_only'), 'username_only');
  assert.equal(creationMode.normalizeVoucherCreationMode('same'), 'same');
  assert.equal(creationMode.normalizeVoucherCreationMode('different'), 'different');
  assert.equal(creationMode.normalizeVoucherCreationMode('invalid_mode'), null);

  assert.equal(loginPolicy.normalizeArabicNumerals('١٢٣٤٥-۶۷۸۹۰'), '12345-67890');
  const uo = loginPolicy.resolveVoucherCredentials('username_only', ' ٩٩٨٨ ', null);
  assert.equal(uo.ok, true);
  assert.equal(uo.username, '9988');
  assert.equal(uo.password, '');
});

test('P0.7-PortalCookie: extractPortalToken("customer", headers) extracts HttpOnly cookie and Bearer fallback', () => {
  const cookieHeaders = new Headers({
    cookie: 'foo=bar; hadramout_customer_session=cust_tok_123; theme=dark',
  });
  assert.equal(portalCookie.extractPortalToken('customer', cookieHeaders), 'cust_tok_123');

  const bearerHeaders = new Headers({
    authorization: 'Bearer cust_bearer_456',
  });
  assert.equal(portalCookie.extractPortalToken('customer', bearerHeaders), 'cust_bearer_456');

  const emptyHeaders = new Headers();
  assert.equal(portalCookie.extractPortalToken('customer', emptyHeaders), null);
});

test('P0: persisted zero remains unlimited without weakening finite duration policy', () => {
  assert.equal(radiusQuota.storedUsageDurationToSeconds(0, 'HOURS'), null);
  assert.equal(radiusQuota.storedUsageDurationToSeconds(null, 'HOURS'), null);
  assert.equal(radiusQuota.storedUsageDurationToSeconds(15, 'MINUTES'), 900);
  assert.throws(() => radiusQuota.durationToSeconds(0, 'HOURS'), /Invalid finite/);
  assert.throws(() => radiusQuota.storedUsageDurationToSeconds(-1, 'HOURS'), /Invalid finite/);
  assert.throws(() => radiusQuota.storedUsageDurationToSeconds(5, 'UNKNOWN'), /Unknown/);
});

test('P0: profile input stores canonical unlimited and rejects ambiguous or out-of-range periods', () => {
  for (const input of [undefined, null, '', 0, '000']) {
    assert.equal(radiusQuota.parseProfileUsageDuration(input, 'HOURS')?.duration, null);
  }
  const valid = radiusQuota.parseProfileUsageDuration(' 15 ', 'MINUTES');
  assert.equal(valid?.duration, 15);
  assert.equal(valid?.unit, 'MINUTES');
  for (const input of [false, true, -1, '-1', 1.5, '1.5', '2e3', '15days', 2147483648]) {
    assert.equal(radiusQuota.parseProfileUsageDuration(input, 'HOURS'), null);
  }
  assert.equal(radiusQuota.parseProfileUsageDuration(1, 'MONTHS'), null);
});

const calendarValidity = loadPureTsModule('backend/src/lib/voucher-calendar-validity.ts');

test('P0 calendar: first 24-hour validity bounds a 30-day usage allowance before first login', () => {
  const now = new Date('2026-12-15T03:30:00Z');
  const expiry = new Date(calendarValidity.voucherCalendarDeadlineMs(now.getTime(), null, null, 24, 'HOURS'));
  const base = {code: 'TEST-CALENDAR', status: 'WAITING', now, expiresAt: expiry, sessions: []};
  const decision = radiusQuota.evaluateVoucherAuthorization({...base, usageDurationSeconds: 30 * 86400});
  assert.equal(decision.allowed, true);
  assert.equal(decision.effectiveSessionTimeoutSeconds, 86400);
  assert.equal(radiusQuota.evaluateVoucherAuthorization({...base, usageDurationSeconds: 1800}).effectiveSessionTimeoutSeconds, 1800);
  assert.equal(radiusQuota.evaluateVoucherAuthorization({...base, usageDurationSeconds: null}).effectiveSessionTimeoutSeconds, 86400);
});

test('P0 calendar: reconnect keeps original expiration; preassigned earlier deadline is never extended', () => {
  const first = Date.parse('2026-12-15T03:30:00Z');
  const expiry = first + 86400000;
  const reconnect = first + 3600000;
  assert.equal(calendarValidity.voucherCalendarDeadlineMs(reconnect, first, expiry, 30, 'DAYS'), expiry);
  assert.equal(calendarValidity.voucherCalendarDeadlineMs(reconnect, first, null, 1, 'DAYS'), expiry);
  assert.equal(calendarValidity.voucherCalendarDeadlineMs(first, null, first + 60000, 1, 'DAYS'), first + 60000);
  const base = {code: 'TEST-CALENDAR', status: 'ACTIVE', expiresAt: new Date(expiry), sessions: []};
  assert.equal(radiusQuota.evaluateVoucherAuthorization({...base, now: new Date(reconnect)}).effectiveSessionTimeoutSeconds, 82800);
  assert.equal(radiusQuota.evaluateVoucherAuthorization({...base, now: new Date(expiry)}).allowed, false);
});

test('P0 calendar: invalid finite validity never becomes unlimited; standard units match persisted calculation', () => {
  const now = Date.parse('2026-12-15T03:30:00Z');
  for (const value of [0, -1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => calendarValidity.voucherCalendarDeadlineMs(now, null, null, value, 'HOURS'));
  }
  assert.throws(() => calendarValidity.voucherCalendarDeadlineMs(now, null, null, 1, 'UNKNOWN'));
  assert.throws(() => calendarValidity.voucherCalendarDeadlineMs(now, NaN, null, 1, 'DAYS'));
  assert.throws(() => calendarValidity.voucherCalendarDeadlineMs(now, null, NaN, 1, 'DAYS'));
  for (const [unit, seconds] of [['MINUTES',60],['HOURS',3600],['DAYS',86400],['MONTHS',2592000]]) {
    assert.equal(calendarValidity.voucherCalendarDeadlineMs(now, null, null, 1, unit), now + seconds * 1000);
  }
});
