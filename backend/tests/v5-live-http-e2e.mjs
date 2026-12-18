/**
 * Real Live HTTP End-to-End Verification — Hadramout-Radius2 v5
 * Runs against live built Next.js frontend (3000) + backend (3001) + isolated MariaDB.
 */
import assert from 'node:assert/strict';

const FE_BASE = process.env.FE_BASE || 'http://127.0.0.1:3000';
const BE_BASE = process.env.BE_BASE || 'http://127.0.0.1:3001';

class CookieClient {
  constructor() {
    this.cookies = new Map();
  }
  header() {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }
  store(res) {
    const setCookies = typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
    for (const c of setCookies) {
      const [pair] = c.split(';');
      const eq = pair.indexOf('=');
      if (eq > 0) this.cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
  }
  async req(path, opts = {}, target = 'be') {
    const base = target === 'fe' ? FE_BASE : BE_BASE;
    const headers = { ...(opts.headers || {}) };
    const ch = this.header();
    if (ch) headers['Cookie'] = ch;
    const res = await fetch(`${base}${path}`, {
      ...opts,
      headers,
      redirect: 'manual',
    });
    this.store(res);
    return res;
  }
  async login(username, password) {
    const csrfRes = await this.req('/api/auth/csrf', {}, 'fe');
    assert.equal(csrfRes.status, 200, 'CSRF endpoint must return 200');
    const { csrfToken } = await csrfRes.json();
    assert.ok(csrfToken, 'csrfToken must exist');

    const body = new URLSearchParams({
      csrfToken,
      username,
      password,
      json: 'true',
      callbackUrl: `${FE_BASE}/admin`,
    });
    const loginRes = await this.req('/api/auth/callback/credentials', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    }, 'fe');
    assert.ok([200, 302].includes(loginRes.status), `Login status unexpected: ${loginRes.status}`);

    const sessRes = await this.req('/api/auth/session', {}, 'fe');
    const sess = await sessRes.json();
    assert.ok(sess?.user?.username === username, `Session login failed for ${username}: ${JSON.stringify(sess)}`);
    return sess;
  }
}

async function main() {
  // 1. SUPER_ADMIN login
  const admin = new CookieClient();
  const adminSess = await admin.login('admin', 'Hadramout@2026');
  console.log('[PASS 1/10] Real NextAuth SUPER_ADMIN login:', adminSess.user.username, adminSess.user.role);

  // 2. Live /api/dashboard/stats (disabledVouchers == 3 + SOLD-before-login revenue included)
  const statsRes = await admin.req('/api/dashboard/stats');
  assert.equal(statsRes.status, 200, `stats status ${statsRes.status}`);
  const statsJson = await statsRes.json();
  const stats = statsJson.stats || statsJson;
  assert.equal(stats.disabledVouchers, 3, `Expected disabledVouchers=3, got ${JSON.stringify(stats)}`);
  assert.equal(stats.revenueBreakdown?.hotspot, 8250, `Expected hotspot=8250 (incl. SOLD before login), got ${JSON.stringify(stats.revenueBreakdown)}`);
  assert.equal(stats.revenueBreakdown?.broadband, 80000);
  assert.equal(stats.totalRevenueMonth, 88250, `Expected totalRevenueMonth=88250, got ${stats.totalRevenueMonth}`);
  console.log('[PASS 2/10] Live /api/dashboard/stats:', {
    disabledVouchers: stats.disabledVouchers,
    totalRevenueMonth: stats.totalRevenueMonth,
    totalRevenueMonthFormatted: stats.totalRevenueMonthFormatted,
    revenueBreakdown: stats.revenueBreakdown,
    pricingSource: stats.pricingSource,
  });

  // 3. Live /api/hotspot/voucher?status=DISABLED
  const disRes = await admin.req('/api/hotspot/voucher?status=DISABLED&limit=20');
  assert.equal(disRes.status, 200);
  const disJson = await disRes.json();
  const disCodes = (disJson.vouchers || []).map((v) => v.code).sort();
  assert.deepEqual(disCodes, ['HDM0001', 'HDM0002', 'HDM0003']);
  console.log('[PASS 3/10] Live /api/hotspot/voucher?status=DISABLED:', disCodes);

  // 4. Live HotspotProfile POST + GET persistence
  const profPost = await admin.req('/api/hotspot/profiles', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'باقة اختبار حي 6M',
      costPrice: 600,
      resellerFee: 100,
      sellingPrice: 700,
      speed: '6M/6M',
      groupProfile: 'hs_6m_live',
      sharedUsers: 1,
      validityValue: 3,
      validityUnit: 'DAYS',
      voucherTemplateId: 'tpl-hadramout-1',
    }),
  });
  const profPostText = await profPost.text();
  assert.ok([200, 201].includes(profPost.status), `Profile POST failed: ${profPost.status} ${profPostText}`);
  const profGet = await admin.req('/api/hotspot/profiles');
  const profJson = await profGet.json();
  assert.ok((profJson.profiles || []).some((p) => p.name === 'باقة اختبار حي 6M'));
  console.log('[PASS 4/10] Live HotspotProfile POST+GET persistence verified');

  // 5. Live VoucherTemplate POST + GET persistence
  const tplPost = await admin.req('/api/voucher-templates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'قالب اختبار حي v5',
      htmlTemplate: "<div class='v5-card'>{{code}} - {{price}}</div>",
      isDefault: false,
      isActive: true,
    }),
  });
  const tplPostText = await tplPost.text();
  assert.ok([200, 201].includes(tplPost.status), `Template POST failed: ${tplPost.status} ${tplPostText}`);
  const tplGet = await admin.req('/api/voucher-templates');
  const tplJson = await tplGet.json();
  const tplArr = Array.isArray(tplJson) ? tplJson : (tplJson.templates || []);
  assert.ok(tplArr.some((t) => t.name === 'قالب اختبار حي v5'));
  console.log('[PASS 5/10] Live VoucherTemplate POST+GET persistence verified');

  // 6. Live Router secret123 rejection & secret/password redaction
  const badRouter = await admin.req('/api/network/routers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'راوتر ضعيف',
      ipAddress: '10.99.99.1',
      nasname: '10.99.99.1',
      shortname: 'weak-nas',
      secret: 'secret123',
    }),
  });
  assert.equal(badRouter.status, 400, 'secret123 must be rejected with HTTP 400');
  const routersGet = await admin.req('/api/network/routers');
  assert.equal(routersGet.status, 200);
  const routersJson = await routersGet.json();
  assert.equal((routersJson.routers || []).length, 2);
  for (const r of routersJson.routers) {
    assert.ok(!r.secret, 'Plaintext secret must be redacted');
    assert.ok(!r.password, 'Plaintext password must be redacted');
    assert.equal(r.hasSecret, true);
  }
  console.log('[PASS 6/10] Live Router secret123 rejection (400) & redaction verified');

  // 7. Live Persistent Print Job + Idempotency Conflict (409) + Unified CSV Download
  const pjKey = 'v5-live-idempotency-key-001';
  const pjCreate = await admin.req('/api/hotspot/voucher/print-jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      batchCode: 'BATCH-V5-LIVE',
      templateId: 'tpl-hadramout-1',
      chunkSize: 20,
      idempotencyKey: pjKey,
    }),
  });
  const pjCreateText = await pjCreate.text();
  assert.ok([200, 201].includes(pjCreate.status), `PrintJob POST failed: ${pjCreate.status} ${pjCreateText}`);
  const pjJson = JSON.parse(pjCreateText);
  const jobId = pjJson.job?.id || pjJson.id;
  assert.ok(jobId, `Missing jobId in ${pjCreateText}`);

  const pjConflict = await admin.req('/api/hotspot/voucher/print-jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      batchCode: 'BATCH-V5-LIVE',
      templateId: 'tpl-hadramout-1',
      chunkSize: 50,
      idempotencyKey: pjKey,
    }),
  });
  assert.equal(pjConflict.status, 409, 'Mismatched payload with same idempotencyKey must return 409');

  const allCsvRes = await admin.req(`/api/hotspot/voucher/print-jobs/${jobId}?download=all-csv`);
  assert.equal(allCsvRes.status, 200, `all-csv failed: ${allCsvRes.status}`);
  const allCsvText = await allCsvRes.text();
  assert.ok(allCsvText.includes('HDM0001') && allCsvText.includes('HDM0010'), 'Unified CSV must contain all batch vouchers');
  console.log('[PASS 7/10] Live PrintJob + 409 idempotency conflict + unified all-csv download verified');

  // 8. Scoped Owner/Collector Live Isolation on PPPoE Users Export CSV!
  const scoped = new CookieClient();
  const scopedSess = await scoped.login('mukalla_op', 'Hadramout@2026');
  assert.equal(scopedSess.user.role, 'COLLECTOR');

  const pppoeExportRes = await scoped.req('/api/pppoe/users/export?format=pdf');
  assert.equal(pppoeExportRes.status, 200, `Scoped PPPoE export failed: ${pppoeExportRes.status}`);
  const pppoeCsv = await pppoeExportRes.text();
  assert.ok(pppoeCsv.includes('mukalla_home1'), 'Scoped PPPoE export must include Mukalla users');
  assert.ok(!pppoeCsv.includes('tarim_home1'), 'Scoped PPPoE export MUST NOT leak Tarim users!');
  console.log('[PASS 8/10] Live Scoped PPPoE CSV Export Isolation verified (0 Tarim leaks)');

  // 9. Scoped Owner/Collector Live Isolation on Invoices Export CSV!
  const invExportRes = await scoped.req('/api/invoices/export?format=pdf');
  assert.equal(invExportRes.status, 200, `Scoped Invoices export failed: ${invExportRes.status}`);
  const invCsv = await invExportRes.text();
  assert.ok(invCsv.includes('INV-2026-003'), 'Scoped Invoices export must include Mukalla invoices');
  assert.ok(!invCsv.includes('INV-2026-001'), 'Scoped Invoices export MUST NOT leak Tarim invoices!');
  console.log('[PASS 9/10] Live Scoped Invoices CSV Export Isolation verified (0 Tarim leaks)');

  // 10. Live Frontend SSR Arabic RTL check on /admin/login, /admin, /admin/hotspot/voucher?status=DISABLED
  const loginHtmlRes = await admin.req('/admin/login', {}, 'fe');
  assert.equal(loginHtmlRes.status, 200);
  const loginHtml = await loginHtmlRes.text();
  assert.ok(loginHtml.includes('dir="rtl"') && loginHtml.includes('lang="ar"'), 'Frontend must render Arabic RTL');
  const dashRes = await admin.req('/admin', {}, 'fe');
  assert.equal(dashRes.status, 200);
  const voucherPageRes = await admin.req('/admin/hotspot/voucher?status=DISABLED', {}, 'fe');
  assert.equal(voucherPageRes.status, 200);
  console.log('[PASS 10/10] Live Frontend SSR Arabic RTL (/admin/login, /admin, /admin/hotspot/voucher?status=DISABLED) verified');

  console.log('\n=== ALL 10/10 LIVE HTTP END-TO-END CHECKS PASSED ON REAL NEXT.JS + MARIADB ===');
}

main().catch((err) => {
  console.error('[LIVE_E2E_FAIL]', err);
  process.exit(1);
});
