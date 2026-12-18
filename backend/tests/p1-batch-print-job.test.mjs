import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VoucherPrintJobManager,
  MAX_PRINT_JOB_VOUCHERS,
} from '../src/server/services/voucher-print-job.service.ts';
import { buildOperatorScope } from '../src/server/auth/tenant-scope.ts';

const superAdmin = buildOperatorScope({ id: 'sa-1', role: 'SUPER_ADMIN', isActive: true });
const ownerA = buildOperatorScope({ id: 'op-a', role: 'ADMIN', isActive: true, collectorRouterIds: ['r-a'] });
const ownerB = buildOperatorScope({ id: 'op-b', role: 'ADMIN', isActive: true, collectorRouterIds: ['r-b'] });

test('Order 07 P1: 1, 500, and 25,000 vouchers split deterministically with zero duplicates', () => {
  const mgr = new VoucherPrintJobManager({ storeDir: null });

  // 1 voucher -> 1 chunk
  const j1 = mgr.createJob({ ownerUserId: 'op-a', operatorScope: ownerA, voucherCodes: ['V-00001'] });
  assert.equal(j1.job.totalVouchers, 1);
  assert.equal(j1.job.totalChunks, 1);

  // 500 vouchers -> 1 chunk
  const codes500 = Array.from({ length: 500 }, (_, i) => `V500-${i + 1}`);
  const j500 = mgr.createJob({ ownerUserId: 'op-a', operatorScope: ownerA, voucherCodes: codes500 });
  assert.equal(j500.job.totalVouchers, 500);
  assert.equal(j500.job.totalChunks, 1);

  // 25,000 vouchers -> 50 chunks of 500, exact order & zero duplicates
  const codes25k = Array.from({ length: MAX_PRINT_JOB_VOUCHERS }, (_, i) => `V25K-${String(i + 1).padStart(5, '0')}`);
  const j25k = mgr.createJob({ ownerUserId: 'op-a', operatorScope: ownerA, voucherCodes: codes25k });
  assert.equal(j25k.job.totalVouchers, 25_000);
  assert.equal(j25k.job.totalChunks, 50);

  const reassembled = [];
  for (let i = 0; i < j25k.job.totalChunks; i++) {
    const slice = mgr.getChunkSlice(j25k.job.id, i, 'op-a', ownerA);
    assert.equal(slice.codes.length, 500);
    reassembled.push(...slice.codes);
    mgr.markChunkResult(j25k.job.id, i, { ok: true });
  }
  assert.equal(reassembled.length, 25_000);
  assert.equal(new Set(reassembled).size, 25_000);
  assert.equal(reassembled[0], 'V25K-00001');
  assert.equal(reassembled[24_999], 'V25K-25000');

  const completed = mgr.getJob(j25k.job.id, 'op-a', ownerA);
  assert.equal(completed.status, 'completed');
  assert.equal(completed.progressPercent, 100);
});

test('Order 07 P1: rejects > 25,000 vouchers and deduplicates via idempotencyKey', () => {
  const mgr = new VoucherPrintJobManager({ storeDir: null });
  const tooMany = Array.from({ length: 25_001 }, (_, i) => `OVER-${i}`);
  assert.throws(
    () => mgr.createJob({ ownerUserId: 'op-a', operatorScope: ownerA, voucherCodes: tooMany }),
    (err) => err.code === 'VALIDATION',
  );

  const first = mgr.createJob({
    ownerUserId: 'op-a',
    operatorScope: ownerA,
    voucherCodes: ['A1', 'A2', 'A1'],
    idempotencyKey: 'batch-2026-001',
  });
  assert.equal(first.reused, false);
  assert.equal(first.job.totalVouchers, 2);

  const second = mgr.createJob({
    ownerUserId: 'op-a',
    operatorScope: ownerA,
    voucherCodes: ['A1', 'A2'],
    idempotencyKey: 'batch-2026-001',
  });
  assert.equal(second.reused, true);
  assert.equal(second.job.id, first.job.id);
});

test('Order 07 P1: supports cancel + retry resumption and enforces strict operator isolation', () => {
  const mgr = new VoucherPrintJobManager({ storeDir: null });
  const codes = Array.from({ length: 1200 }, (_, i) => `R-${i + 1}`);
  const { job } = mgr.createJob({ ownerUserId: 'op-a', operatorScope: ownerA, voucherCodes: codes });
  assert.equal(job.totalChunks, 3);

  // Render chunk 0, fail chunk 1, cancel job
  mgr.getChunkSlice(job.id, 0, 'op-a', ownerA);
  mgr.markChunkResult(job.id, 0, { ok: true });
  mgr.markChunkResult(job.id, 1, { ok: false, error: 'HTTP 503' });
  const cancelled = mgr.cancelJob(job.id, 'op-a', ownerA);
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.completedChunks, 1);

  // Another tenant cannot inspect, cancel, or read chunks
  assert.throws(
    () => mgr.getJob(job.id, 'op-b', ownerB),
    (err) => err.code === 'FORBIDDEN',
  );
  assert.throws(
    () => mgr.getChunkSlice(job.id, 1, 'op-b', ownerB),
    (err) => err.code === 'FORBIDDEN',
  );

  // Retry resumes only unfinished chunks while preserving chunk 0 rendered
  const retried = mgr.retryJob(job.id, 'op-a', ownerA);
  assert.equal(retried.status, 'running');
  assert.equal(retried.completedChunks, 1);
  assert.equal(retried.pendingChunks, 2);

  // SUPER_ADMIN can inspect global jobs
  const adminView = mgr.getJob(job.id, 'sa-1', superAdmin);
  assert.equal(adminView.id, job.id);
});
