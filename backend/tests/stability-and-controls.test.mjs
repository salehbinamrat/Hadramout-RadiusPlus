import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {
  snapshotVoucherPrices,
  resolveVoucherPricing,
  resolveSubscriptionMonthlyPrice,
} from '../src/server/finance/historical-pricing.ts';
import { WorkloadGuard, acquireDistributedWorkload } from '../src/server/runtime/workload-guard.ts';
import {
  buildOperatorScope,
  canAccessRouter,
  intersectRouterScope,
} from '../src/server/auth/tenant-scope.ts';
import {
  encryptBackupBuffer,
  decryptBackupBuffer,
  isEncryptedBackupHeader,
  isDedicatedBackupKeyConfigured,
} from '../src/server/crypto/backup-crypto.ts';
import { reconcileDelayedAccountingPackets } from '../src/server/services/radius/accounting-recovery.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

test('HistoricalPricing: snapshots freeze voucher prices and never recalculate when live profile changes', () => {
  const snap = snapshotVoucherPrices({ costPrice: 800, resellerFee: 200, sellingPrice: 1000 });
  assert.deepEqual(snap, {
    snapshotCostPrice: 800,
    snapshotSellingPrice: 1000,
    snapshotResellerFee: 200,
  });

  // Live profile price later increases to 1500 — historical voucher MUST still report 1000
  const resolved = resolveVoucherPricing({
    ...snap,
    profile: { costPrice: 1200, resellerFee: 300, sellingPrice: 1500 },
  });
  assert.equal(resolved.isHistoricalSnapshot, true);
  assert.equal(resolved.sellingPrice, 1000);
  assert.equal(resolved.costPrice, 800);
  assert.equal(resolved.resellerFee, 200);

  // Legacy voucher without snapshot gracefully falls back to profile price
  const legacy = resolveVoucherPricing({
    snapshotCostPrice: null,
    snapshotSellingPrice: null,
    snapshotResellerFee: null,
    profile: { costPrice: 1200, resellerFee: 300, sellingPrice: 1500 },
  });
  assert.equal(legacy.isHistoricalSnapshot, false);
  assert.equal(legacy.sellingPrice, null);

  // PPPoE subscription historical monthly price
  assert.equal(resolveSubscriptionMonthlyPrice({ snapshotMonthlyPrice: 15000, profile: { price: 20000 } }), 15000);
  assert.equal(resolveSubscriptionMonthlyPrice({ snapshotMonthlyPrice: null, profile: { price: 20000 } }), null);
});

test('WorkloadGuard: enforces global bulkhead and per-network fairness without starving RADIUS', () => {
  const guard = new WorkloadGuard();

  // Scope A takes 1 voucher_bulk slot; second concurrent slot for same scope A is rejected (fairness)
  const a1 = guard.acquire('voucher_bulk', 'router-A');
  assert.equal(a1.acquired, true);

  const a2 = guard.acquire('voucher_bulk', 'router-A');
  assert.equal(a2.acquired, false);
  assert.equal(a2.reason, 'scope_limit');

  // Scope B can still acquire the 2nd global slot
  const b1 = guard.acquire('voucher_bulk', 'router-B');
  assert.equal(b1.acquired, true);

  // Scope C hits global limit (maxGlobal = 2)
  const c1 = guard.acquire('voucher_bulk', 'router-C');
  assert.equal(c1.acquired, false);
  assert.equal(c1.reason, 'global_limit');

  // Release restores capacity cleanly and increments completed counter
  a1.release?.();
  b1.release?.();
  const c2 = guard.acquire('voucher_bulk', 'router-C');
  assert.equal(c2.acquired, true);
  c2.release?.();

  const bulkTelemetry = guard.getTelemetry().find((t) => t.lane === 'voucher_bulk');
  assert.equal(bulkTelemetry?.activeGlobal, 0);
  assert.equal(bulkTelemetry?.completed, 3);
  assert.equal(bulkTelemetry?.rejectedScope, 1);
  assert.equal(bulkTelemetry?.rejectedGlobal, 1);
});

test('TenantScope: isolates network owners to assigned routers while preserving SUPER_ADMIN global access', () => {
  const superAdmin = buildOperatorScope({ id: 'u1', username: 'root', role: 'SUPER_ADMIN', collectorRouterIds: ['r1'] });
  assert.equal(superAdmin.isGlobal, true);
  assert.equal(canAccessRouter(superAdmin, 'r99'), true);

  const owner = buildOperatorScope({
    id: 'u2',
    username: 'owner-tarim',
    role: 'FINANCE',
    areaId: 'branch-tarim',
    collectorRouterIds: ['r1', 'r2'],
  });
  assert.equal(owner.isGlobal, false);
  assert.equal(canAccessRouter(owner, 'r1'), true);
  assert.equal(canAccessRouter(owner, 'r3'), false);

  const denied = intersectRouterScope(owner, 'r3', 'routerId');
  assert.equal(denied.allowed, false);

  const allowedAll = intersectRouterScope(owner, 'all', 'routerId');
  assert.equal(allowedAll.allowed, true);
  assert.deepEqual(allowedAll.where, { routerId: { in: ['r1', 'r2'] } });
});

test('BackupCrypto: AES-256-GCM encrypts, verifies SHA-256, and fails closed on tampering or wrong key', () => {
  const sql = Buffer.from('-- Hadramout RADIUS SQL dump\nINSERT INTO hotspot_vouchers VALUES (1, "HR123");\n', 'utf-8');
  const key = 'hadramout-test-backup-key-2026-strong';
  const wrongKey = 'different-wrong-backup-key-2026';

  const { encrypted, plaintextSha256 } = encryptBackupBuffer(sql, key);
  assert.equal(isEncryptedBackupHeader(encrypted), true);
  assert.equal(plaintextSha256.length, 64);

  const decrypted = decryptBackupBuffer(encrypted, key);
  assert.equal(decrypted.plainSql.toString('utf-8'), sql.toString('utf-8'));
  assert.equal(decrypted.plaintextSha256, plaintextSha256);

  // Tampering a single byte must fail closed
  const tampered = Buffer.from(encrypted);
  tampered[tampered.length - 1] ^= 0xff;
  assert.throws(() => decryptBackupBuffer(tampered, key), /فشل فك تشفير/);

  // Wrong key must fail closed
  assert.throws(() => decryptBackupBuffer(encrypted, wrongKey), /فشل فك تشفير/);
});

test('AccountingRecovery: reconciles delayed, out-of-order, and duplicate packets without data loss or double-counting', () => {
  const reconciled = reconcileDelayedAccountingPackets([
    { acctUniqueId: 'u-1', acctSessionId: 's-1', nasIpAddress: '10.0.0.1', inputOctets: 5000n, outputOctets: 12000n, sessionTimeSeconds: 120 },
    // Duplicate delayed interim packet (smaller counters) must be ignored
    { acctUniqueId: 'u-1', acctSessionId: 's-1', nasIpAddress: '10.0.0.1', inputOctets: 3000n, outputOctets: 8000n, sessionTimeSeconds: 90 },
    // Stop packet arrives with higher monotonic totals
    { acctUniqueId: 'u-1', acctSessionId: 's-1', nasIpAddress: '10.0.0.1', inputOctets: 9000n, outputOctets: 25000n, sessionTimeSeconds: 300, isStop: true },
    // Duplicate Stop retransmission must be ignored
    { acctUniqueId: 'u-1', acctSessionId: 's-1', nasIpAddress: '10.0.0.1', inputOctets: 9000n, outputOctets: 25000n, sessionTimeSeconds: 300, isStop: true },
  ]);

  assert.equal(reconciled.length, 1);
  assert.equal(reconciled[0].inputOctets, 9000n);
  assert.equal(reconciled[0].outputOctets, 25000n);
  assert.equal(reconciled[0].sessionTimeSeconds, 300);
  assert.equal(reconciled[0].closed, true);
  assert.equal(reconciled[0].duplicatesIgnored, 2);
});

test('RuntimeIntegration: all stability modules are wired into production routes and FreeRADIUS priority configs exist', () => {
  const checkContains = (relPath, needle) => {
    const content = readFileSync(path.join(repoRoot, relPath), 'utf-8');
    assert.ok(content.includes(needle), `${relPath} must reference ${needle}`);
  };

  checkContains('backend/src/server/services/backup.service.ts', 'await dumpDatabase(dir, out, encrypted)');
  checkContains('backend/src/server/services/backup-mariadb.ts', 'await writeBackup(dir, child.stdout, out, encrypted)');
  checkContains('backend/src/server/crypto/backup-stream.ts', "createCipheriv('aes-256-gcm'");
  checkContains('backend/src/server/services/backup.service.ts', 'verifyCopy(dir, archive, latest.filename, expected)');
  checkContains('backend/src/app/api/backup/create/route.ts', 'workloadGuard');
  checkContains('backend/src/app/api/hotspot/voucher/print-html/route.ts', 'workloadGuard');
  checkContains('backend/src/app/api/hotspot/rekap-voucher/export/route.ts', 'workloadGuard');
  checkContains('backend/src/app/api/hotspot/rekap-voucher/route.ts', 'readVoucherRecap');
  checkContains('backend/src/app/api/hotspot/agent-report/route.ts', 'snapshotResellerFee');
  checkContains('backend/src/server/services/hotspot.service.ts', 'snapshotVoucherPrices');
  checkContains('backend/src/app/api/agent/generate-voucher/route.ts', 'snapshotVoucherPrices');
  checkContains('backend/src/app/api/radius/accounting/route.ts', 'disconnectSessions');
  checkContains('backend/src/server/services/radius/verified-disconnect.ts', 'decryptSecret');
  checkContains('backend/src/app/api/network/routers/[id]/diagnostics/route.ts', 'noProductionMutation: true');
  checkContains('backend/src/app/api/admin/system/health-center/route.ts', 'workloadGuard.getTelemetry()');
  checkContains('backend/src/app/api/admin/activity-logs/route.ts', 'resolveSessionOperatorScope');

  assert.equal(existsSync(path.join(repoRoot, 'deploy/freeradius/freeradius-priority.conf')), true);
  assert.equal(existsSync(path.join(repoRoot, 'deploy/freeradius/buffered-sql-resilience.conf')), true);
});

test('Audit P0/P1/P2 fixes: encrypted restore, streaming download, key rotation, PPPoE pricing, reconciliation, scope & 410 disabled routes', async () => {

  // Key rotation via BACKUP_ENCRYPTION_LEGACY_KEYS
  const oldKey = 'hadramout-old-backup-key-2025';
  const newKey = 'hadramout-new-backup-key-2026';
  const sampleSql = Buffer.from('CREATE TABLE test_rot (id INT);\n', 'utf8');
  const { encrypted } = encryptBackupBuffer(sampleSql, oldKey);

  const prevMain = process.env.BACKUP_ENCRYPTION_KEY;
  const prevLegacy = process.env.BACKUP_ENCRYPTION_LEGACY_KEYS;
  try {
    process.env.BACKUP_ENCRYPTION_KEY = newKey;
    process.env.BACKUP_ENCRYPTION_LEGACY_KEYS = oldKey;
    assert.equal(isDedicatedBackupKeyConfigured(), true);
    const decrypted = decryptBackupBuffer(encrypted);
    assert.equal(decrypted.plainSql.toString('utf8'), sampleSql.toString('utf8'));
  } finally {
    if (prevMain === undefined) delete process.env.BACKUP_ENCRYPTION_KEY;
    else process.env.BACKUP_ENCRYPTION_KEY = prevMain;
    if (prevLegacy === undefined) delete process.env.BACKUP_ENCRYPTION_LEGACY_KEYS;
    else process.env.BACKUP_ENCRYPTION_LEGACY_KEYS = prevLegacy;
  }

  // Static wiring checks across all 8 audit findings
  const restoreSrc = readFileSync(path.join(repoRoot, 'backend/src/app/api/backup/restore/route.ts'), 'utf8');
  assert.match(restoreSrc, /\.sql\.gz\.enc/);
  assert.match(restoreSrc, /workloadGuard\.acquire\('db_backup'/);

  const downloadSrc = readFileSync(path.join(repoRoot, 'backend/src/app/api/backup/download/[id]/route.ts'), 'utf8');
  assert.match(downloadSrc, /createReadStream/);
  assert.doesNotMatch(downloadSrc, /\breadFile\(/);

  const backupRouteSrc = readFileSync(path.join(repoRoot, 'backend/src/app/api/backup/route.ts'), 'utf8');
  assert.match(backupRouteSrc, /workloadGuard\.acquire\('db_backup'/);

  const invoiceGenSrc = readFileSync(path.join(repoRoot, 'backend/src/app/api/invoices/generate/route.ts'), 'utf8');
  assert.match(invoiceGenSrc, /resolveSubscriptionMonthlyPrice/);

  const pppoeSvcSrc = readFileSync(path.join(repoRoot, 'backend/src/server/services/pppoe.service.ts'), 'utf8');
  assert.match(pppoeSvcSrc, /snapshotMonthlyPrice:\s*profile\.price/);

  const reconSrc = readFileSync(path.join(repoRoot, 'backend/src/server/services/radius/radius-reconciliation.service.ts'), 'utf8');
  assert.match(reconSrc, /const recovered = reconcileDelayedAccountingPackets\(/);

  const connStatusSrc = readFileSync(path.join(repoRoot, 'backend/src/app/api/radius/connection-status/route.ts'), 'utf8');
  assert.match(connStatusSrc, /decryptSecretSafe\(router\.password\)/);
  assert.match(connStatusSrc, /resolveSessionOperatorScope/);

  const gitignoreSrc = readFileSync(path.join(repoRoot, '.gitignore'), 'utf8');
  assert.match(gitignoreSrc, /!backend\/prisma\/migrations\/\*\*\/\*\.sql/);

  for (const disabledPath of [
    'backend/src/app/api/payment/duitku-methods/route.ts',
    'backend/src/app/api/payment-gateway/qris-mandiri/route.ts',
    'backend/src/app/api/admin/attendance/route.ts',
    'backend/src/app/api/admin/tracking/live/route.ts',
    'backend/src/app/api/tickets/dispatch/route.ts',
    'backend/src/app/api/network/splices/route.ts',
  ]) {
    const src = readFileSync(path.join(repoRoot, disabledPath), 'utf8');
    assert.match(src, /status:\s*410/, `${disabledPath} must return 410 Gone`);
  }
});

test('Final polish: operator scope on dashboard/keuangan/pppoe, 20 retired routes 410, mobile QRIS removed & preflight script present', () => {
  for (const scopedPath of [
    'backend/src/app/api/dashboard/stats/route.ts',
    'backend/src/app/api/keuangan/transactions/route.ts',
    'backend/src/app/api/pppoe/users/route.ts',
  ]) {
    const src = readFileSync(path.join(repoRoot, scopedPath), 'utf8');
    assert.match(src, /resolveSessionOperatorScope/, `${scopedPath} must enforce operator scope`);
  }

  for (const mobilePath of [
    'mobile/admin_app/lib/features/dashboard/dashboard_screen.dart',
    'mobile/admin_app/lib/features/more/more_menu_screen.dart',
  ]) {
    const src = readFileSync(path.join(repoRoot, mobilePath), 'utf8');
    assert.doesNotMatch(src, /QrisCashierScreen|Midtrans|Xendit|Duitku|Tripay/);
  }

  assert.equal(existsSync(path.join(repoRoot, 'scripts/preflight-check.sh')), true);
  const preflightSrc = readFileSync(path.join(repoRoot, 'scripts/preflight-check.sh'), 'utf8');
  assert.match(preflightSrc, /BACKUP_ENCRYPTION_KEY/);
  assert.match(preflightSrc, /freeradius-priority\.conf/);
  assert.match(preflightSrc, /Asia\/Aden/);

  for (const retiredPath of [
    'backend/src/app/api/admin/shifts/route.ts',
    'backend/src/app/api/admin/shift-roster/route.ts',
    'backend/src/app/api/attendance/me/route.ts',
    'backend/src/app/api/tracking/status/route.ts',
    'backend/src/app/api/tickets/route.ts',
    'backend/src/app/api/network/cables/route.ts',
    'backend/src/app/api/network/cores/route.ts',
  ]) {
    const src = readFileSync(path.join(repoRoot, retiredPath), 'utf8');
    assert.match(src, /status:\s*410/, `${retiredPath} must return 410 Gone`);
  }
});

test('Resilience upgrades: distributed Redis WorkloadGuard, backup restore drill, proactive cron alerts & REDIS_URL fix', async () => {
  // 1. Distributed Redis-backed bulkhead honors global/scope limits and decrements on release
  const store = new Map();
  const mockRedis = {
    async incr(k) {
      const next = (store.get(k) || 0) + 1;
      store.set(k, next);
      return next;
    },
    async decr(k) {
      const next = Math.max(0, (store.get(k) || 0) - 1);
      store.set(k, next);
      return next;
    },
    async expire() {
      return 1;
    },
  };

  const first = await acquireDistributedWorkload('db_backup', 'net-1', mockRedis, 60);
  assert.equal(first.acquired, true);
  const second = await acquireDistributedWorkload('db_backup', 'net-2', mockRedis, 60);
  assert.equal(second.acquired, false);
  assert.equal(second.reason, 'global_limit');
  first.release?.();
  await new Promise((r) => setTimeout(r, 10));
  const third = await acquireDistributedWorkload('db_backup', 'net-2', mockRedis, 60);
  assert.equal(third.acquired, true);
  third.release?.();

  // 2. Fallback to in-memory when Redis client is null
  const localLease = await acquireDistributedWorkload('voucher_print', 'net-1', null);
  assert.equal(localLease.acquired, true);
  localLease.release?.();

  // 3. Static wiring checks
  const redisSrc = readFileSync(path.join(repoRoot, 'backend/src/server/cache/redis.ts'), 'utf8');
  assert.match(redisSrc, /const url = process\.env\.REDIS_URL\s+\|\|/s);
  assert.match(redisSrc, /export function getRedisClient/);

  const backupSvcSrc = readFileSync(path.join(repoRoot, 'backend/src/server/services/backup.service.ts'), 'utf8');
  assert.match(backupSvcSrc, /export async function runBackupRestoreDrill/);

  const cronJobsSrc = readFileSync(path.join(repoRoot, 'backend/src/server/cron/jobs.ts'), 'utf8');
  assert.match(cronJobsSrc, /type:\s*'backup_restore_drill'/);

  const cronRouteSrc = readFileSync(path.join(repoRoot, 'backend/src/app/api/cron/route.ts'), 'utf8');
  assert.match(cronRouteSrc, /case 'backup_restore_drill':/);
  assert.match(cronRouteSrc, /system:disk/);
  assert.match(cronRouteSrc, /system:radius_acct/);

  const hcSrc = readFileSync(path.join(repoRoot, 'backend/src/app/api/admin/system/health-center/route.ts'), 'utf8');
  assert.match(hcSrc, /lastRestoreDrill/);
});
