/**
 * Workload Bulkhead & Per-Network Fairness Guard — Hadramout RADIUS
 *
 * Protects subscriber authentication and RADIUS accounting priority by isolating
 * heavy administrative workloads (bulk voucher generation, large HTML print
 * assembly, report exports, database backups) into bounded concurrency lanes.
 *
 * Enforces two invariants:
 *   1. Global bulkhead cap per lane so heavy jobs never saturate CPU/RAM/DB.
 *   2. Per-scope (router/network/owner) fairness cap so a single tenant or
 *      network can never monopolize server capacity.
 */

export type WorkloadLane =
  | 'voucher_bulk'
  | 'voucher_print'
  | 'report_export'
  | 'db_backup';

export interface LanePolicy {
  maxGlobal: number;
  maxPerScope: number;
  retryAfterSeconds: number;
  labelAr: string;
}

export const WORKLOAD_POLICIES: Record<WorkloadLane, LanePolicy> = {
  voucher_bulk: {
    maxGlobal: 2,
    maxPerScope: 1,
    retryAfterSeconds: 5,
    labelAr: 'توليد الكروت الجماعي',
  },
  voucher_print: {
    maxGlobal: 3,
    maxPerScope: 1,
    retryAfterSeconds: 3,
    labelAr: 'طباعة الكروت',
  },
  report_export: {
    maxGlobal: 3,
    maxPerScope: 1,
    retryAfterSeconds: 4,
    labelAr: 'تصدير التقارير',
  },
  db_backup: {
    maxGlobal: 1,
    maxPerScope: 1,
    retryAfterSeconds: 15,
    labelAr: 'النسخ الاحتياطي لقاعدة البيانات',
  },
};

interface LaneState {
  activeGlobal: number;
  activeByScope: Map<string, number>;
  completed: number;
  rejectedGlobal: number;
  rejectedScope: number;
}

export interface AcquireResult {
  acquired: boolean;
  reason?: 'global_limit' | 'scope_limit';
  retryAfterSeconds?: number;
  messageAr?: string;
  release?: () => void;
}

export interface LaneTelemetry {
  lane: WorkloadLane;
  labelAr: string;
  activeGlobal: number;
  maxGlobal: number;
  maxPerScope: number;
  activeScopes: number;
  completed: number;
  rejectedGlobal: number;
  rejectedScope: number;
}

export class WorkloadGuard {
  private readonly policies: Record<WorkloadLane, LanePolicy>;
  private readonly states: Record<WorkloadLane, LaneState>;

  constructor(policies: Record<WorkloadLane, LanePolicy> = WORKLOAD_POLICIES) {
    this.policies = policies;
    this.states = {
      voucher_bulk: this.createEmptyState(),
      voucher_print: this.createEmptyState(),
      report_export: this.createEmptyState(),
      db_backup: this.createEmptyState(),
    };
  }

  private createEmptyState(): LaneState {
    return {
      activeGlobal: 0,
      activeByScope: new Map(),
      completed: 0,
      rejectedGlobal: 0,
      rejectedScope: 0,
    };
  }

  acquire(lane: WorkloadLane, scopeKey = 'global'): AcquireResult {
    const policy = this.policies[lane];
    const state = this.states[lane];
    const normalizedScope = (scopeKey || 'global').trim() || 'global';

    const currentScopeCount = state.activeByScope.get(normalizedScope) ?? 0;
    if (currentScopeCount >= policy.maxPerScope) {
      state.rejectedScope += 1;
      return {
        acquired: false,
        reason: 'scope_limit',
        retryAfterSeconds: policy.retryAfterSeconds,
        messageAr: `توجد عملية ${policy.labelAr} قيد التنفيذ حاليًا لنفس الشبكة أو الحساب؛ يرجى الانتظار بضع ثوانٍ ثم المحاولة مجددًا لحماية استقرار خدمات المشتركين.`,
      };
    }

    if (state.activeGlobal >= policy.maxGlobal) {
      state.rejectedGlobal += 1;
      return {
        acquired: false,
        reason: 'global_limit',
        retryAfterSeconds: policy.retryAfterSeconds,
        messageAr: `الخادم يعالج الحد الأقصى المتزامن لعمليات ${policy.labelAr} حاليًا حفاظًا على أولوية مصادقة RADIUS؛ يرجى المحاولة بعد ${policy.retryAfterSeconds} ثوانٍ.`,
      };
    }

    state.activeGlobal += 1;
    state.activeByScope.set(normalizedScope, currentScopeCount + 1);

    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      state.activeGlobal = Math.max(0, state.activeGlobal - 1);
      const prev = state.activeByScope.get(normalizedScope) ?? 1;
      if (prev <= 1) {
        state.activeByScope.delete(normalizedScope);
      } else {
        state.activeByScope.set(normalizedScope, prev - 1);
      }
      state.completed += 1;
    };

    return { acquired: true, release };
  }

  getTelemetry(): LaneTelemetry[] {
    return (Object.keys(this.policies) as WorkloadLane[]).map((lane) => {
      const policy = this.policies[lane];
      const state = this.states[lane];
      return {
        lane,
        labelAr: policy.labelAr,
        activeGlobal: state.activeGlobal,
        maxGlobal: policy.maxGlobal,
        maxPerScope: policy.maxPerScope,
        activeScopes: state.activeByScope.size,
        completed: state.completed,
        rejectedGlobal: state.rejectedGlobal,
        rejectedScope: state.rejectedScope,
      };
    });
  }
}

const globalForWorkload = globalThis as unknown as {
  __hadramoutWorkloadGuard?: WorkloadGuard;
};

export const workloadGuard =
  globalForWorkload.__hadramoutWorkloadGuard ?? new WorkloadGuard();

if (!globalForWorkload.__hadramoutWorkloadGuard) {
  globalForWorkload.__hadramoutWorkloadGuard = workloadGuard;
}

export interface DistributedCounterClient {
  incr(key: string): Promise<number>;
  decr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<number>;
}

/**
 * Multi-process bulkhead acquisition backed by Redis when available,
 * transparently falling back to the local in-memory WorkloadGuard.
 */
export async function acquireDistributedWorkload(
  lane: WorkloadLane,
  scopeKey: string,
  redisClient: DistributedCounterClient | null,
  ttlSeconds = 300,
): Promise<AcquireResult> {
  if (!redisClient) {
    return workloadGuard.acquire(lane, scopeKey);
  }
  const policy = WORKLOAD_POLICIES[lane];
  const normalizedScope = (scopeKey || 'global').trim() || 'global';
  const globalKey = `hr:wg:${lane}:global`;
  const scopeRedisKey = `hr:wg:${lane}:scope:${normalizedScope}`;
  try {
    const [globalCount, scopeCount] = await Promise.all([
      redisClient.incr(globalKey),
      redisClient.incr(scopeRedisKey),
    ]);
    await Promise.all([
      redisClient.expire(globalKey, ttlSeconds),
      redisClient.expire(scopeRedisKey, ttlSeconds),
    ]);

    if (globalCount > policy.maxGlobal || scopeCount > policy.maxPerScope) {
      await Promise.all([
        redisClient.decr(globalKey).catch(() => {}),
        redisClient.decr(scopeRedisKey).catch(() => {}),
      ]);
      const isGlobalCap = globalCount > policy.maxGlobal;
      return {
        acquired: false,
        reason: isGlobalCap ? 'global_limit' : 'scope_limit',
        retryAfterSeconds: policy.retryAfterSeconds,
        messageAr: isGlobalCap
          ? `النظام مشغول حاليًا بعمليات (${policy.labelAr}) حفاظًا على استقرار RADIUS؛ يرجى المحاولة بعد ${policy.retryAfterSeconds} ثانية.`
          : `توجد عملية (${policy.labelAr}) قيد التنفيذ بالفعل لهذه الشبكة؛ يرجى الانتظار ${policy.retryAfterSeconds} ثانية.`,
      };
    }

    let released = false;
    return {
      acquired: true,
      release: () => {
        if (released) return;
        released = true;
        void Promise.all([
          redisClient.decr(globalKey).catch(() => {}),
          redisClient.decr(scopeRedisKey).catch(() => {}),
        ]);
      },
    };
  } catch {
    return workloadGuard.acquire(lane, scopeKey);
  }
}
