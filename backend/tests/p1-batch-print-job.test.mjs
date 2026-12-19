import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
    const { attemptId } = mgr.markChunkResult(j25k.job.id, i, { ok: true }).chunks[i];
    assert.equal(mgr.acknowledgePrint(j25k.job.id, 'op-a', ownerA, i, attemptId, 'opened').completedChunks, i);
    mgr.acknowledgePrint(j25k.job.id, 'op-a', ownerA, i, attemptId, 'confirm');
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

  // Print and confirm chunk 0, fail chunk 1, cancel job
  mgr.getChunkSlice(job.id, 0, 'op-a', ownerA);
  const { attemptId } = mgr.markChunkResult(job.id, 0, { ok: true }).chunks[0];
  mgr.acknowledgePrint(job.id, 'op-a', ownerA, 0, attemptId, 'opened');
  mgr.acknowledgePrint(job.id, 'op-a', ownerA, 0, attemptId, 'confirm');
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

  // Retry resumes only unfinished chunks while preserving chunk 0 confirmation
  const retried = mgr.retryJob(job.id, 'op-a', ownerA);
  assert.equal(retried.status, 'running');
  assert.equal(retried.completedChunks, 1);
  assert.equal(retried.pendingChunks, 2);

  // SUPER_ADMIN can inspect global jobs
  const adminView = mgr.getJob(job.id, 'sa-1', superAdmin);
  assert.equal(adminView.id, job.id);
});

function createHtmlJob(manager) {
  return manager.createJob({
    ownerUserId: 'op-a', operatorScope: ownerA, routerId: 'r-a',
    voucherCodes: ['A-01', 'A-02'], format: 'html',
  }).job.id;
}

test('HTML preview is retryable until explicit operator confirmation, even after restart', (t) => {
  const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'radiusplus-print-'));
  t.after(() => fs.rmSync(storeDir, { recursive: true, force: true }));
  let manager = new VoucherPrintJobManager({ storeDir });
  const id = createHtmlJob(manager);
  const acknowledge = (attempt, action) => manager.acknowledgePrint(id, 'op-a', ownerA, 0, attempt, action);
  const get = () => manager.getJob(id, 'op-a', ownerA);
  const originalChunk = get().chunks[0];
  const first = manager.markChunkResult(id, 0, { ok: true }, originalChunk).chunks[0].attemptId;
  assert.equal(get().chunks[0].status, 'rendered');
  assert.equal(get().completedChunks, 0);
  assert.equal(get().pendingChunks, 1);
  assert.equal(get().progressPercent, 0);
  assert.throws(() => manager.markChunkResult(id, 0, { ok: true }, originalChunk), { code: 'CONFLICT' });
  assert.throws(() => acknowledge(first, 'confirm'), { code: 'CONFLICT' });
  assert.throws(() => manager.acknowledgePrint(id, 'op-b', ownerB, 0, first, 'opened'), { code: 'FORBIDDEN' });
  assert.throws(() => manager.acknowledgePrint(id, 'op-a', ownerB, 0, first, 'opened'), { code: 'FORBIDDEN' });
  assert.throws(() => manager.acknowledgePrint(id, 'op-a', ownerA, -1, first, 'opened'), { code: 'VALIDATION' });
  assert.throws(() => acknowledge(undefined, 'opened'), { code: 'VALIDATION' });

  manager = new VoucherPrintJobManager({ storeDir });
  assert.deepEqual(manager.getChunkSlice(id, 0, 'op-a', ownerA).codes, ['A-01', 'A-02']);
  const second = manager.markChunkResult(id, 0, { ok: true }).chunks[0].attemptId;
  assert.notEqual(first, second);
  assert.throws(() => acknowledge(first, 'opened'), { code: 'CONFLICT' });
  const preview = acknowledge(second, 'opened');
  assert.equal(preview.chunks[0].status, 'opened');
  assert.equal(preview.pendingChunks, 1);
  assert.deepEqual(acknowledge(second, 'opened'), preview);
  assert.deepEqual(manager.markCsvPrepared(id), preview);
  manager.cancelJob(id, 'op-a', ownerA);
  assert.throws(() => acknowledge(second, 'confirm'), { code: 'CONFLICT' });
  assert.throws(() => manager.markChunkResult(id, 0, { ok: true }), { code: 'CONFLICT' });
  assert.equal(manager.retryJob(id, 'op-a', ownerA).chunks[0].status, 'opened');

  manager = new VoucherPrintJobManager({ storeDir });
  const result = acknowledge(second, 'confirm');
  assert.equal(result.completedChunks, 1);
  assert.equal(result.pendingChunks, 0);
  assert.equal(result.progressPercent, 100);
  assert.equal(result.status, 'completed');
  assert.equal(result.chunks[0].status, 'confirmed');
  assert.equal(result.chunks[0].confirmedBy, 'op-a');
  assert.ok(result.chunks[0].confirmedAt);
  assert.deepEqual(acknowledge(second, 'confirm'), result);
  assert.deepEqual(manager.markChunkResult(id, 0, { ok: true }), result);
  assert.deepEqual(manager.markChunkResult(id, 0, { ok: false, error: 'HTTP 503' }), result);
  manager = new VoucherPrintJobManager({ storeDir });
  assert.deepEqual(get(), result);
});

test('A historical HTML manifest does not imply paper confirmation. CSV remains a preparation metric.', (t) => {
  const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'radiusplus-print-'));
  t.after(() => fs.rmSync(storeDir, { recursive: true, force: true }));
  let manager = new VoucherPrintJobManager({ storeDir });
  const id = createHtmlJob(manager);
  const file = path.join(storeDir, id + '.json');
  const legacy = JSON.parse(fs.readFileSync(file, 'utf8'));
  legacy.chunks[0].status = 'rendered';
  legacy.status = 'completed';
  fs.writeFileSync(file, JSON.stringify(legacy));
  manager = new VoucherPrintJobManager({ storeDir });
  const previous = manager.getJob(id, 'op-a', ownerA);
  assert.equal(previous.status, 'running');
  assert.equal(previous.pendingChunks, 1);
  assert.equal(previous.completedChunks, 0);
  const csv = manager.createJob({
    ownerUserId: 'op-a', operatorScope: ownerA,
    voucherCodes: ['C1', 'C2'], chunkSize: 1, format: 'csv',
  }).job;
  assert.equal(manager.markChunkResult(csv.id, 0, { ok: true }).completedChunks, 1);
  assert.equal(manager.markCsvPrepared(csv.id).completedChunks, 2);
  assert.throws(() => manager.acknowledgePrint(csv.id, 'op-a', ownerA, 0, '123', 'confirm'), { code: 'VALIDATION' });
});

test('Unpersisted confirmations are not reported as success and may be retried', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'radiusplus-print-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const storeDir = path.join(dir, 'jobs');
  const manager = new VoucherPrintJobManager({ storeDir });
  const id = createHtmlJob(manager);
  const { attemptId } = manager.markChunkResult(id, 0, { ok: true }).chunks[0];
  manager.acknowledgePrint(id, 'op-a', ownerA, 0, attemptId, 'opened');
  fs.renameSync(storeDir, storeDir + '-offline');
  fs.writeFileSync(storeDir, 'not a directory');
  const confirm = () => manager.acknowledgePrint(id, 'op-a', ownerA, 0, attemptId, 'confirm');
  assert.throws(confirm);
  assert.equal(manager.getJob(id, 'op-a', ownerA).completedChunks, 0);
  fs.unlinkSync(storeDir);
  fs.renameSync(storeDir + '-offline', storeDir);
  assert.equal(confirm().completedChunks, 1);
});

test('A large print job never rounds to 100% before its last part', () => {
  const manager = new VoucherPrintJobManager({ storeDir: null });
  const { job } = manager.createJob({
    ownerUserId: 'op-a', operatorScope: ownerA, voucherCodes: Array.from({length: 250}, (_, i) => 'V' + i),
    chunkSize: 1, format: 'csv',
  });
  for (let i = 0; i < 249; i++) manager.markChunkResult(job.id, i, {ok: true});
  assert.equal(manager.getJob(job.id, 'op-a', ownerA).progressPercent, 99);
  assert.equal(manager.markChunkResult(job.id, 249, {ok: true}).progressPercent, 100);
});
