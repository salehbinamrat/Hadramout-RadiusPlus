import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export type NotificationChannel = 'whatsapp' | 'telegram' | 'email' | 'push';

export interface NotificationJob<TPayload = Record<string, unknown>> {
  id: string;
  channel: NotificationChannel;
  recipient: string;
  payload: TPayload;
  /** Optional deduplication key (e.g. `invoice:123:reminder:-3`) to prevent duplicate alerts */
  dedupeKey?: string;
  maxAttempts?: number;
}

export interface DeadLetterEntry<TPayload = Record<string, unknown>> {
  job: NotificationJob<TPayload>;
  attempts: number;
  lastError: string;
  failedAt: number;
}

export interface DeliveryQueueMetrics {
  enqueued: number;
  sent: number;
  retried: number;
  deadLettered: number;
  deduplicated: number;
  pending: number;
  deadLetterCount: number;
}

export interface DeliveryQueueOptions {
  baseDelayMs?: number;
  maxDelayMs?: number;
  defaultMaxAttempts?: number;
  dedupeTtlMs?: number;
  maxDeadLetterSize?: number;
  /** Optional JSON snapshot path for crash/restart durability without duplicate sends */
  storageFilePath?: string;
  now?: () => number;
}

interface InternalTask<TPayload> {
  job: NotificationJob<TPayload>;
  attempts: number;
  maxAttempts: number;
  nextAttemptAt: number;
}

interface PersistedQueueState<TPayload> {
  version: 1;
  queue: InternalTask<TPayload>[];
  deadLetters: DeadLetterEntry<TPayload>[];
  seenKeys: [string, number][];
  metrics: {
    enqueued: number;
    sent: number;
    retried: number;
    deadLettered: number;
    deduplicated: number;
  };
}

export function computeBackoffMs(
  attempt: number,
  baseDelayMs = 1000,
  maxDelayMs = 60_000,
): number {
  const exp = Math.max(0, attempt - 1);
  return Math.min(maxDelayMs, baseDelayMs * Math.pow(2, exp));
}

/**
 * Bounded notification delivery queue with idempotency deduplication,
 * exponential backoff retries, dead-letter queue (DLQ), and optional
 * atomic disk persistence so pending jobs & dedupe keys survive restarts.
 */
export class ResilientDeliveryQueue<TPayload = Record<string, unknown>> {
  private readonly queue: InternalTask<TPayload>[] = [];
  private readonly deadLetters: DeadLetterEntry<TPayload>[] = [];
  private readonly seenKeys = new Map<string, number>();
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly defaultMaxAttempts: number;
  private readonly dedupeTtlMs: number;
  private readonly maxDeadLetterSize: number;
  private readonly storageFilePath?: string;
  private readonly now: () => number;

  private metrics = {
    enqueued: 0,
    sent: 0,
    retried: 0,
    deadLettered: 0,
    deduplicated: 0,
  };

  constructor(options: DeliveryQueueOptions = {}) {
    this.baseDelayMs = options.baseDelayMs ?? 1000;
    this.maxDelayMs = options.maxDelayMs ?? 60_000;
    this.defaultMaxAttempts = options.defaultMaxAttempts ?? 3;
    this.dedupeTtlMs = options.dedupeTtlMs ?? 6 * 60 * 60 * 1000; // 6 hours
    this.maxDeadLetterSize = options.maxDeadLetterSize ?? 500;
    this.storageFilePath = options.storageFilePath;
    this.now = options.now ?? (() => Date.now());
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    if (!this.storageFilePath || !existsSync(this.storageFilePath)) return;
    try {
      const raw = readFileSync(this.storageFilePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedQueueState<TPayload>>;
      if (parsed.version !== 1) return;
      if (Array.isArray(parsed.queue)) {
        this.queue.push(...parsed.queue);
      }
      if (Array.isArray(parsed.deadLetters)) {
        this.deadLetters.push(...parsed.deadLetters.slice(-this.maxDeadLetterSize));
      }
      if (Array.isArray(parsed.seenKeys)) {
        const t = this.now();
        for (const [k, exp] of parsed.seenKeys) {
          if (typeof k === 'string' && typeof exp === 'number' && exp > t) {
            this.seenKeys.set(k, exp);
          }
        }
      }
      if (parsed.metrics) {
        this.metrics = {
          enqueued: Number(parsed.metrics.enqueued) || 0,
          sent: Number(parsed.metrics.sent) || 0,
          retried: Number(parsed.metrics.retried) || 0,
          deadLettered: Number(parsed.metrics.deadLettered) || 0,
          deduplicated: Number(parsed.metrics.deduplicated) || 0,
        };
      }
    } catch {
      // Corrupt or unreadable state file: start cleanly without crashing notification callers
    }
  }

  private persistToDisk(): void {
    if (!this.storageFilePath) return;
    try {
      const dir = path.dirname(this.storageFilePath);
      if (!existsSync(dir)) {
        mkdirSync(dir, { recursive: true });
      }
      const snapshot: PersistedQueueState<TPayload> = {
        version: 1,
        queue: this.queue,
        deadLetters: this.deadLetters,
        seenKeys: [...this.seenKeys.entries()],
        metrics: this.metrics,
      };
      const tmp = `${this.storageFilePath}.tmp.${process.pid}`;
      writeFileSync(tmp, JSON.stringify(snapshot), 'utf8');
      renameSync(tmp, this.storageFilePath);
    } catch {
      // Do not crash live request path if disk is read-only; in-memory queue still operates
    }
  }

  private pruneDedupeKeys(currentTime: number): void {
    for (const [key, expiresAt] of this.seenKeys.entries()) {
      if (expiresAt <= currentTime) {
        this.seenKeys.delete(key);
      }
    }
  }

  enqueue(job: NotificationJob<TPayload>): boolean {
    const t = this.now();
    this.pruneDedupeKeys(t);

    if (job.dedupeKey) {
      const existingExpiry = this.seenKeys.get(job.dedupeKey);
      if (existingExpiry !== undefined && existingExpiry > t) {
        this.metrics.deduplicated += 1;
        this.persistToDisk();
        return false;
      }
      this.seenKeys.set(job.dedupeKey, t + this.dedupeTtlMs);
    }

    this.queue.push({
      job,
      attempts: 0,
      maxAttempts: Math.max(1, job.maxAttempts ?? this.defaultMaxAttempts),
      nextAttemptAt: t,
    });
    this.metrics.enqueued += 1;
    this.persistToDisk();
    return true;
  }

  /**
   * Processes all jobs due at `this.now()`. Failed jobs are rescheduled with exponential backoff
   * until `maxAttempts` is reached, after which they are moved to the dead-letter queue.
   */
  async processDue(
    dispatcher: (job: NotificationJob<TPayload>) => Promise<void>,
  ): Promise<{ processed: number; succeeded: number; failed: number }> {
    const t = this.now();
    const due: InternalTask<TPayload>[] = [];
    const remaining: InternalTask<TPayload>[] = [];

    for (const task of this.queue) {
      if (task.nextAttemptAt <= t) {
        due.push(task);
      } else {
        remaining.push(task);
      }
    }

    this.queue.length = 0;
    this.queue.push(...remaining);

    let succeeded = 0;
    let failed = 0;

    for (const task of due) {
      task.attempts += 1;
      try {
        await dispatcher(task.job);
        this.metrics.sent += 1;
        succeeded += 1;
      } catch (err) {
        failed += 1;
        const message = err instanceof Error ? err.message : String(err);
        if (task.attempts < task.maxAttempts) {
          task.nextAttemptAt = this.now() + computeBackoffMs(task.attempts, this.baseDelayMs, this.maxDelayMs);
          this.queue.push(task);
          this.metrics.retried += 1;
        } else {
          this.deadLetters.push({
            job: task.job,
            attempts: task.attempts,
            lastError: message,
            failedAt: this.now(),
          });
          if (this.deadLetters.length > this.maxDeadLetterSize) {
            this.deadLetters.shift();
          }
          this.metrics.deadLettered += 1;
        }
      }
    }

    if (due.length > 0) {
      this.persistToDisk();
    }

    return { processed: due.length, succeeded, failed };
  }

  getDeadLetters(): readonly DeadLetterEntry<TPayload>[] {
    return this.deadLetters;
  }

  getMetrics(): DeliveryQueueMetrics {
    return {
      ...this.metrics,
      pending: this.queue.length,
      deadLetterCount: this.deadLetters.length,
    };
  }
}

let sharedPersistentQueue: ResilientDeliveryQueue<Record<string, unknown>> | null = null;

/**
 * Returns the process-wide persistent notification delivery queue backed by local storage.
 */
export function getPersistentNotificationQueue(
  storageFilePath = process.env.NOTIFICATION_QUEUE_FILE ||
    path.join(process.cwd(), 'data', 'delivery-queue', 'notifications-queue.json'),
): ResilientDeliveryQueue<Record<string, unknown>> {
  if (!sharedPersistentQueue) {
    sharedPersistentQueue = new ResilientDeliveryQueue<Record<string, unknown>>({
      storageFilePath,
    });
  }
  return sharedPersistentQueue;
}
