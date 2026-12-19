import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  buildOperatorScope,
  buildPppoeScopeWhere,
  canAccessPppoeRecord,
  canAccessRouter,
  intersectRouterScope,
} from '../src/server/auth/tenant-scope.ts';
import {
  VoucherPrintJobManager,
  LARGE_RASTER_MAX_CHUNK_SIZE,
} from '../src/server/services/voucher-print-job.service.ts';
import { resolveVoucherPricing } from '../src/server/finance/historical-pricing.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

// ============================================================================
// 1. Multi-Owner Behavioral Isolation (2 Owners, 3 Routers, Area Intersection)
// ============================================================================
test('Multi-owner isolation: Owner A (2 routers + area-A) vs Owner B (1 router + area-B)', () => {
  const ownerA = buildOperatorScope({
    id: 'owner-a',
    username: 'owner_a',
    role: 'ADMIN',
    isActive: true,
    areaId: 'area-a',
    collectorRouterIds: ['router-a1', 'router-a2'],
  });
  const ownerB = buildOperatorScope({
    id: 'owner-b',
    username: 'owner_b',
    role: 'ADMIN',
    isActive: true,
    areaId: 'area-b',
    collectorRouterIds: ['router-b1'],
  });
  const revokedOwnerA = buildOperatorScope({
    id: 'owner-a',
    username: 'owner_a',
    role: 'ADMIN',
    isActive: false,
    areaId: 'area-a',
    collectorRouterIds: ['router-a1', 'router-a2'],
  });

  // Router access isolation
  assert.equal(canAccessRouter(ownerA, 'router-a1'), true);
  assert.equal(canAccessRouter(ownerA, 'router-a2'), true);
  assert.equal(canAccessRouter(ownerA, 'router-b1'), false);
  assert.equal(canAccessRouter(ownerB, 'router-b1'), true);
  assert.equal(canAccessRouter(ownerB, 'router-a1'), false);
  assert.equal(canAccessRouter(revokedOwnerA, 'router-a1'), false);

  // Strict router + area intersection in buildPppoeScopeWhere (Item 01 P0)
  const pppoeA = buildPppoeScopeWhere(ownerA);
  assert.equal(pppoeA.allowed, true);
  assert.deepEqual(pppoeA.where, {
    routerId: { in: ['router-a1', 'router-a2'] },
    areaId: 'area-a',
  });

  const pppoeASpecific = buildPppoeScopeWhere(ownerA, 'router-a1');
  assert.equal(pppoeASpecific.allowed, true);
  assert.deepEqual(pppoeASpecific.where, {
    routerId: 'router-a1',
    areaId: 'area-a',
  });

  const pppoeACrossTenant = buildPppoeScopeWhere(ownerA, 'router-b1');
  assert.equal(pppoeACrossTenant.allowed, false);
  assert.deepEqual(pppoeACrossTenant.where, { id: '__DENIED__' });

  // canAccessPppoeRecord enforces BOTH routerId AND areaId when both are assigned
  assert.equal(canAccessPppoeRecord(ownerA, { routerId: 'router-a1', areaId: 'area-a' }), true);
  assert.equal(canAccessPppoeRecord(ownerA, { routerId: 'router-a1', areaId: 'area-b' }), false);
  assert.equal(canAccessPppoeRecord(ownerA, { routerId: 'router-b1', areaId: 'area-a' }), false);
  assert.equal(canAccessPppoeRecord(revokedOwnerA, { routerId: 'router-a1', areaId: 'area-a' }), false);

  // intersectRouterScope fails closed on revoked user
  const revokedCheck = intersectRouterScope(revokedOwnerA, 'router-a1', 'routerId');
  assert.equal(revokedCheck.allowed, false);
});

// ============================================================================
// 2. Persistent 25,000-Voucher Print Job Engine + Restart Resumption + 409 Conflict
// ============================================================================
test('VoucherPrintJobManager: 25,000 vouchers persist across restart, resume cleanly, detect 409 idempotency conflict, and enforce live scope revocation', () => {
  const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hadramout-print-jobs-'));
  try {
    const ownerA = buildOperatorScope({
      id: 'owner-a',
      username: 'owner_a',
      role: 'ADMIN',
      isActive: true,
      collectorRouterIds: ['router-a1'],
    });
    const ownerB = buildOperatorScope({
      id: 'owner-b',
      username: 'owner_b',
      role: 'ADMIN',
      isActive: true,
      collectorRouterIds: ['router-b1'],
    });

    const codes = Array.from({ length: 25_000 }, (_, i) => `HDM${String(i + 1).padStart(6, '0')}`);

    const manager1 = new VoucherPrintJobManager({ storeDir });
    const created = manager1.createJob({
      ownerUserId: 'owner-a',
      operatorScope: ownerA,
      voucherCodes: codes,
      routerId: 'router-a1',
      batchCode: 'BATCH-25K-TEST',
      format: 'csv',
      chunkSize: 500,
      idempotencyKey: 'idem-25k-001',
    });

    assert.equal(created.reused, false);
    assert.equal(created.job.totalVouchers, 25_000);
    assert.equal(created.job.totalChunks, 50);

    // Same idempotency key + identical payload -> reused
    const reused = manager1.createJob({
      ownerUserId: 'owner-a',
      operatorScope: ownerA,
      voucherCodes: codes,
      routerId: 'router-a1',
      batchCode: 'BATCH-25K-TEST',
      format: 'csv',
      chunkSize: 500,
      idempotencyKey: 'idem-25k-001',
    });
    assert.equal(reused.reused, true);
    assert.equal(reused.job.id, created.job.id);

    // Same idempotency key + DIFFERENT parameters -> 409 CONFLICT
    assert.throws(
      () =>
        manager1.createJob({
          ownerUserId: 'owner-a',
          operatorScope: ownerA,
          voucherCodes: codes.slice(0, 100),
          routerId: 'router-a1',
          batchCode: 'BATCH-OTHER',
          format: 'csv',
          chunkSize: 500,
          idempotencyKey: 'idem-25k-001',
        }),
      (err) => err && err.code === 'CONFLICT',
    );

    // Process chunks 0..14 before simulated crash/restart
    const seenCodes = new Set();
    for (let idx = 0; idx < 15; idx++) {
      const slice = manager1.getChunkSlice(created.job.id, idx, 'owner-a', ownerA);
      assert.equal(slice.codes.length, 500);
      for (const c of slice.codes) seenCodes.add(c);
      manager1.markChunkResult(created.job.id, idx, { ok: true });
    }

    // SIMULATE SERVER RESTART: brand new manager reading same storeDir
    const manager2 = new VoucherPrintJobManager({ storeDir });
    const reloaded = manager2.getJob(created.job.id, 'owner-a', ownerA);
    assert.equal(reloaded.completedChunks, 15);
    assert.equal(reloaded.pendingChunks, 35);
    assert.equal(reloaded.status, 'running');

    // Cross-owner access blocked after restart
    assert.throws(
      () => manager2.getJob(created.job.id, 'owner-b', ownerB),
      (err) => err && err.code === 'FORBIDDEN',
    );

    // Live router revocation blocks owner-a if router-a1 is removed from their scope
    const ownerARevokedRouter = buildOperatorScope({
      id: 'owner-a',
      username: 'owner_a',
      role: 'ADMIN',
      isActive: true,
      collectorRouterIds: ['router-a2'],
    });
    assert.throws(
      () => manager2.getChunkSlice(created.job.id, 15, 'owner-a', ownerARevokedRouter),
      (err) => err && err.code === 'FORBIDDEN',
    );

    // Resume chunks 15..49 cleanly
    for (let idx = 15; idx < 50; idx++) {
      const slice = manager2.getChunkSlice(created.job.id, idx, 'owner-a', ownerA);
      assert.equal(slice.codes.length, 500);
      for (const c of slice.codes) seenCodes.add(c);
      manager2.markChunkResult(created.job.id, idx, { ok: true });
    }

    const finalJob = manager2.getJob(created.job.id, 'owner-a', ownerA);
    assert.equal(finalJob.status, 'completed');
    assert.equal(finalJob.completedChunks, 50);
    assert.equal(finalJob.progressPercent, 100);
    assert.equal(seenCodes.size, 25_000);

    // Large raster background auto-clamps chunk size
    const rasterJob = manager2.createJob({
      ownerUserId: 'owner-a',
      operatorScope: ownerA,
      voucherCodes: codes.slice(0, 600),
      routerId: 'router-a1',
      format: 'html',
      chunkSize: 500,
      hasLargeRasterBackground: true,
    });
    assert.equal(rasterJob.job.chunkSize, LARGE_RASTER_MAX_CHUNK_SIZE);
    assert.equal(rasterJob.job.totalChunks, 4);
    assert.ok(rasterJob.job.chunkSizeAdjustedReason);
  } finally {
    fs.rmSync(storeDir, { recursive: true, force: true });
  }
});

// ============================================================================
// 3. Historical Pricing Immutability + Security/Audit Contracts (Items 01-10)
// ============================================================================
test('Historical pricing prefers frozen snapshot over mutated profile price', () => {
  const historical = resolveVoucherPricing({
    snapshotCostPrice: 400,
    snapshotSellingPrice: 500,
    snapshotResellerFee: 100,
    profile: { costPrice: 800, sellingPrice: 1000, resellerFee: 200 },
  });
  assert.equal(historical.sellingPrice, 500);
  assert.equal(historical.isHistoricalSnapshot, true);

  const fallback = resolveVoucherPricing({
    snapshotCostPrice: null,
    snapshotSellingPrice: null,
    snapshotResellerFee: null,
    profile: { costPrice: 800, sellingPrice: 1000, resellerFee: 200 },
  });
  assert.equal(fallback.sellingPrice, null);
  assert.equal(fallback.isHistoricalSnapshot, false);
});

test('Audit hardening contracts: secrets, scope, bulk-delete, stats SQL, CSV integrity, field scripts', () => {
  // No @default("secret123") in schema.prisma + forward-only migration exists
  const schema = readRepoFile('backend/prisma/schema.prisma');
  assert.equal(schema.includes('@default("secret123")'), false);
  const mig = readRepoFile('backend/prisma/migrations/20261218120000_drop_router_secret_default/migration.sql');
  assert.match(mig, /ALTER TABLE `nas` ALTER COLUMN `secret` DROP DEFAULT/i);

  // network/routers/route.ts enforces scope + redacts secret/password + rejects secret123
  const routersRoute = readRepoFile('backend/src/app/api/network/routers/route.ts');
  assert.match(routersRoute, /sanitizeRouterResponse/);
  assert.match(routersRoute, /secret123/);
  assert.match(routersRoute, /canAccessRouter\(operatorScope, id\)/);

  // A partial success is no longer possible: cleanup and voucher removal share a transaction.
  const bulkDel = readRepoFile('backend/src/app/api/hotspot/voucher/bulk-delete/route.ts');
  assert.match(bulkDel, /radiusCleanupFailed/);
  assert.match(bulkDel, /deleteVoucherSelection/);
  assert.doesNotMatch(bulkDel, /status:\s*207/);
  const deletion = readRepoFile('backend/src/server/services/voucher-deletion.ts');
  assert.match(deletion, /await tx.radcheck.deleteMany/);
  assert.match(deletion, /await tx.hotspotVoucher.deleteMany/);

  // dashboard/stats removes arbitrary take: 10000 on radcheck
  const statsRoute = readRepoFile('backend/src/app/api/dashboard/stats/route.ts');
  assert.equal(statsRoute.includes('take: 10000'), false);
  assert.match(statsRoute, /COUNT\(DISTINCT hv\.id\)/);

  // revenue-trend & analytics use scoped grouped snapshots
  assert.match(readRepoFile('backend/src/app/api/dashboard/revenue-trend/route.ts'), /readRevenueSeries/);
  assert.match(readRepoFile('backend/src/app/api/dashboard/analytics/route.ts'), /readRevenueSeries/);

  // pppoe/users/export and invoices/export enforce resolveSessionOperatorScope + buildPppoeScopeWhere
  const pppoeExp = readRepoFile('backend/src/app/api/pppoe/users/export/route.ts');
  assert.match(pppoeExp, /resolveSessionOperatorScope/);
  assert.match(pppoeExp, /buildPppoeScopeWhere/);
  const invExp = readRepoFile('backend/src/app/api/invoices/export/route.ts');
  assert.match(invExp, /resolveSessionOperatorScope/);
  assert.match(invExp, /buildPppoeScopeWhere/);

  // print-jobs/[id] fails incomplete CSV chunks explicitly & supports all-csv
  const pjId = readRepoFile('backend/src/app/api/hotspot/voucher/print-jobs/[id]/route.ts');
  assert.match(pjId, /MISSING_VOUCHERS/);
  assert.match(pjId, /downloadParam === 'all-csv'/);

  // Field verification scripts 02 & 03 exit non-zero (2) when preconditions missing
  let exitCode02 = 0;
  try {
    execFileSync('bash', [path.join(REPO_ROOT, 'scripts/field-verification/02-verify-freeradius-radtest.sh')], {
      stdio: 'pipe',
      env: { ...process.env, RADIUS_SECRET: '', TEST_VOUCHER_USER: '' },
    });
  } catch (e) {
    exitCode02 = e.status;
  }
  assert.equal(exitCode02, 2, '02-verify-freeradius-radtest.sh must exit 2 when preconditions are missing');

  let exitCode03 = 0;
  try {
    execFileSync('bash', [path.join(REPO_ROOT, 'scripts/field-verification/03-verify-routeros-readonly.sh')], {
      stdio: 'pipe',
      env: { ...process.env, ROUTER_HOST: '' },
    });
  } catch (e) {
    exitCode03 = e.status;
  }
  assert.equal(exitCode03, 2, '03-verify-routeros-readonly.sh must exit 2 when ROUTER_HOST is missing');
});
test('v6-Final: zero Indonesian IDR/Rp/id-ID currency leaks across frontend/src and backend customer notifications', () => {
  const roots = [
    path.join(REPO_ROOT, 'frontend/src/app'),
    path.join(REPO_ROOT, 'frontend/src/components'),
    path.join(REPO_ROOT, 'frontend/src/lib'),
  ];
  const violations = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(entry.name)) {
        const content = fs.readFileSync(full, 'utf8');
        if (/currency:\s*['"]IDR['"]|toLocaleString\(\s*['"]id-ID['"]\s*\)|\bRp\s*\{|`Rp\s*\$/.test(content)) {
          violations.push(path.relative(REPO_ROOT, full));
        }
      }
    }
  };
  for (const r of roots) walk(r);
  assert.deepEqual(violations, [], `Found Indonesian currency/locale leaks in: ${violations.join(', ')}`);

  const notifSrc = fs.readFileSync(path.join(REPO_ROOT, 'backend/src/app/api/customer/notifications/route.ts'), 'utf8');
  assert.equal(/currency:\s*['"]IDR['"]/.test(notifSrc), false);
});
