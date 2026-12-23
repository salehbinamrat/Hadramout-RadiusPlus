import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const require = createRequire(import.meta.url);
const ts = require('typescript');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const noop = () => {};
function load(file, dependencies = {}) {
  const source = fs.readFileSync(path.join(root, file), 'utf8');
  const { outputText, diagnostics } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, esModuleInterop: true }, reportDiagnostics: true,
  });
  assert.equal(diagnostics.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0);
  const module = { exports: {} };
  const context = { module, exports: module.exports, require: id => {
    if (id === 'server-only') return {};
    if (Object.hasOwn(dependencies, id)) return dependencies[id];
    throw new Error(`Unmocked dependency ${id}`);
  }, console: { log: noop, warn: noop, error: noop }, process, crypto:globalThis.crypto, Date, BigInt, URL, Headers, Set, Map, Promise };
  vm.runInNewContext(outputText, context, { filename: file });
  return module.exports;
}
const guard = load('backend/src/lib/mikrotik-voucher-guard.ts');
const print = load('backend/src/lib/voucher-print-policy.ts');
const quota = load('backend/src/lib/radius-quota.ts');
const reply = { json: (body, options = {}) => ({ body, status: options.status ?? 200, headers: options.headers }) };
const router = { id: 'nas-1', isActive: true, authMode: 'local' };
const account = { accountId: 'local-1', username: 'local-1', accountAuthType: 'local', assignedRouterId: router.id, isRadiusManaged: false };

test('local writes deny absent ownership, missing scope, missing RADIUS classification and RADIUS accounts', () => {
  for (const candidate of [undefined, null, { ...account, isRadiusManaged: undefined }, { ...account, assignedRouterId: null }, { ...account, accountAuthType: 'radius' }, { ...account, isRadiusManaged: true }]) {
    assert.equal(guard.evaluateLocalHotspotWriteGuard(router, candidate).allowed, false);
    assert.equal(guard.evaluateLocalPppSecretWriteGuard(router, candidate).allowed, false);
  }
  assert.equal(guard.evaluateLocalHotspotWriteGuard(router, account).allowed, true);
});

test('legacy central voucher mutation functions never connect to a router or update data', async () => {
  const service = load('backend/src/server/services/mikrotik/hotspot-voucher.service.ts', { '@/server/db/client': { prisma: new Proxy({}, { get() { throw new Error('unexpected DB access'); } }) } });
  assert.equal((await service.syncVoucherToMikrotik('nas-1', 'v1')).success, false);
  assert.equal((await service.removeVoucherFromMikrotik('nas-1', 'user')).success, false);
  assert.equal((await service.removeBatchVouchersFromMikrotik('nas-1', ['user', 'other'])).failed, 2);
  assert.equal((await service.fetchVoucherStatusFromMikrotik('nas-1')).updated, 0);
  assert.equal((await service.cleanupOrphanedMikrotikUsers('nas-1', { dryRun: false })).removedCount, 0);
});

const noSessions = {
  kind: 'summary', session_count: 0n, identities: 0n, invalid_rows: 0n, active_count: 0n,
  input_count: 0n, output_count: 0n, duration_count: 0n,
  input_bytes: '0', output_bytes: '0', duration_seconds: '0',
};
function usageSnapshot(query) {
  const prisma = {
    $transaction: async (fn, options) => {
      assert.equal(options.isolationLevel, 'RepeatableRead');
      return fn({ $queryRaw: query });
    },
  };
  return load('backend/src/server/services/radius/radacct-retention.ts', { '@/server/db/client': { prisma } });
}

test('archive read error propagates and an empty snapshot is not an error', async () => {
  const failed = usageSnapshot(async () => { throw new Error('database unavailable'); });
  await assert.rejects(failed.readVoucherUsageSnapshot('voucher'), /database unavailable/);
  const none = await usageSnapshot(async () => [noSessions]).readVoucherUsageSnapshot('voucher');
  assert.equal(none.archivedUsage.archivedTotalBytes, 0n);
  assert.equal(none.sessionCount, 0);
});

test('live and archive use one parameterized RepeatableRead query; retention cannot delete', async () => {
  let calls = 0;
  const service = usageSnapshot(async (sql, ...args) => {
    calls++;
    assert.match(sql.join('?'), /FROM radacct WHERE username = \?\s+UNION ALL[\s\S]+FROM radacct_usage_archive WHERE username = \?/);
    assert.deepEqual(args, ['voucher', 'voucher']);
    return [
      {kind:'archive', archived_total_bytes: 15n, archived_input_bytes: 7n, archived_output_bytes: 8n, archived_session_time: 60},
      {...noSessions, session_count:1n, identities:1n, input_count:1n, output_count:1n,
        duration_count:1n, input_bytes:'9007199254740993', duration_seconds:'1'},
    ];
  });
  const snap = await service.readVoucherUsageSnapshot('voucher');
  assert.equal(snap.archivedUsage.archivedTotalBytes, 15n);
  assert.equal(snap.sessionCount, 1);
  assert.equal(snap.liveUsage.totalInputBytes, 9007199254740993n);
  assert.equal(snap.liveUsage.totalSessionTimeSeconds, 1);
  assert.equal(calls, 1);
  const retained = await service.pruneClosedRadacctHistory({ dryRun: false });
  assert.equal(retained.deletedCount, 0);
  assert.match(retained.skippedReason, /SUSPENDED/);
});

test('voucher status rejects arbitrary code both without session and with unrelated PPPoE session', async () => {
  let queries = 0;
  const route = load('backend/src/app/api/customer/voucher-status/route.ts', { 'next/server': { NextResponse: reply }, '@/server/auth/portal-cookie': { extractPortalToken: (_, headers) => headers.get('authorization') }, '@/server/db/client': { prisma: { customerSession: { findFirst: async ({ where }) => { queries++; assert.equal(where.verified, true); return { userId: 'pppoe-id' }; } }, hotspotVoucher: { findUnique: () => { throw new Error('unauthorized voucher lookup'); } } } } });
  const request = { headers: new Headers(), nextUrl: new URL('https://example.test/api/customer/voucher-status?code=other-user') };
  assert.equal((await route.GET(request)).status, 401);
  assert.equal(queries, 0);
  request.headers.set('authorization', 'token');
  assert.equal((await route.GET(request)).status, 403);
  assert.equal(queries, 1);
});

test('scoped voucher cannot authenticate if NAS is missing or mismatched', () => {
  const base = { code: 'v', status: 'ACTIVE', now: new Date('2026-12-01'), usageQuotaBytes: 1000n, sessions: [], assignedRouterNasIps: ['10.0.0.1'] };
  assert.equal(quota.evaluateVoucherAuthorization(base).allowed, false);
  assert.equal(quota.evaluateVoucherAuthorization({ ...base, requestNasIp: '10.0.0.2' }).allowed, false);
  assert.equal(quota.evaluateVoucherAuthorization({ ...base, requestNasIp: '10.0.0.1' }).allowed, true);
});

test('template selection is per voucher; replacements escape HTML and cannot expand injected placeholders', () => {
  const a = { id: 'a', isActive: true }, b = { id: 'b', isActive: true };
  assert.equal(print.chooseVoucherTemplate(null, a, b).id, 'a');
  assert.equal(print.chooseVoucherTemplate(null, b, a).id, 'b');
  assert.equal(print.chooseVoucherTemplate(a, b, null).id, 'a');
  assert.equal(print.chooseVoucherTemplate(null, { ...a, isActive: false }, b).id, 'b');
  const rendered = print.fillVisualVoucher('{{username}} {{password}} {{qr}}', { username: '<script>{{password}}</script>', password: 'a&b' }, '<img src="data:image/png;base64,AA==">');
  assert.match(rendered, /&lt;script&gt;\{\{password\}\}&lt;\/script&gt;/);
  assert.match(rendered, /a&amp;b/);
  assert.match(rendered, /data:image\/png/);
});

test('admin and agent print rendering use independent profile templates and local QR dependency; agent scope is passed to database', async () => {
  const mk = (code, id, mode) => ({ code, updatedAt: new Date(code === 'v1' ? 10 : 20), password: 'secret', voucherType: mode, batchCode: 'b', profile: { name: id, sellingPrice: 100, usageQuota: 1000n, voucherTemplateId: id, validityValue: 1, validityUnit: 'DAYS', voucherTemplate: { id, name: id, isActive: true, htmlTemplate: `<div class="hr-voucher-card">${id} {{username}} {{password}} {{qr}}</div>` } }, router: null });
  const calls = [];
  let scope;
  const service = load('backend/src/server/services/voucher-print.service.ts', {
    '../../lib/print-sheet': load('backend/src/lib/print-sheet.ts',{'node:crypto':require('node:crypto')}),
    'node:path':path, 'node:fs/promises':fs.promises,
    'next/server': { NextResponse: reply }, '@/lib/voucher-print-policy': print, '@/lib/radius-quota': quota,
    'qrcode': { toDataURL: async value => { calls.push(value); return 'data:image/png;base64,AA=='; } },
    '@/lib/utils/templateRenderer': load('backend/src/lib/utils/templateRenderer.ts'),
    '@/server/auth/tenant-scope': load('backend/src/server/auth/tenant-scope.ts'),
    '@/server/db/client': { prisma: { hotspotVoucher: { findMany: async args => { scope = args.where.agentId; return [mk('v1', 'template-a', 'username_only'), mk('v2', 'template-b', 'different')]; } }, voucherTemplate: { findMany: async ({where}) => Array.from(where.id.in, id => mk('v',id,'same').profile.voucherTemplate), findFirst: async () => null }, company: { findFirst: async () => ({ name: 'Test ISP' }) } } },
  });
  const result = await service.printVoucherHtml({ codes: ['v1', 'v2'], paper: 'a4' }, 'agent-1');
  assert.equal(result.status, 200);
  assert.equal(scope, 'agent-1');
  assert.deepEqual(calls, ['v1', 'v2:secret']);
  assert.match(result.body.html, /template-a v1  <img/);
  assert.match(result.body.html, /template-b v2 secret <img/);
  assert.doesNotMatch(result.body.html, /api\.qrserver\.com/);
  assert.match(result.body.html, /Content-Security-Policy/);
  assert.match(result.body.html, /@font-face\{font-family:Cairo;src:url\(data:font\/ttf;base64,/);
  for (const mm of ['58','80']) {
    const thermal = await service.printVoucherHtml({ codes: ['v1', 'v2'], paper: mm }, 'agent-1');
    assert.equal(thermal.status,200);
    assert.ok(thermal.body.html.includes('width: '+mm+'mm'));
    assert.match(thermal.body.html, /@page \{ size: auto; margin: 0; \}/);
    assert.match(thermal.body.html, /:last-child \{ page-break-after: auto/);
    assert.match(thermal.body.html, /lang="ar" dir="rtl"/);
    const raster = await service.printVoucherHtml({ codes: ['v1', 'v2'], paper: mm, output: 'thermal-raster' }, 'agent-1');
    assert.equal(raster.status, 200);
    assert.equal(raster.body.paper, mm);
    assert.equal(raster.body.count, 2);
    assert.deepEqual([...raster.body.times], [10, 20]);
    assert.equal(raster.headers['Cache-Control'], 'private, no-store');
    const { prefix, parts, suffix } = raster.body;
    assert.equal(prefix + parts.join('\n') + suffix, thermal.body.html);
    assert.match(prefix + parts[0] + suffix, /template-a v1  <img/);
    assert.doesNotMatch(prefix + parts[0] + suffix, /template-b|secret/);
    assert.match(prefix + parts[1] + suffix, /template-b v2 secret <img/);
    assert.doesNotMatch(prefix + parts[1] + suffix, /template-a/);
  }
  const a4 = await service.printVoucherHtml({ codes: ['v1', 'v2'], paper: 'a4', confirmBeforePrint: true }, 'agent-1');
  assert.equal(a4.body.html, result.body.html);
  assert.deepEqual([...a4.body.times], [10, 20]);
  assert.equal(result.body.count, 2);
  assert.equal(result.headers['Cache-Control'], 'no-store');
});

test('accounting retries expired vouchers, targets exact active session and refuses ambiguous NAS', async () => {
  let calls = [], updates = 0, ambiguous = false, success = true, stale = false, status = 'EXPIRED';
  const cardVersion = new Date('2026-12-13T00:00:00Z');
  const profileVersion = new Date('2026-12-12T00:00:00Z');
  const checkVersion = where => { assert.equal(where.id,'v'); assert.equal(where.status,status); assert.equal(where.updatedAt,cardVersion); assert.equal(where.profile.updatedAt,profileVersion); };
  class Response { constructor(body, options) { this.body = body; this.status = options.status; } static json = reply.json; }
  const adapters = {
    'next/server': { NextResponse: Response }, 'node:net': { isIP: value => value === '10.0.0.1' ? 4 : 0 },
    '@/server/middleware/internal-only': { rejectNonLocal: () => null }, '@/lib/radius-quota': quota,
    '@/server/crypto/secret-vault': { decryptSecret: (v) => v },
    '@/server/services/radius/radacct-retention': { readVoucherUsageSnapshot: async () => ({ liveUsage: {totalBytes:100n,totalSessionTimeSeconds:0}, archivedUsage: { archivedTotalBytes: 0n, archivedSessionTime: 0 } }) },
    '@/server/services/radius/coa.service': { sendDisconnectRequest: async session => { calls.push(session); return { success }; } },
    '@/server/db/client': { prisma: {
      pppoeUser:{findUnique:async()=>null},
      cronLock:{createMany:async()=>({count:1}),updateMany:async()=>({count:1})},
      radiusAttempt:{updateMany:async()=>({count:1})},
      hotspotVoucher: { findUnique: async () => ({ id: 'v', code: 'v', routerId:'nas1',createdAt:new Date(0), status, updatedAt:cardVersion, profile: { usageQuota: 100n, updatedAt:profileVersion } }), findFirst: async ({where}) => {
      if (where.updatedAt) checkVersion(where);
      else { assert.equal(where.status,'EXPIRED'); assert.equal(where.profile.updatedAt,profileVersion); }
      return stale ? null : {id:'v', code:'v'}; }, updateMany: async ({where,data}) => { updates++; checkVersion(where); assert.equal(data.status,'EXPIRED'); return { count: stale ? 0 : 1 }; } }, radacct: { findMany: async () => [{ username:'v',radacctid:1n,acctuniqueid:'e'.repeat(32),acctstarttime:new Date(2000),nasipaddress: '10.0.0.1', acctsessionid: 'session-1', framedipaddress: '' }] }, router: { findMany: async () => [{ id:'nas1', isActive:true, authMode:'radius', nasname: '10.0.0.1', secret: 'test-secret' }, ...(ambiguous ? [{ nasname: '10.0.0.1', secret: 'other' }] : [])] } } },
  };
  adapters['@/server/services/radius/accounting-dispatch']=load('backend/src/server/services/radius/accounting-dispatch.ts');
  adapters['@/server/services/radius/verified-disconnect']=load('backend/src/server/services/radius/verified-disconnect.ts',adapters);
  const route=load('backend/src/app/api/radius/accounting/route.ts',adapters);
  const request = { json: async () => ({ username: 'v', statusType: 'Interim-Update' }) };
  assert.equal((await route.POST(request)).status, 204);
  assert.equal(calls.length, 1); assert.equal(calls[0].acctSessionId, 'session-1'); assert.equal(calls[0].nasSecret, 'test-secret');
  success = false;
  assert.equal((await route.POST(request)).status, 503);
  ambiguous = true;
  assert.equal((await route.POST(request)).status, 503);
  assert.equal(calls.length, 2); assert.equal(updates, 0);
  // A version mismatch must prevent both the expiry write and NAS disconnect.
  stale = true; ambiguous = false; success = true;
  assert.equal((await route.POST(request)).status,503);
  assert.equal(calls.length,2);
  status = 'ACTIVE';
  assert.equal((await route.POST(request)).status,503);
  assert.equal(updates,1); assert.equal(calls.length,2);
  stale = false;
  assert.equal((await route.POST(request)).status,204);
  assert.equal(updates,2); assert.equal(calls.length,3);
});


test('PPP service helpers reject non-local modes and the real write boundary rejects RADIUS accounts', async () => {
  let connected = false;
  const database = {
    router: {findUnique: async () => ({id:'nas-1', name:'fixture', authMode:'local', isActive:true, ipAddress:'192.0.2.1', username:'fixture', password:'fixture'})},
    radcheck: {findFirst: async () => ({id:1})},
    hotspotVoucher: {findUnique: async () => null},
    pppoeUser: {findUnique: async () => ({id:'u1', routerId:'nas-1', syncedToRadius:true, connectionType:'PPPOE'})},
  };
  const service = load('backend/src/server/services/mikrotik/ppp-secret.service.ts', {
    'node-routeros': {RouterOSAPI: class {constructor(){connected = true; throw new Error('unexpected RouterOS connection');}}},
    '@/server/db/client': {prisma: database}, '@/lib/mikrotik-voucher-guard': guard,
  });
  for (const mode of ['radius', null, undefined, '', 'unknown']) {
    assert.equal(service.shouldCreatePppSecret(mode).shouldCreate, false);
    assert.equal(service.shouldManagePppSecretForSuspend(mode), false);
  }
  assert.equal(service.shouldCreatePppSecret('local').shouldCreate, true);
  assert.equal(service.shouldManagePppSecretForSuspend('local'), true);
  for (const action of ['create','update','delete','enable','disable','rename']) {
    const result = await service.managePppSecret('nas-1', action, {username:'radius-fixture', accountAuthType:'radius'});
    assert.equal(result.success, false);
  }
  assert.equal(connected, false);
});

test('CoA availability uses a bounded shell-free executable probe and fails closed', async () => {
  const calls = [];
  let failed = false;
  const service = load('backend/src/server/services/radius/coa.service.ts', {
    child_process: {execFile: async (...args) => { calls.push(args); if (failed) throw new Error('ENOENT'); return {stdout:'radclient version', stderr:''}; }},
    util: {promisify: fn => fn}, 'fs/promises': {writeFile: async () => {}, unlink: async () => {}},
  });
  assert.equal(await service.isRadclientAvailable(), true);
  assert.equal(calls[0][0], 'radclient');
  assert.equal(calls[0][1].join(','), '-v');
  assert.equal(calls[0][2].timeout, 3000);
  failed = true;
  assert.equal(await service.isRadclientAvailable(), false);
});

test('payroll approval remains an atomic APPROVED-to-PAID transition; duplicate pay is rejected', async () => {
  let state = 'APPROVED', audits = 0;
  const route = load('backend/src/app/api/admin/payroll/periods/[id]/pay/route.ts', {
    'next/server': {NextResponse: reply},
    '@/server/middleware/api-auth': {requirePermission: async permission => {assert.equal(permission,'payroll.approve');return {authorized:true,userId:'fixture'};}},
    '@/server/db/client': {prisma:{payrollPeriod:{findUnique: async () => ({month:'2026-12',_count:{payslips:1}}),updateMany: async ({where,data}) => {
      assert.equal(where.status,'APPROVED'); assert.equal(data.status,'PAID'); assert.ok(data.paidAt instanceof Date); assert.equal('approvedAt' in data,false);
      if (state !== where.status) return {count:0}; state=data.status;return {count:1};
    }}}},
    '@/server/services/kepegawaian.service': {auditKepegawaian: async () => {audits++;}},
  });
  const result = await route.POST({}, {params:Promise.resolve({id:'fixture'})});
  assert.equal(result.status,200);
  assert.equal((await route.POST({}, {params:Promise.resolve({id:'fixture'})})).status,409);
  assert.equal(audits,1);
});


test('RADIUS connection status rejects users without network.view before database or TCP access', async () => {
  for (const status of [401,403]) {
    const route = load('backend/src/app/api/radius/connection-status/route.ts', {
      'next/server': { NextResponse: reply },
      '@/server/middleware/api-auth': { requirePermission: async key => {
        assert.equal(key, 'network.view');
        return { authorized: false, response: { status } };
      }},
      '@/server/db/client': { prisma: new Proxy({}, { get() { throw new Error('unauthorized database access'); } }) },
      '@/server/crypto/secret-vault': { decryptSecretSafe: (v) => v },
      '@/server/auth/resolve-operator-scope': { resolveSessionOperatorScope: async () => ({ isGlobal: true, allowedRouterIds: [] }) },
      '@/server/auth/tenant-scope': { canAccessRouter: () => true },
      net: { Socket: class { constructor() { throw new Error('unauthorized probe'); } } },
    });
    assert.equal((await route.GET({})).status, status);
  }
});

test('external task ownership prevents reset during processing and stale completion', async () => {
  let row = { id: 'pppoe_user:u:sync_radius', entityType:'pppoe_user', entityId:'u', operation:'sync_radius', status:'PROCESSING', lastAttemptAt:new Date(100), retryCount:0, maxRetries:5, payload:{old:true} };
  const matches = where => where.id === row.id && (typeof where.status === 'string' ? row.status === where.status : where.status?.not ? row.status !== where.status.not : where.status?.in ? where.status.in.includes(row.status) : true) && (!where.lastAttemptAt || +where.lastAttemptAt === +row.lastAttemptAt);
  const db = {externalTask:{
    upsert: async ({update}) => {Object.assign(row,update); return row;},
    updateMany: async ({where,data}) => {if(!matches(where)) return {count:0}; Object.assign(row,data);return {count:1};},
    findFirst: async ({where}) => matches(where) ? {...row} : null,
  }};
  const service=load('backend/src/server/services/external-task.service.ts',{'@/server/db/client':{prisma:db},'@prisma/client':{}});
  await assert.rejects(service.enqueueTask(db,'pppoe_user','u','sync_radius',{new:true}),e=>e.code==='EXTERNAL_TASK_BUSY');
  assert.equal(row.status,'PROCESSING');
  assert.equal(row.payload.old,true);
  assert.equal(await service.manualRetryTask(row.id),false);
  assert.equal(await service.markTaskSuccess(row.id,new Date(99),'stale'),false);
  assert.equal(await service.markTaskFailed(row.id,new Date(99),'stale'),false);
  assert.equal(await service.markTaskSuccess(row.id,new Date(100),'ok'),true);
  assert.equal(row.status,'SUCCESS');
  await service.enqueueTask(db,'pppoe_user','u','sync_radius',{new:true});
  assert.equal(row.status,'PENDING');
  assert.equal(row.payload.new,true);
  assert.equal(await service.markTaskSuccess(row.id,new Date(100),'stale'),false);
  assert.equal(await service.manualRetryTask(row.id),false);
  row.status='DEAD';
  assert.equal(await service.manualRetryTask(row.id),false, 'unbound dead task must not replay');
  row.payload={ pppoeUserId:'u', username:'subscriber', routerId:'r', routerRevision:new Date(1).toISOString() };
  assert.equal(await service.manualRetryTask(row.id),true);
  assert.equal(row.status,'PENDING');
});


test('archive rows reject inconsistent, missing, negative or unsafe persisted counters', async () => {
  const valid = {kind:'archive', archived_input_bytes:'9007199254740993',archived_output_bytes:2n,archived_total_bytes:'9007199254740995',archived_session_time:60};
  const read = async rows => (await usageSnapshot(async () => [noSessions,...rows]).readVoucherUsageSnapshot('voucher')).archivedUsage;
  assert.equal((await read([valid])).archivedTotalBytes,9007199254740995n);
  for (const patch of [
    {archived_input_bytes:null}, {archived_input_bytes:-1n},
    {archived_total_bytes:9007199254740996}, {archived_total_bytes:'bad'},
    {archived_total_bytes:0n}, {archived_session_time:-1},
    {archived_session_time:'1.5'}, {archived_session_time:'9007199254740993'},
  ]) await assert.rejects(read([{...valid,...patch}]));
  await assert.rejects(read(null));
  await assert.rejects(read([{...valid, kind:'unknown'}]));
  await assert.rejects(read([valid,valid]));
  assert.equal((await read([])).archivedTotalBytes,0n);
});

test('snapshot rejects ambiguous live session identity and corrupt counters; retains nullable start counters', async () => {
  let rows = [];
  const service = usageSnapshot(async (sql) => {
    const text = sql.join('?');
    assert.match(text, /COUNT\(DISTINCT acctuniqueid\)/);
    assert.match(text, /acctinputoctets < 0 OR acctoutputoctets < 0/);
    return rows;
  });
  const read = () => service.readVoucherUsageSnapshot('voucher');
  const valid = {...noSessions, session_count:2n, identities:2n, output_count:1n, active_count:1n};
  rows = [valid];
  assert.equal((await read()).sessionCount, 2);
  assert.equal((await read()).inputCount, 0);
  assert.equal((await read()).outputCount, 1);
  for (const patch of [{invalid_rows:1n},{identities:1n},{input_bytes:'-1'},{output_bytes:1.5},
    {duration_seconds:-1},{input_count:3n},{active_count:null}]) {
    rows=[{...valid,...patch}]; await assert.rejects(read());
  }
  rows=[]; await assert.rejects(read());
  rows=[valid,valid]; await assert.rejects(read());
  rows=[{...valid,duration_seconds:'1',duration_count:1n},
    {kind:'archive',archived_input_bytes:0n,archived_output_bytes:0n,archived_total_bytes:0n,archived_session_time:Number.MAX_SAFE_INTEGER}];
  await assert.rejects(read(),/Unsafe combined accounting duration/);
  assert.equal((await service.pruneClosedRadacctHistory({dryRun:false})).deletedCount,0);
});

test('authenticated operation limits isolate accounts and quote, issue and print windows', async () => {
  const js = ts.transpileModule(fs.readFileSync(path.join(root, 'backend/src/server/middleware/rate-limit.ts'), 'utf8'),
    { compilerOptions: { target:ts.ScriptTarget.ES2020, module:ts.ModuleKind.CommonJS } }).outputText;
  const api = {};
  let now = 0;
  vm.runInNewContext(js, {
    exports:api, require: id => {
      if (id === 'server-only' || id === '@/lib/proxy-ip') return {};
      throw Error('Redis offline');
    }, setInterval:noop, Date:{now:()=>now},
  });
  for (let i=0;i<5;i++) assert.equal(await api.agentRateLimit('a','issue'),false);
  assert.equal(await api.agentRateLimit('a','issue'),true);
  for (const op of ['quote','print','stock','sell']) assert.equal(await api.agentRateLimit('a',op),false);
  assert.equal(await api.agentRateLimit('b','issue'),false);
  now=60001;
  assert.equal(await api.agentRateLimit('a','issue'),false);
  const auth = load('backend/src/server/middleware/agent-auth.ts', {
    'next/server': { NextResponse: reply },
    '@/server/auth/agent-portal': load('backend/src/server/auth/agent-portal.ts', {
      './portal-cookie': load('backend/src/server/auth/portal-cookie.ts'),
    }),
    '@/server/auth/agent-jwt': {verifyAgentToken: async token=>{
      if (token==='unavailable') throw new Error('fixture');
      return {agentId:'verified'};
    }},
    '@/server/middleware/rate-limit': {agentRateLimit: async(id,op)=>id==='verified' && op==='issue'},
  });
  const request = {headers:new Headers({authorization:'Bearer fixture'})};
  const unavailable = await auth.requireAgentAuth({headers:new Headers({authorization:'Bearer unavailable'})});
  assert.equal(unavailable.authorized,false);
  assert.equal(unavailable.response.status,503);
  const denied = await auth.requireAgentAuth(request,'issue');
  assert.equal(denied.authorized,false);
  assert.equal(denied.response.status,429);
  assert.equal(denied.response.headers['Retry-After'],'60');
  assert.equal((await auth.requireAgentAuth(request,'sell')).authorized,true);
});

test('agent splits conserve the package fee or configured percentage in integer rials',()=>{
  const {allocateCommission,profileTerms}=load('backend/src/server/finance/distribution-terms.ts');
  const root={id:'a',parentShareBps:0};
  const sub={id:'b',parentShareBps:5000,parentAgent:root};
  const pos={id:'c',parentShareBps:2500,parentAgent:sub};
  for(const fixed of [0,1,27,128,999,2147483647]) {
    const fees=allocateCommission(pos,fixed);
    assert.equal(fees.own+fees.parent+fees.principal,fixed);
    assert.equal(fees.principal,Math.floor(fixed/8));
  }
  assert.equal(profileTerms(199,2.5).resellerFee,4);
  for (const p of [-1,100.01,0.001,null,{},'2e1']) assert.equal(profileTerms(1000,p),null);
  for (const p of [0,5,10,12.5,100]) {
    const terms=profileTerms('1000',p);
    assert.equal(terms.resellerFee,p*10);
    assert.equal(terms.costPrice,1000-p*10);
  }
  assert.throws(()=>allocateCommission({...pos,parentShareBps:10001},50));
});

test('only a scoped voucher viewer can read a balance, never cached or inferred from a missing row', async () => {
  let allowed = false, denied = false, lookups = 0;
  const operator = { isGlobal: false, allowedRouterIds: ['west'] };
  const adapters = {
    'next/server': { NextResponse: reply },
    '@/server/middleware/api-auth': { requirePermission: async permission => {
      assert.equal(permission, 'vouchers.view');
      return allowed ? { authorized: true, session: {} } : { authorized: false, response: { status: 401 } };
    } },
    '@/server/auth/resolve-operator-scope': { resolveSessionOperatorScope: async () => denied ? { isDenied: true } : operator },
    '@/server/auth/tenant-scope': { intersectRouterScope: s => ({ allowed: s === operator }) },
    '@/server/db/client': { prisma: {} }, '../send-whatsapp/route': {},
    '@/server/services/voucher-deletion': {}, '@/server/services/agent-notification.service': {},
    '@/server/services/radius/voucher-balance': { readVoucherBalance: async (_, scope, id) => {
      lookups++;
      assert.equal(scope, operator);
      if (id === 'other') return null;
      if (id === 'broken') throw new Error('private data');
      return { remainingBytes: '9007199254740993' };
    } },
  };
  const route = load('backend/src/app/api/hotspot/voucher/[id]/route.ts', adapters);
  const get = id => route.GET({}, { params: Promise.resolve({ id }) });
  assert.equal((await get('card')).status, 401);
  allowed = true;
  denied = true;
  assert.equal((await get('card')).status, 403);
  denied = false;
  assert.equal((await get('a/b')).status, 400);
  assert.equal(lookups, 0);
  assert.equal((await get('other')).status, 404);
  const failed = await get('broken');
  assert.equal(failed.status, 503);
  assert.doesNotMatch(JSON.stringify(failed.body), /private data/);
  const ok = await get('card');
  assert.equal(ok.status, 200);
  assert.match(ok.headers['Cache-Control'], /no-store/);
  assert.equal(ok.body.balance.remainingBytes, '9007199254740993');
  assert.equal(lookups, 3);
});

test('central stock deletion routes never enqueue or invoke RouterOS account cleanup', () => {
  for (const subpath of ['[id]', 'delete-multiple']) {
    const source = fs.readFileSync(path.join(root, 'backend/src/app/api/hotspot/voucher', subpath, 'route.ts'), 'utf8');
    assert.match(source, /await deleteVoucherSelection\(/);
    assert.doesNotMatch(source, /services\/mikrotik|remove\w*Voucher\w*From\w*Mikrotik/);
  }
});
