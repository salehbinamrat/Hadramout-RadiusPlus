import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const REPO_ROOT = path.resolve(process.cwd());

/**
 * Minimal zero-dependency TypeScript type-stripper for our pure domain modules
 * so these tests run directly under Node.js (without requiring tsx/node_modules)
 * as well as under `tsx --test` in GitHub Actions CI.
 */
function loadPureTsModule(relPath) {
  const fullPath = path.join(REPO_ROOT, relPath);
  const src = fs.readFileSync(fullPath, 'utf8');

  // Strip TS-only constructs in our pure modules safely
  let js = src
    // Remove `export type ... = ...;` (single & multi-line)
    .replace(/export\s+type\s+\w+\s*=[\s\S]*?;\n/g, '')
    // Remove `export interface ... { ... }`
    .replace(/export\s+interface\s+\w+\s*\{[\s\S]*?\}\n/g, '')
    // Remove `private readonly ` / `readonly `
    .replace(/\bprivate\s+readonly\s+/g, '')
    .replace(/\breadonly\s+/g, '')
    // Remove generic type arguments on Map/Set: `new Map<...>(...)`
    .replace(/new\s+(Map|Set)<[^>]+>\(/g, 'new $1(')
    .replace(/\)\s*:\s*ParsedProfileUsageDuration\s*\|\s*null\s*\{/g, ') {')
    // Remove return type annotations on functions/methods: `): ReturnType {`
    .replace(/\)\s*:\s*(?:void|boolean|number|string|bigint|Set<string>|CorsHeaderEntry\[\]|LocalRouterGuardDecision|MikrotikByteLimitAttrs|VoucherAuthorizationDecision|VoucherLoginMode|AccountAuthOwnership|number\s*\|\s*null|\{[\s\S]*?\})\s*\{/g, ') {')
    // Remove parameter & variable type annotations
    .replace(/(\w+)\??\s*:\s*(?:bigint\s*\|\s*number\s*\|\s*string\s*\|\s*null\s*\|\s*undefined|bigint\s*\|\s*number\s*\|\s*null\s*\|\s*undefined|'IEC'\s*\|\s*'SI'|number\s*\|\s*string\s*\|\s*null\s*\|\s*undefined|string\s*\|\s*null\s*\|\s*undefined|number\s*\|\s*null\s*\|\s*undefined|number\s*\|\s*null|string\s*\|\s*undefined|RouterAuthModeLike\s*\|\s*null\s*\|\s*undefined|AccountOwnershipContext\s*\|\s*null\s*\|\s*undefined|AccountOwnershipContext\s*\|\s*null|LocalMikrotikTarget|AccountingPacketSample\[\]|VoucherQuotaInput|HeaderReader|NodeJS\.ProcessEnv|number\[\]|bigint|number|string|Set<string>|unknown)/g, '$1')
    // Strip object-typed single parameter annotations like `(params: { ... })`
    .replace(/\(\s*(\w+)\s*:\s*\{[\s\S]*?\}\s*\)/g, '($1)')
    // Replace `export const/function/class` with assignments to exports
    .replace(/export\s+const\s+(\w+)\s*=/g, 'var $1 = exports.$1 =')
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
    console,
  };
  vm.runInNewContext(js, sandbox, { filename: relPath });
  return exportsObj;
}

const radiusQuota = loadPureTsModule('backend/src/lib/radius-quota.ts');
const voucherGuard = loadPureTsModule('backend/src/lib/mikrotik-voucher-guard.ts');
const proxyIp = loadPureTsModule('backend/src/lib/proxy-ip.ts');
const corsPolicy = loadPureTsModule('backend/src/lib/cors-policy.ts');

const GiB = 1024n * 1024n * 1024n;

test('P0-Quota: 25 GiB mandatory scenario (10 GiB used -> 15 GiB left -> reconnect -> stale/dup packets -> exhaustion)', () => {
  const now = new Date('2026-12-13T10:00:00Z');
  const expiresAt = new Date('2026-12-20T10:00:00Z');
  const totalQuota = 25n * GiB;

  // Session 1 consumes 10 GiB (split across 32-bit octets + Gigawords: 2 GiB in + 8 GiB out)
  const session1 = {
    sessionKey: 'sess-001',
    inputOctets: 2n * GiB,
    inputGigawords: 0n,
    outputOctets: 0n,
    outputGigawords: 2n, // 2 * 4 GiB = 8 GiB
    sessionTimeSeconds: 3600,
  };

  // Duplicate packet of session 1 + out-of-order stale packet (4 GiB)
  const session1Dup = { ...session1 };
  const session1Stale = {
    sessionKey: 'sess-001',
    inputOctets: 1n * GiB,
    inputGigawords: 0n,
    outputOctets: 3n * GiB,
    outputGigawords: 0n,
    sessionTimeSeconds: 1200,
  };

  const afterSession1 = radiusQuota.evaluateVoucherAuthorization({
    code: 'VCH25G',
    password: null,
    status: 'ACTIVE',
    now,
    expiresAt,
    usageQuotaBytes: totalQuota,
    sessions: [session1, session1Dup, session1Stale],
  });

  assert.equal(afterSession1.allowed, true);
  assert.equal(afterSession1.usedBytes, 10n * GiB);
  assert.equal(afterSession1.remainingBytes, 15n * GiB);
  // 15 GiB = 3 * 4 GiB + 3 GiB => Gigawords=3, Low=3 GiB
  assert.equal(afterSession1.mikrotikByteLimits.totalLimitGigawords, '3');
  assert.equal(afterSession1.mikrotikByteLimits.totalLimitLow, (3n * GiB).toString());

  // Session 2 consumes remaining 15 GiB
  const session2 = {
    sessionKey: 'sess-002',
    inputOctets: 3n * GiB,
    inputGigawords: 0n,
    outputOctets: 0n,
    outputGigawords: 3n, // 12 GiB
    sessionTimeSeconds: 5400,
  };

  const exhausted = radiusQuota.evaluateVoucherAuthorization({
    code: 'VCH25G',
    password: null,
    status: 'ACTIVE',
    now,
    expiresAt,
    usageQuotaBytes: totalQuota,
    sessions: [session1, session1Dup, session1Stale, session2],
  });

  assert.equal(exhausted.allowed, false);
  assert.equal(exhausted.reason, 'DATA_QUOTA_EXCEEDED');
  assert.equal(exhausted.remainingBytes, 0n);
});

test('P0-Quota: >150 GiB (160 GiB) 64-bit Gigawords accuracy without 32-bit overflow', () => {
  const now = new Date('2026-12-13T10:00:00Z');
  const totalQuota = 160n * GiB;
  // Used 50 GiB across two sessions
  const sessions = [
    { sessionKey: 'big-1', inputOctets: 2n * GiB, inputGigawords: 4n, outputOctets: 0n, outputGigawords: 3n, sessionTimeSeconds: 7200 }, // 18 + 12 = 30 GiB
    { sessionKey: 'big-2', inputOctets: 0n, inputGigawords: 2n, outputOctets: 0n, outputGigawords: 3n, sessionTimeSeconds: 3600 }, // 8 + 12 = 20 GiB
  ];

  const decision = radiusQuota.evaluateVoucherAuthorization({
    code: 'VCH160G',
    password: null,
    status: 'ACTIVE',
    now,
    usageQuotaBytes: totalQuota,
    sessions,
  });

  assert.equal(decision.allowed, true);
  assert.equal(decision.usedBytes, 50n * GiB);
  assert.equal(decision.remainingBytes, 110n * GiB);
  // 110 GiB = 27 * 4 GiB (108 GiB) + 2 GiB
  assert.equal(decision.mikrotikByteLimits.totalLimitGigawords, '27');
  assert.equal(decision.mikrotikByteLimits.totalLimitLow, (2n * GiB).toString());
});

test('P0-Auth: Preserves exact separate password (different mode) and enforces distinct expiry reasons', () => {
  const now = new Date('2026-12-13T10:00:00Z');

  // Separate password preserved verbatim (case + spaces)
  const diffPass = radiusQuota.evaluateVoucherAuthorization({
    code: 'USER101',
    voucherType: 'different',
    password: ' AbC 99! ',
    status: 'WAITING',
    now,
    sessions: [],
  });
  assert.equal(diffPass.allowed, true);
  assert.equal(diffPass.password, ' AbC 99! ');

  // Usage duration vs calendar validity (min wins)
  const timed = radiusQuota.evaluateVoucherAuthorization({
    code: 'TIME1',
    password: null,
    status: 'ACTIVE',
    now,
    expiresAt: new Date('2026-12-15T10:00:00Z'), // 48h calendar
    usageDurationSeconds: 7200, // 2h total usage
    sessions: [{ sessionKey: 's1', sessionTimeSeconds: 3000 }], // 50m used -> 4200s left
  });
  assert.equal(timed.allowed, true);
  assert.equal(timed.effectiveSessionTimeoutSeconds, 4200);

  // Usage duration exhausted while calendar still valid
  const durationDone = radiusQuota.evaluateVoucherAuthorization({
    code: 'TIME1',
    password: null,
    status: 'ACTIVE',
    now,
    expiresAt: new Date('2026-12-15T10:00:00Z'),
    usageDurationSeconds: 3600,
    sessions: [{ sessionKey: 's1', sessionTimeSeconds: 3600 }],
  });
  assert.equal(durationDone.allowed, false);
  assert.equal(durationDone.reason, 'USAGE_DURATION_EXCEEDED');

  // Simultaneous-Use limit
  const simLimit = radiusQuota.evaluateVoucherAuthorization({
    code: 'SIM1',
    password: null,
    status: 'ACTIVE',
    now,
    sharedUsers: 1,
    activeSessionCount: 1,
    sessions: [],
  });
  assert.equal(simLimit.allowed, false);
  assert.equal(simLimit.reason, 'SIMULTANEOUS_LIMIT');

  // Admin disabled
  const disabled = radiusQuota.evaluateVoucherAuthorization({
    code: 'DIS1',
    password: null,
    status: 'DISABLED',
    now,
    sessions: [],
  });
  assert.equal(disabled.allowed, false);
  assert.equal(disabled.reason, 'ADMIN_DISABLED');
});

test('P0-Guard: Strictly blocks MikroTik local Hotspot user writes for RADIUS routers', () => {
  assert.equal(
    voucherGuard.evaluateLocalHotspotWriteGuard({ id: 'r1', name: 'MAIN', authMode: 'radius', isActive: true }).allowed,
    false,
  );
  assert.equal(
    voucherGuard.evaluateLocalHotspotWriteGuard({ id: 'r2', name: 'DEFAULT', authMode: null, isActive: true }).allowed,
    false,
  );
  assert.equal(
    voucherGuard.evaluateLocalHotspotWriteGuard({ id: 'r3', name: 'LOCAL-OFF', authMode: 'local', isActive: false }).allowed,
    false,
  );
  assert.equal(
    voucherGuard.evaluateLocalHotspotWriteGuard({ id: 'r4', name: 'LOCAL-ON', authMode: 'local', isActive: true }).allowed,
    false,
  );
});

test('P0-Security: Anti-IP-spoofing extraction & bounded rate limiter eviction', () => {
  const makeHeaders = (obj) => ({ get: (k) => obj[k.toLowerCase()] ?? null });

  // Spoofed leftmost X-Forwarded-For must NOT beat real proxy-appended rightmost IP
  const spoofed = proxyIp.extractTrustedClientIp(
    makeHeaders({ 'x-forwarded-for': '192.168.200.55, 203.0.113.10, 127.0.0.1' }),
  );
  assert.equal(spoofed, '203.0.113.10');

  // Nginx X-Real-IP takes precedence over spoofed X-Forwarded-For
  const withRealIp = proxyIp.extractTrustedClientIp(
    makeHeaders({ 'x-real-ip': '198.51.100.42', 'x-forwarded-for': '10.0.0.1' }),
  );
  assert.equal(withRealIp, '198.51.100.42');

  // Bounded rate limiter enforces limit and caps memory size
  const limiter = new proxyIp.BoundedRateLimiter(3);
  assert.equal(limiter.check('ip1', 2, 1000, 100), true);
  assert.equal(limiter.check('ip1', 2, 1000, 200), true);
  assert.equal(limiter.check('ip1', 2, 1000, 300), false); // blocked
  limiter.check('ip2', 2, 1000, 300);
  limiter.check('ip3', 2, 1000, 300);
  limiter.check('ip4', 2, 1000, 300);
  assert.ok(limiter.size <= 3, `Expected bounded size <= 3, got ${limiter.size}`);
});

test('P0-Security: CORS policy never pairs wildcard origin with credentials', () => {
  const headers = corsPolicy.buildApiCorsHeaders({ NEXTAUTH_URL: 'https://radius.hadramout.example/admin' });
  const origin = headers.find((h) => h.key === 'Access-Control-Allow-Origin')?.value;
  const creds = headers.find((h) => h.key === 'Access-Control-Allow-Credentials')?.value;
  assert.equal(origin, 'https://radius.hadramout.example');
  assert.equal(creds, 'true');
  assert.notEqual(origin, '*');

  const explicit = corsPolicy.buildApiCorsHeaders({ ALLOWED_ORIGINS: '*, https://panel.hadramout.net' });
  assert.equal(explicit.find((h) => h.key === 'Access-Control-Allow-Origin')?.value, 'https://panel.hadramout.net');
});

test('P0-Regression: Source-level security, FreeRADIUS, and Fiber removal contracts', () => {
  const agentJwt = fs.readFileSync(path.join(REPO_ROOT, 'backend/src/server/auth/agent-jwt.ts'), 'utf8');
  assert.match(agentJwt, /Fail-Closed/i);
  assert.doesNotMatch(agentJwt, /fall back to\s*\/\/\s*signature-only/i);

  const hotspotSvc = fs.readFileSync(path.join(REPO_ROOT, 'backend/src/server/services/mikrotik/hotspot-voucher.service.ts'), 'utf8');
  assert.match(hotspotSvc, /Central RADIUS vouchers cannot be copied/);
  assert.match(hotspotSvc, /authMode:\s*'local'/);

  const restMod = fs.readFileSync(path.join(REPO_ROOT, 'backend/freeradius-config/mods-available/rest'), 'utf8');
  assert.match(restMod, /Acct-Input-Gigawords/);
  assert.match(restMod, /Acct-Output-Gigawords/);
  assert.match(restMod, /Acct-Unique-Session-Id/);

  const adminLayout = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/app/admin/AdminClientLayout.tsx'), 'utf8');
  assert.doesNotMatch(adminLayout, /nav\.oltAndOnu|nav\.genieacs|nav\.splitterDiagrams|nav\.networkTrace/);
  assert.match(adminLayout, /nav\.starlinkManagement/);

  const tzBackend = fs.readFileSync(path.join(REPO_ROOT, 'backend/src/lib/timezone.ts'), 'utf8');
  assert.match(tzBackend, /Asia\/Aden/);
});

test('P0 credentials: explicit modes never silently fall back to the card code', () => {
  const base = {code:'CARD123', status:'ACTIVE', now:new Date('2026-12-14T00:00:00Z'), sessions:[]};
  for (const mode of ['different','separate','user_pass']) {
    for (const password of [null, undefined, '', base.code]) {
      const decision = radiusQuota.evaluateVoucherAuthorization({...base,voucherType:mode,password});
      assert.equal(decision.allowed,false);
      assert.equal(decision.reason,'INVALID_CREDENTIAL_CONFIG');
    }
    const decision = radiusQuota.evaluateVoucherAuthorization({...base,voucherType:mode,password:' AbC! '});
    assert.equal(decision.allowed,true);
    assert.equal(decision.password,' AbC! ');
  }
  for (const mode of ['', 'unknown', 'typo']) assert.equal(radiusQuota.evaluateVoucherAuthorization({...base,voucherType:mode}).allowed,false);
  assert.equal(radiusQuota.evaluateVoucherAuthorization({...base,voucherType:'same',password:'other'}).allowed,false);
  assert.equal(radiusQuota.evaluateVoucherAuthorization({...base,voucherType:'same',password:null}).password,base.code);
  for (const mode of ['username_only','username-only','user_only','no_password']) {
    const decision=radiusQuota.evaluateVoucherAuthorization({...base,voucherType:mode,password:null});
    assert.equal(decision.allowed,true);
    assert.equal(decision.password,'');
  }
});
test('P0 validity: subsecond remaining time cannot become an unbounded session', () => {
  const base={code:'TIMED',status:'ACTIVE',now:new Date('2026-12-14T00:00:00.000Z'),sessions:[]};
  for (const delta of [-1,0,1,999]) {
    const decision=radiusQuota.evaluateVoucherAuthorization({...base,expiresAt:new Date(base.now.getTime()+delta)});
    assert.equal(decision.allowed,false);
    assert.equal(decision.reason,'CALENDAR_EXPIRED');
  }
  const valid=radiusQuota.evaluateVoucherAuthorization({...base,expiresAt:new Date(base.now.getTime()+1000)});
  assert.equal(valid.allowed,true);
  assert.equal(valid.effectiveSessionTimeoutSeconds,1);
  assert.equal(radiusQuota.evaluateVoucherAuthorization({...base,expiresAt:new Date(NaN)}).reason,'INVALID_VALIDITY_CONFIG');
  assert.equal(radiusQuota.evaluateVoucherAuthorization({...base,now:new Date(NaN)}).allowed,false);
});
test('P0 quota: unsafe numeric input must not authorize imprecise limits', () => {
  const base={code:'LIMIT',status:'ACTIVE',now:new Date('2026-12-14T00:00:00Z'),sessions:[]};
  for (const bytes of [1.5,Number.MAX_SAFE_INTEGER+1,NaN,Infinity]) {
    const decision=radiusQuota.evaluateVoucherAuthorization({...base,usageQuotaBytes:bytes});
    assert.equal(decision.allowed,false);
    assert.equal(decision.reason,'INVALID_QUOTA_CONFIG');
  }
  const exact=9007199254740993n;
  assert.equal(radiusQuota.evaluateVoucherAuthorization({...base,usageQuotaBytes:exact}).remainingBytes,exact);
});


test('P0 central guard: rejects unknown runtime targets and missing router identity', () => {
  const router = { id:'nas-1', authMode:'local', isActive:true };
  const account = { accountAuthType:'local', assignedRouterId:'nas-1', isRadiusManaged:false };
  assert.equal(voucherGuard.evaluateCentralAccountWritePolicy({target:'unexpected',router,account}).code,'TARGET_UNKNOWN');
  assert.equal(voucherGuard.evaluateCentralAccountWritePolicy({target:'hotspot_user',router:{...router,id:''},account}).code,'ROUTER_MISSING');
  for (const target of ['hotspot_user','ppp_secret']) {
    assert.equal(voucherGuard.evaluateCentralAccountWritePolicy({target,router,account}).allowed,true);
    assert.equal(voucherGuard.evaluateCentralAccountWritePolicy({target,router,account:{...account,isRadiusManaged:true}}).allowed,false);
  }
});

test('P0 validity: malformed finite durations never become unlimited', () => {
  const base = {code:'CARD',status:'ACTIVE',now:new Date('2026-12-14T00:00:00Z'),sessions:[]};
  for (const duration of [0,-1,0.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1]) {
    assert.equal(radiusQuota.evaluateVoucherAuthorization({...base,usageDurationSeconds:duration}).reason,'INVALID_VALIDITY_CONFIG');
    assert.throws(()=>radiusQuota.durationToSeconds(duration,'HOURS'));
  }
  assert.throws(()=>radiusQuota.durationToSeconds(1,'UNKNOWN'));
  assert.equal(radiusQuota.durationToSeconds(null,'HOURS'),null);
  assert.equal(radiusQuota.durationToSeconds(2,'HOURS'),7200);
  assert.equal(radiusQuota.evaluateVoucherAuthorization({...base,usageDurationSeconds:1}).effectiveSessionTimeoutSeconds,1);
});

test('P0 authorization: unknown status fails closed without expiring a valid card', () => {
  const base = {code:'CARD',now:new Date('2026-12-14T00:00:00Z'),sessions:[]};
  for (const status of ['', 'TYPO', 'DELETED']) {
    assert.equal(radiusQuota.evaluateVoucherAuthorization({...base,status}).reason,'INVALID_ACCOUNT_CONFIG');
  }
  for (const status of ['WAITING','ACTIVE','SOLD']) assert.equal(radiusQuota.evaluateVoucherAuthorization({...base,status}).allowed,true);
  assert.equal(radiusQuota.evaluateVoucherAuthorization({...base,status:'EXPIRED'}).reason,'CALENDAR_EXPIRED');
});

test('P0 archive: corrupt counters cannot silently restore spent balance', () => {
  const base = {code:'CARD',status:'ACTIVE',now:new Date('2026-12-14T00:00:00Z'),sessions:[],usageQuotaBytes:100n};
  for (const archivedBytes of [-1n,-1,1.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1,'','bad','-1']) {
    assert.equal(radiusQuota.evaluateVoucherAuthorization({...base,archivedBytes}).reason,'INVALID_QUOTA_CONFIG');
  }
  for (const archivedDurationSeconds of [-1,1.5,NaN,Infinity]) {
    assert.equal(radiusQuota.evaluateVoucherAuthorization({...base,archivedDurationSeconds}).reason,'INVALID_QUOTA_CONFIG');
  }
  assert.equal(radiusQuota.evaluateVoucherAuthorization({...base,archivedBytes:30n,archivedDurationSeconds:0}).remainingBytes,70n);
});

test('P0 FreeRADIUS discards PAP and CHAP material before both SQL history writes', () => {
  const read = file => fs.readFileSync(path.join(REPO_ROOT, 'backend', file), 'utf8');
  const site = read('freeradius-config/sites-enabled/default');
  assert.equal(site, read('freeradius-config/sites-available/default'));
  const post = site.split(/\n    post-auth \{/)[1].replace(/#.*/g, '');
  const [accepted, rejected] = post.split('Post-Auth-Type REJECT {');
  for (const section of [accepted, rejected]) {
    const [before, ...rest] = section.split(/^\s*-?sql\s*$/m);
    assert.equal(rest.length, 1);
    assert.match(before, /update request \{\s*&User-Password !\* ANY\s*&CHAP-Password !\* ANY\s*\}/);
  }
  assert.ok(accepted.indexOf('update request') > accepted.indexOf('Auth-Type == Reject'));
  assert.doesNotMatch(read('src/app/api/radius/authorize/route.ts'), /radpostauth\s*\.\s*create/);
});
