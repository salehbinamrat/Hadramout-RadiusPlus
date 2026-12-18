/**
 * Persistent Crash-Safe Batch Voucher Print / Export Job Engine (Order 07 / v4 Audit Hardening)
 *
 * Allows an authorized operator to initiate a single-command print or CSV export
 * for up to 25,000 vouchers while keeping every rendered chunk <= 500 vouchers
 * (or <= 150 when a large raster template background is attached).
 *
 * Key guarantees:
 *  - Atomic file-backed persistence (`tmp -> rename`) surviving server restarts
 *  - Deterministic ordered snapshot of voucher codes (no duplicates, no drift)
 *  - Idempotency key bound to SHA-256 fingerprint of (owner + scope + normalized payload);
 *    reusing a key with different parameters returns 409 CONFLICT
 *  - Strict owner + live OperatorScope + router re-verification on every read/chunk/download/retry
 *  - Resumable cancel + retry of remaining/failed chunks without re-generating vouchers
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { OperatorScope } from '@/server/auth/tenant-scope';

function canAccessRouter(scope: OperatorScope, routerId: string | null | undefined): boolean {
  if (scope.isDenied) return false;
  if (scope.isGlobal) return true;
  if (!routerId || !scope.allowedRouterIds || scope.allowedRouterIds.length === 0) return false;
  return scope.allowedRouterIds.includes(routerId);
}

export const MAX_PRINT_JOB_VOUCHERS = 25_000;
export const DEFAULT_PRINT_CHUNK_SIZE = 500;
export const MAX_PRINT_CHUNK_SIZE = 500;
export const LARGE_RASTER_MAX_CHUNK_SIZE = 150;
const MAX_STORED_JOBS = 200;

export type PrintJobFormat = 'html' | 'csv';
export type PrintJobPaper = 'a4' | '58' | '80';
export type PrintJobStatus = 'queued' | 'running' | 'completed' | 'cancelled' | 'failed';
export type PrintChunkStatus = 'pending' | 'rendered' | 'failed' | 'cancelled';

export interface PrintJobChunk {
  index: number; // 0-based
  startOffset: number;
  count: number;
  status: PrintChunkStatus;
  renderedAt: string | null;
  error: string | null;
}

export interface VoucherPrintJobRecord {
  id: string;
  idempotencyKey: string | null;
  requestFingerprint: string;
  ownerUserId: string;
  ownerIsGlobal: boolean;
  routerId: string | null;
  batchCode: string | null;
  templateId: string | null;
  paper: PrintJobPaper;
  format: PrintJobFormat;
  chunkSize: number;
  chunkSizeAdjustedReason: string | null;
  totalVouchers: number;
  totalChunks: number;
  status: PrintJobStatus;
  createdAt: string;
  updatedAt: string;
  chunks: PrintJobChunk[];
  /** Frozen ordered voucher codes snapshot (never mutated after creation) */
  snapshotCodes: string[];
}

export interface VoucherPrintJobSummary extends Omit<VoucherPrintJobRecord, 'snapshotCodes'> {
  completedChunks: number;
  failedChunks: number;
  pendingChunks: number;
  progressPercent: number;
}

export interface CreatePrintJobInput {
  ownerUserId: string;
  operatorScope: OperatorScope;
  voucherCodes: string[];
  batchCode?: string | null;
  routerId?: string | null;
  templateId?: string | null;
  paper?: string | null;
  format?: string | null;
  chunkSize?: number | null;
  hasLargeRasterBackground?: boolean;
  idempotencyKey?: string | null;
}

export interface PrintJobManagerOptions {
  /** Directory for atomic JSON persistence. Pass `null` to disable disk persistence (in-memory only). */
  storeDir?: string | null;
}

function defaultStoreDir(): string {
  const configured = process.env.PRINT_JOBS_STORE_DIR?.trim();
  if (configured) return configured;
  return path.join(process.cwd(), '.runtime-data', 'print-jobs');
}

function computeRequestFingerprint(params: {
  ownerUserId: string;
  operatorScope: OperatorScope;
  routerId: string | null;
  batchCode: string | null;
  templateId: string | null;
  paper: PrintJobPaper;
  format: PrintJobFormat;
  chunkSize: number;
  snapshotCodes: string[];
}): string {
  const scopeSignature = params.operatorScope.isGlobal
    ? 'GLOBAL'
    : `SCOPED:${(params.operatorScope.allowedRouterIds || []).slice().sort().join(',')}:${params.operatorScope.allowedAreaId || ''}`;
  const codesHash = crypto
    .createHash('sha256')
    .update(params.snapshotCodes.join('\n'))
    .digest('hex');

  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        ownerUserId: params.ownerUserId,
        scopeSignature,
        routerId: params.routerId,
        batchCode: params.batchCode,
        templateId: params.templateId,
        paper: params.paper,
        format: params.format,
        chunkSize: params.chunkSize,
        codesHash,
      }),
    )
    .digest('hex');
}

export class VoucherPrintJobManager {
  private readonly jobs = new Map<string, VoucherPrintJobRecord>();
  private readonly idempotencyIndex = new Map<string, string>(); // `${ownerUserId}:${key}` -> jobId
  private readonly storeDir: string | null;

  constructor(options?: PrintJobManagerOptions) {
    this.storeDir = options && 'storeDir' in options ? (options.storeDir ?? null) : defaultStoreDir();
    if (this.storeDir) {
      this.loadPersistedJobs();
    }
  }

  private ensureStoreDir(): void {
    if (!this.storeDir) return;
    fs.mkdirSync(this.storeDir, { recursive: true });
  }

  private jobFilePath(jobId: string): string {
    return path.join(this.storeDir!, `${jobId}.json`);
  }

  private persistJob(record: VoucherPrintJobRecord): void {
    if (!this.storeDir) return;
    try {
      this.ensureStoreDir();
      const target = this.jobFilePath(record.id);
      const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(record), 'utf8');
      fs.renameSync(tmp, target);
    } catch (err) {
      console.error(`[PrintJobs] Failed to persist job ${record.id}:`, err);
    }
  }

  private removePersistedJob(jobId: string): void {
    if (!this.storeDir) return;
    try {
      const target = this.jobFilePath(jobId);
      if (fs.existsSync(target)) fs.unlinkSync(target);
    } catch (err) {
      console.error(`[PrintJobs] Failed to remove persisted job ${jobId}:`, err);
    }
  }

  private loadPersistedJobs(): void {
    if (!this.storeDir) return;
    try {
      if (!fs.existsSync(this.storeDir)) return;
      const entries = fs.readdirSync(this.storeDir);
      for (const file of entries) {
        if (!file.endsWith('.json')) continue;
        const fullPath = path.join(this.storeDir, file);
        try {
          const raw = fs.readFileSync(fullPath, 'utf8');
          const parsed = JSON.parse(raw) as VoucherPrintJobRecord;
          if (!parsed || typeof parsed.id !== 'string' || !Array.isArray(parsed.snapshotCodes) || !Array.isArray(parsed.chunks)) {
            continue;
          }
          // Backfill fingerprint for legacy persisted files if absent
          if (!parsed.requestFingerprint) {
            parsed.requestFingerprint = crypto
              .createHash('sha256')
              .update(`${parsed.ownerUserId}:${parsed.id}:${parsed.snapshotCodes.join('\n')}`)
              .digest('hex');
          }
          if (parsed.chunkSizeAdjustedReason === undefined) {
            parsed.chunkSizeAdjustedReason = null;
          }
          this.jobs.set(parsed.id, parsed);
          if (parsed.idempotencyKey) {
            this.idempotencyIndex.set(`${parsed.ownerUserId}:${parsed.idempotencyKey}`, parsed.id);
          }
        } catch (parseErr) {
          console.error(`[PrintJobs] Skipping unreadable persisted file ${file}:`, parseErr);
        }
      }
    } catch (err) {
      console.error('[PrintJobs] Failed to load persisted print jobs:', err);
    }
  }

  createJob(input: CreatePrintJobInput): {
    job: VoucherPrintJobSummary;
    reused: boolean;
  } {
    if (input.operatorScope.isDenied) {
      throw Object.assign(new Error('ليس لديك صلاحية إنشاء مهمة طباعة كروت.'), { code: 'FORBIDDEN' });
    }
    if (input.routerId && !input.operatorScope.isGlobal && !canAccessRouter(input.operatorScope, input.routerId)) {
      throw Object.assign(new Error('ليس لديك صلاحية إنشاء مهمة طباعة لهذه الشبكة.'), { code: 'FORBIDDEN' });
    }

    // Preserve deterministic order while removing duplicates and invalid values
    const seen = new Set<string>();
    const snapshotCodes: string[] = [];
    for (const raw of input.voucherCodes) {
      if (typeof raw !== 'string') continue;
      const code = raw.trim();
      if (!code || code.length > 255 || seen.has(code)) continue;
      seen.add(code);
      snapshotCodes.push(code);
    }

    if (snapshotCodes.length === 0) {
      throw Object.assign(new Error('لا توجد كروت مطابقة لتجهيز مهمة الطباعة.'), { code: 'VALIDATION' });
    }
    if (snapshotCodes.length > MAX_PRINT_JOB_VOUCHERS) {
      throw Object.assign(
        new Error(`الحد الأقصى لمهمة الطباعة الواحدة هو ${MAX_PRINT_JOB_VOUCHERS.toLocaleString('en-US')} كرت.`),
        { code: 'VALIDATION' },
      );
    }

    const requestedChunkSize = Math.min(
      MAX_PRINT_CHUNK_SIZE,
      Math.max(1, Number.isFinite(input.chunkSize) ? Math.floor(Number(input.chunkSize)) : DEFAULT_PRINT_CHUNK_SIZE),
    );
    const paper: PrintJobPaper =
      input.paper === '58' || input.paper === '80' || input.paper === 'a4' ? input.paper : 'a4';
    const format: PrintJobFormat = input.format === 'csv' ? 'csv' : 'html';

    let chunkSize = requestedChunkSize;
    let chunkSizeAdjustedReason: string | null = null;
    if (format === 'html' && input.hasLargeRasterBackground && chunkSize > LARGE_RASTER_MAX_CHUNK_SIZE) {
      chunkSize = LARGE_RASTER_MAX_CHUNK_SIZE;
      chunkSizeAdjustedReason = `تم تقليص حجم الجزء تلقائياً إلى ${LARGE_RASTER_MAX_CHUNK_SIZE} كرت لحماية الذاكرة مع صورة الخلفية عالية الدقة.`;
    }

    const cleanIdempotencyKey =
      typeof input.idempotencyKey === 'string' && input.idempotencyKey.trim().length > 0
        ? input.idempotencyKey.trim().slice(0, 128)
        : null;

    const requestFingerprint = computeRequestFingerprint({
      ownerUserId: input.ownerUserId,
      operatorScope: input.operatorScope,
      routerId: input.routerId ?? null,
      batchCode: input.batchCode ?? null,
      templateId: input.templateId ?? null,
      paper,
      format,
      chunkSize,
      snapshotCodes,
    });

    if (cleanIdempotencyKey) {
      const compositeKey = `${input.ownerUserId}:${cleanIdempotencyKey}`;
      const existingId = this.idempotencyIndex.get(compositeKey);
      if (existingId) {
        const existing = this.jobs.get(existingId);
        if (existing) {
          if (existing.requestFingerprint !== requestFingerprint) {
            throw Object.assign(
              new Error('تم استخدام مفتاح عدم التكرار مسبقاً بمعاملات أو كروت مختلفة. يرجى إنشاء طلب جديد بمفتاح جديد.'),
              { code: 'CONFLICT' },
            );
          }
          return { job: this.toSummary(existing), reused: true };
        }
      }
    }

    const chunks: PrintJobChunk[] = [];
    for (let offset = 0; offset < snapshotCodes.length; offset += chunkSize) {
      chunks.push({
        index: chunks.length,
        startOffset: offset,
        count: Math.min(chunkSize, snapshotCodes.length - offset),
        status: 'pending',
        renderedAt: null,
        error: null,
      });
    }

    const nowIso = new Date().toISOString();
    const id = `pj_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;

    const record: VoucherPrintJobRecord = {
      id,
      idempotencyKey: cleanIdempotencyKey,
      requestFingerprint,
      ownerUserId: input.ownerUserId,
      ownerIsGlobal: input.operatorScope.isGlobal,
      routerId: input.routerId ?? null,
      batchCode: input.batchCode ?? null,
      templateId: input.templateId ?? null,
      paper,
      format,
      chunkSize,
      chunkSizeAdjustedReason,
      totalVouchers: snapshotCodes.length,
      totalChunks: chunks.length,
      status: 'queued',
      createdAt: nowIso,
      updatedAt: nowIso,
      chunks,
      snapshotCodes,
    };

    this.jobs.set(id, record);
    if (cleanIdempotencyKey) {
      this.idempotencyIndex.set(`${input.ownerUserId}:${cleanIdempotencyKey}`, id);
    }
    this.persistJob(record);
    this.evictOldJobsIfNeeded();

    return { job: this.toSummary(record), reused: false };
  }

  listJobs(actorUserId: string, actorScope: OperatorScope): VoucherPrintJobSummary[] {
    if (actorScope.isDenied) return [];
    const results: VoucherPrintJobSummary[] = [];
    for (const record of this.jobs.values()) {
      if (actorScope.isGlobal) {
        results.push(this.toSummary(record));
        continue;
      }
      if (record.ownerUserId !== actorUserId) continue;
      if (record.routerId && !canAccessRouter(actorScope, record.routerId)) continue;
      results.push(this.toSummary(record));
    }
    return results.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  getJob(jobId: string, actorUserId: string, actorScope: OperatorScope): VoucherPrintJobSummary {
    const record = this.requireAuthorizedRecord(jobId, actorUserId, actorScope);
    return this.toSummary(record);
  }

  getSnapshotCodes(
    jobId: string,
    actorUserId: string,
    actorScope: OperatorScope,
  ): { job: VoucherPrintJobSummary; codes: string[] } {
    const record = this.requireAuthorizedRecord(jobId, actorUserId, actorScope);
    if (record.status === 'cancelled') {
      throw Object.assign(new Error('تم إلغاء مهمة الطباعة هذه. يمكنك إعادة تشغيلها أولاً.'), { code: 'CONFLICT' });
    }
    return { job: this.toSummary(record), codes: [...record.snapshotCodes] };
  }

  getChunkSlice(
    jobId: string,
    chunkIndex: number,
    actorUserId: string,
    actorScope: OperatorScope,
  ): {
    job: VoucherPrintJobSummary;
    chunk: PrintJobChunk;
    codes: string[];
  } {
    const record = this.requireAuthorizedRecord(jobId, actorUserId, actorScope);
    if (record.status === 'cancelled') {
      throw Object.assign(new Error('تم إلغاء مهمة الطباعة هذه. يمكنك إعادة تشغيلها أولاً.'), { code: 'CONFLICT' });
    }
    if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= record.chunks.length) {
      throw Object.assign(new Error('رقم الجزء المطلوب غير صالح.'), { code: 'VALIDATION' });
    }
    const chunk = record.chunks[chunkIndex];
    const codes = record.snapshotCodes.slice(chunk.startOffset, chunk.startOffset + chunk.count);
    if (record.status === 'queued') {
      record.status = 'running';
      record.updatedAt = new Date().toISOString();
      this.persistJob(record);
    }
    return { job: this.toSummary(record), chunk, codes };
  }

  markChunkResult(
    jobId: string,
    chunkIndex: number,
    outcome: { ok: true } | { ok: false; error: string },
  ): VoucherPrintJobSummary | null {
    const record = this.jobs.get(jobId);
    if (!record || !record.chunks[chunkIndex]) return null;
    const nowIso = new Date().toISOString();
    const chunk = record.chunks[chunkIndex];
    if (outcome.ok) {
      chunk.status = 'rendered';
      chunk.renderedAt = nowIso;
      chunk.error = null;
    } else {
      chunk.status = 'failed';
      chunk.error = outcome.error;
    }
    this.recomputeStatus(record, nowIso);
    this.persistJob(record);
    return this.toSummary(record);
  }

  markAllChunksCompleted(jobId: string): VoucherPrintJobSummary | null {
    const record = this.jobs.get(jobId);
    if (!record) return null;
    const nowIso = new Date().toISOString();
    for (const c of record.chunks) {
      c.status = 'rendered';
      c.renderedAt = nowIso;
      c.error = null;
    }
    this.recomputeStatus(record, nowIso);
    this.persistJob(record);
    return this.toSummary(record);
  }

  cancelJob(jobId: string, actorUserId: string, actorScope: OperatorScope): VoucherPrintJobSummary {
    const record = this.requireAuthorizedRecord(jobId, actorUserId, actorScope);
    const nowIso = new Date().toISOString();
    for (const c of record.chunks) {
      if (c.status === 'pending') {
        c.status = 'cancelled';
      }
    }
    record.status = 'cancelled';
    record.updatedAt = nowIso;
    this.persistJob(record);
    return this.toSummary(record);
  }

  retryJob(jobId: string, actorUserId: string, actorScope: OperatorScope): VoucherPrintJobSummary {
    const record = this.requireAuthorizedRecord(jobId, actorUserId, actorScope);
    const nowIso = new Date().toISOString();
    for (const c of record.chunks) {
      if (c.status === 'failed' || c.status === 'cancelled') {
        c.status = 'pending';
        c.error = null;
      }
    }
    this.recomputeStatus(record, nowIso);
    this.persistJob(record);
    return this.toSummary(record);
  }

  private requireAuthorizedRecord(
    jobId: string,
    actorUserId: string,
    actorScope: OperatorScope,
  ): VoucherPrintJobRecord {
    if (actorScope.isDenied) {
      throw Object.assign(new Error('ليس لديك صلاحية الوصول إلى مهام الطباعة.'), { code: 'FORBIDDEN' });
    }
    const record = this.jobs.get(jobId);
    if (!record) {
      throw Object.assign(new Error('مهمة الطباعة غير موجودة أو انتهت صلاحيتها.'), { code: 'NOT_FOUND' });
    }
    if (!actorScope.isGlobal) {
      if (record.ownerUserId !== actorUserId) {
        throw Object.assign(new Error('ليس لديك صلاحية الوصول إلى مهمة طباعة تابعة لمشغل آخر.'), { code: 'FORBIDDEN' });
      }
      if (record.routerId && !canAccessRouter(actorScope, record.routerId)) {
        throw Object.assign(new Error('تم سحب صلاحية الوصول إلى الشبكة المرتبطة بهذه المهمة.'), { code: 'FORBIDDEN' });
      }
    }
    return record;
  }

  private recomputeStatus(record: VoucherPrintJobRecord, nowIso: string): void {
    const rendered = record.chunks.filter((c) => c.status === 'rendered').length;
    const failed = record.chunks.filter((c) => c.status === 'failed').length;
    const pending = record.chunks.filter((c) => c.status === 'pending').length;

    if (rendered === record.chunks.length) {
      record.status = 'completed';
    } else if (failed > 0 && pending === 0) {
      record.status = 'failed';
    } else if (rendered > 0 || failed > 0) {
      record.status = 'running';
    } else {
      record.status = 'queued';
    }
    record.updatedAt = nowIso;
  }

  private toSummary(record: VoucherPrintJobRecord): VoucherPrintJobSummary {
    const { snapshotCodes: _omit, ...rest } = record;
    const completedChunks = record.chunks.filter((c) => c.status === 'rendered').length;
    const failedChunks = record.chunks.filter((c) => c.status === 'failed').length;
    const pendingChunks = record.chunks.filter((c) => c.status === 'pending').length;
    const progressPercent =
      record.totalChunks > 0 ? Math.round((completedChunks / record.totalChunks) * 100) : 0;
    return {
      ...rest,
      chunks: record.chunks.map((c) => ({ ...c })),
      completedChunks,
      failedChunks,
      pendingChunks,
      progressPercent,
    };
  }

  private evictOldJobsIfNeeded(): void {
    if (this.jobs.size <= MAX_STORED_JOBS) return;
    const ordered = [...this.jobs.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    while (this.jobs.size > MAX_STORED_JOBS && ordered.length > 0) {
      const oldest = ordered.shift()!;
      this.jobs.delete(oldest.id);
      if (oldest.idempotencyKey) {
        this.idempotencyIndex.delete(`${oldest.ownerUserId}:${oldest.idempotencyKey}`);
      }
      this.removePersistedJob(oldest.id);
    }
  }
}

declare global {
  var __hadramoutVoucherPrintJobManager: VoucherPrintJobManager | undefined;
}

export const voucherPrintJobManager =
  globalThis.__hadramoutVoucherPrintJobManager ??
  (globalThis.__hadramoutVoucherPrintJobManager = new VoucherPrintJobManager());
