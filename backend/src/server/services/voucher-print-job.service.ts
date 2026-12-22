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

import { designDigest, sheetCount, type DesignVersion } from '../../lib/print-sheet.ts';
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

export type PrintJobFormat = 'html' | 'csv' | 'pdf' | 'xlsx';
export type PrintJobPaper = 'a4' | '58' | '80';
export type PrintJobStatus = 'queued' | 'running' | 'completed' | 'cancelled' | 'failed';
export type PrintChunkStatus = 'pending' | 'rendered' | 'opened' | 'confirmed' | 'failed' | 'cancelled';

export interface PrintJobChunk {
  index: number; // 0-based
  designVersion?: string;
  pageCount?: number;
  startOffset: number;
  count: number;
  status: PrintChunkStatus;
  renderedAt: string | null;
  /** HTML previews only. A new attempt invalidates late callbacks from another tab. */
  attemptId?: string;
  copy?: number;
  // Each HTML response has its own version, including an unacknowledged transmission.
  copies?: Array<{ copy: number; by: string; at: string; openedAt?: string; confirmedAt?: string; confirmedBy?: string }>;
  openedAt?: string;
  confirmedAt?: string;
  confirmedBy?: string;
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
  stockDigests?: string[];
  issueProgress?: { issued: number; total: number };
}

export interface VoucherPrintJobSummary extends Omit<VoucherPrintJobRecord, 'snapshotCodes' | 'stockDigests'> {
  requiresReview: boolean;
  completedChunks: number;
  failedChunks: number;
  pendingChunks: number;
  progressPercent: number;
}

export interface CreatePrintJobInput {
  ownerUserId: string;
  operatorScope: OperatorScope;
  voucherCodes: string[];
  stockVersions?: ReadonlyMap<string, string>;
  designs?: ReadonlyMap<string, DesignVersion>;
  issueProgress?: { issued: number; total: number };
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
  // The supervisor backs up this external volume and rejects mutable stores in APP/data.
  const cwd = process.cwd();
  if (cwd === '/var/www/salfanet-radius' || cwd.startsWith('/var/www/salfanet-radius/')) {
    return '/var/data/salfanet/print-jobs';
  }
  return path.join(cwd, '.runtime-data', 'print-jobs');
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
  stockVersions?: ReadonlyMap<string, string>;
  designs?: ReadonlyMap<string, DesignVersion>;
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
        designs: params.designs && designDigest(params.snapshotCodes.map(code=>params.designs!.get(code)!)),
        stock: params.stockVersions && digestOf(params.snapshotCodes, params.stockVersions),
      }),
    )
    .digest('hex');
}

function digestOf(codes: string[], versions: ReadonlyMap<string, string>): string {
  return crypto.createHash('sha256').update(JSON.stringify(codes.map(code => {
    if (!versions.has(code)) throw Object.assign(new Error('تعذّر التحقق من أحد الكروت.'), { code: 'CONFLICT' });
    return [code, versions.get(code)];
  }))).digest('hex');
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
    fs.mkdirSync(this.storeDir, { recursive: true, mode:0o700 });
  }

  private jobFilePath(jobId: string): string {
    return path.join(this.storeDir!, `${jobId}.json`);
  }

  /** Commit a copy to disk before exposing the update or reporting success. */
  private saveJob(record: VoucherPrintJobRecord): void {
    if (this.storeDir) {
      this.ensureStoreDir();
      const target = this.jobFilePath(record.id);
      const tmp = `${target}.${crypto.randomUUID()}.tmp`;
      try {
        fs.writeFileSync(tmp, JSON.stringify(record), { encoding: 'utf8', mode: 0o600 });
        fs.renameSync(tmp, target);
      } catch (err) {
        fs.rmSync(tmp, { force: true });
        throw err;
      }
    }
    this.jobs.set(record.id, record);
  }

  private copyForUpdate(record: VoucherPrintJobRecord): VoucherPrintJobRecord {
    return { ...record, chunks: structuredClone(record.chunks) };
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
          // Older manifests treated HTML generation as completion. Those previews
          // have no operator confirmation and must be reviewed before reprinting.
          if (parsed.format === 'html' && parsed.status !== 'cancelled' &&
              parsed.chunks.some((c) => c.status === 'rendered' && !c.attemptId)) {
            this.recomputeStatus(parsed, parsed.updatedAt);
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
    const format = input.format ?? 'html';
    if (format !== 'html' && format !== 'csv' && format !== 'pdf' && format !== 'xlsx') {
      throw Object.assign(new Error('صيغة الإخراج غير مدعومة.'), { code: 'VALIDATION' });
    }

    let chunkSize = requestedChunkSize;
    let chunkSizeAdjustedReason: string | null = null;
    if ((format === 'html' || format === 'pdf') && input.hasLargeRasterBackground && chunkSize > LARGE_RASTER_MAX_CHUNK_SIZE) {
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
      stockVersions: input.stockVersions,
      designs: input.designs,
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
      const designs=input.designs && snapshotCodes.slice(offset, offset+chunkSize).map(code=>input.designs!.get(code)!);
      if(designs && new Set(designs.map(t=>t.id)).size>16)
        throw Object.assign(new Error('قسّم الكروت حسب القالب أو اختر قالبًا واحدًا للجزء.'),{code:'VALIDATION'});
      chunks.push({
        ...(designs && {designVersion:designDigest(designs), ...(format==='pdf' && {pageCount:sheetCount(designs)})}),
        index: chunks.length,
        startOffset: offset,
        count: Math.min(chunkSize, snapshotCodes.length - offset),
        status: 'pending',
        renderedAt: null,
        error: null,
      });
    }

    const versions = input.stockVersions;
    const stockDigests = versions && chunks.map(c =>
      digestOf(snapshotCodes.slice(c.startOffset, c.startOffset + c.count), versions));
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
      stockDigests,
      issueProgress: input.issueProgress,
    };

    this.saveJob(record);
    if (cleanIdempotencyKey) {
      this.idempotencyIndex.set(`${input.ownerUserId}:${cleanIdempotencyKey}`, id);
    }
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
    return { job: this.toSummary(record), chunk: structuredClone(chunk), codes };
  }

  /** Refuse pre-upgrade manifests. A code can be deleted and reassigned to a different card. */
  verifyStock(id: string, index: number, codes: string[], versions: ReadonlyMap<string, string>) {
    const digest = this.jobs.get(id)?.stockDigests?.[index];
    if (!digest) throw Object.assign(new Error('مهمة قديمة بلا سجل لحالة الكروت. راجع المطبوع وأعد تجهيز المتبقي فقط.'), { code: 'CONFLICT' });
    if (digest !== digestOf(codes, versions)) {
      throw Object.assign(new Error('تغيّرت بيانات كرت منذ التحضير. راجع مخزون هذا الجزء قبل الطباعة.'), { code: 'CONFLICT' });
    }
  }

  markChunkResult(
    jobId: string,
    chunkIndex: number,
    outcome: { ok: true } | { ok: false; error: string },
    expected?: Pick<PrintJobChunk, 'status' | 'attemptId'>,
    operatorId?: string,
  ): VoucherPrintJobSummary | null {
    const current = this.jobs.get(jobId);
    if (!current || !current.chunks[chunkIndex]) return null;
    if (current.status === 'cancelled') {
      throw Object.assign(new Error('ألغيت المهمة أثناء التجهيز.'), { code: 'CONFLICT' });
    }
    const previous = current.chunks[chunkIndex];
    if (expected && (previous.status !== expected.status || previous.attemptId !== expected.attemptId)) {
      throw Object.assign(new Error('تغيرت حالة الجزء أثناء التجهيز. راجع حالته أولاً.'), { code: 'CONFLICT' });
    }
    // Reprinting a confirmed chunk must not remove its original receipt.
    if (previous.status === 'confirmed' && (!outcome.ok || !operatorId || !expected)) return this.toSummary(current);
    const record = this.copyForUpdate(current);
    const nowIso = new Date().toISOString();
    const chunk = record.chunks[chunkIndex];
    if (outcome.ok) {
      chunk.status = 'rendered';
      chunk.renderedAt = nowIso;
      chunk.error = null;
      if (record.format === 'html') {
        chunk.copy = (previous.copy ?? 0) + 1;
        chunk.copies = [...(previous.copies ?? []), { copy: chunk.copy, at: nowIso, by: operatorId ?? record.ownerUserId }];
        chunk.attemptId = crypto.randomUUID();
        delete chunk.confirmedAt;
        delete chunk.confirmedBy;
        delete chunk.openedAt;
      }
    } else {
      if (chunk.status === 'opened' || chunk.status === 'rendered') return this.toSummary(current);
      chunk.status = 'failed';
      chunk.error = outcome.error;
      delete chunk.attemptId;
    }
    this.recomputeStatus(record, nowIso);
    this.saveJob(record);
    return this.toSummary(record);
  }

  acknowledgePrint(
    jobId: string,
    actorUserId: string,
    actorScope: OperatorScope,
    chunkIndex: number,
    attemptId: string,
    action: 'opened' | 'confirm',
  ): VoucherPrintJobSummary {
    const current = this.requireAuthorizedRecord(jobId, actorUserId, actorScope);
    if (current.format !== 'html' || !Number.isInteger(chunkIndex) || !current.chunks[chunkIndex] ||
        typeof attemptId !== 'string' || !attemptId || (action !== 'opened' && action !== 'confirm')) {
      throw Object.assign(new Error('بيانات تأكيد الطباعة غير صالحة.'), { code: 'VALIDATION' });
    }
    const record = this.copyForUpdate(current);
    const chunk = record.chunks[chunkIndex];
    if (record.status === 'cancelled' || chunk.attemptId !== attemptId) {
      throw Object.assign(new Error('تغيرت حالة الجزء. راجع المهمة قبل إعادة المحاولة.'), { code: 'CONFLICT' });
    }
    if (chunk.status === 'confirmed' || (chunk.status === 'opened' && action === 'opened')) {
      return this.toSummary(current);
    }
    const nowIso = new Date().toISOString();
    const receipt = chunk.copies?.at(-1);
    if (!receipt) throw Object.assign(new Error('يلزم تجهيز نسخة جديدة.'), { code: 'CONFLICT' });
    if (action === 'opened' && chunk.status === 'rendered') {
      chunk.status = 'opened';
      receipt.openedAt = chunk.openedAt = nowIso;
    } else if (action === 'confirm' && chunk.status === 'opened') {
      chunk.status = 'confirmed';
      receipt.confirmedAt = chunk.confirmedAt = nowIso;
      receipt.confirmedBy = chunk.confirmedBy = actorUserId;
    } else {
      throw Object.assign(new Error('افتح معاينة هذا الجزء أولاً.'), { code: 'CONFLICT' });
    }
    this.recomputeStatus(record, nowIso);
    this.saveJob(record);
    return this.toSummary(record);
  }

  markCsvPrepared(jobId: string): VoucherPrintJobSummary | null {
    const current = this.jobs.get(jobId);
    if (!current) return null;
    if (current.status === 'cancelled') {
      throw Object.assign(new Error('ألغيت المهمة أثناء التجهيز.'), { code: 'CONFLICT' });
    }
    // An auxiliary CSV export never confirms any part of an HTML print job.
    if (current.format !== 'csv') return this.toSummary(current);
    const record = this.copyForUpdate(current);
    const nowIso = new Date().toISOString();
    for (const c of record.chunks) {
      c.status = 'rendered';
      c.renderedAt = nowIso;
      c.error = null;
    }
    this.recomputeStatus(record, nowIso);
    this.saveJob(record);
    return this.toSummary(record);
  }

  cancelJob(jobId: string, actorUserId: string, actorScope: OperatorScope): VoucherPrintJobSummary {
    const record = this.copyForUpdate(this.requireAuthorizedRecord(jobId, actorUserId, actorScope));
    if (record.status === 'completed') return this.toSummary(record);
    const nowIso = new Date().toISOString();
    for (const c of record.chunks) {
      if (c.status === 'pending') {
        c.status = 'cancelled';
      }
    }
    record.status = 'cancelled';
    record.updatedAt = nowIso;
    this.saveJob(record);
    return this.toSummary(record);
  }

  retryJob(jobId: string, actorUserId: string, actorScope: OperatorScope): VoucherPrintJobSummary {
    const record = this.copyForUpdate(this.requireAuthorizedRecord(jobId, actorUserId, actorScope));
    const nowIso = new Date().toISOString();
    for (const c of record.chunks) {
      if (c.status === 'failed' || c.status === 'cancelled') {
        c.status = 'pending';
        c.error = null;
      }
    }
    this.recomputeStatus(record, nowIso);
    this.saveJob(record);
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

  private counts(record: VoucherPrintJobRecord) {
    const done = record.format === 'html' ? 'confirmed' : 'rendered';
    const completedChunks = record.chunks.filter((c) => c.status === done).length;
    const failedChunks = record.chunks.filter((c) => c.status === 'failed').length;
    const pendingChunks = record.chunks.filter(
      (c) => c.status !== done && c.status !== 'failed' && c.status !== 'cancelled',
    ).length;
    return { completedChunks, failedChunks, pendingChunks };
  }

  private recomputeStatus(record: VoucherPrintJobRecord, nowIso: string): void {
    const { completedChunks, failedChunks, pendingChunks } = this.counts(record);

    if (completedChunks === record.chunks.length) {
      record.status = 'completed';
    } else if (failedChunks > 0 && pendingChunks === 0) {
      record.status = 'failed';
    } else if (record.chunks.some((c) => c.status !== 'pending')) {
      record.status = 'running';
    } else {
      record.status = 'queued';
    }
    record.updatedAt = nowIso;
  }

  private toSummary(record: VoucherPrintJobRecord): VoucherPrintJobSummary {
    const { snapshotCodes: _omit, stockDigests: _private, ...rest } = record;
    const { completedChunks, failedChunks, pendingChunks } = this.counts(record);
    const progressPercent =
      record.totalChunks > 0 ? Math.floor((completedChunks * 100) / record.totalChunks) : 0;
    return {
      ...rest,
      requiresReview: !record.stockDigests || record.stockDigests.length !== record.chunks.length ||
        ((record.format==='html'||record.format==='pdf') && record.chunks.some(c=>!c.designVersion)),
      chunks: structuredClone(record.chunks),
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
