export type HealthSeverity = 'healthy' | 'degraded' | 'critical' | 'unreachable';

export interface NodeProbeSample {
  id: string;
  name: string;
  reachable: boolean;
  latencyMs: number | null;
  packetLossPct: number | null;
}

export interface HealthThresholds {
  degradedLatencyMs?: number;
  criticalLatencyMs?: number;
  degradedPacketLossPct?: number;
  criticalPacketLossPct?: number;
}

export interface NodeHealthReport {
  id: string;
  name: string;
  severity: HealthSeverity;
  reasons: string[];
}

export function evaluateNodeHealth(
  sample: NodeProbeSample,
  thresholds: HealthThresholds = {},
): NodeHealthReport {
  const degradedLatencyMs = thresholds.degradedLatencyMs ?? 120;
  const criticalLatencyMs = thresholds.criticalLatencyMs ?? 300;
  const degradedPacketLossPct = thresholds.degradedPacketLossPct ?? 5;
  const criticalPacketLossPct = thresholds.criticalPacketLossPct ?? 20;

  const reasons: string[] = [];

  if (!sample.reachable || sample.packetLossPct !== null && sample.packetLossPct >= 100) {
    return {
      id: sample.id,
      name: sample.name,
      severity: 'unreachable',
      reasons: ['الجهاز غير قابل للوصول (فقدان كامل للاتصال).'],
    };
  }

  let severity: HealthSeverity = 'healthy';

  if (sample.packetLossPct !== null && sample.packetLossPct >= criticalPacketLossPct) {
    severity = 'critical';
    reasons.push(`نسبة فقدان الحزم مرتفعة جدًا (${sample.packetLossPct}%).`);
  } else if (sample.packetLossPct !== null && sample.packetLossPct >= degradedPacketLossPct) {
    severity = 'degraded';
    reasons.push(`نسبة فقدان الحزم متوسطة (${sample.packetLossPct}%).`);
  }

  if (sample.latencyMs !== null && Number.isFinite(sample.latencyMs)) {
    if (sample.latencyMs >= criticalLatencyMs) {
      severity = 'critical';
      reasons.push(`زمن الاستجابة مرتفع جدًا (${Math.round(sample.latencyMs)} ms).`);
    } else if (sample.latencyMs >= degradedLatencyMs) {
      if (severity === 'healthy') severity = 'degraded';
      reasons.push(`زمن الاستجابة مرتفع (${Math.round(sample.latencyMs)} ms).`);
    }
  }

  return { id: sample.id, name: sample.name, severity, reasons };
}

/**
 * Runs async probes across many MikroTik NAS / Starlink targets with strict bounded concurrency
 * so monitoring never overwhelms the event loop or router APIs.
 */
export async function runBoundedConcurrency<TItem, TResult>(
  items: readonly TItem[],
  concurrency: number,
  worker: (item: TItem, index: number) => Promise<TResult>,
): Promise<TResult[]> {
  const limit = Math.max(1, Math.floor(concurrency));
  const results = new Array<TResult>(items.length);
  let cursor = 0;

  async function next(): Promise<void> {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => next());
  await Promise.all(workers);
  return results;
}

/**
 * Suppresses duplicate alert storms for flapping routers/links while immediately emitting
 * recovery alerts once a node returns to `healthy`.
 */
export class AlertCooldownTracker {
  private readonly lastAlertAt = new Map<string, { severity: HealthSeverity; timestamp: number }>();
  private readonly cooldownMs: number;
  private readonly now: () => number;

  constructor(cooldownMs = 10 * 60 * 1000, now: () => number = () => Date.now()) {
    this.cooldownMs = cooldownMs;
    this.now = now;
  }

  shouldNotify(nodeId: string, severity: HealthSeverity): 'alert' | 'recovery' | 'suppress' {
    const prev = this.lastAlertAt.get(nodeId);
    const t = this.now();

    if (severity === 'healthy') {
      if (prev && prev.severity !== 'healthy') {
        this.lastAlertAt.delete(nodeId);
        return 'recovery';
      }
      return 'suppress';
    }

    // Escalate immediately if severity worsens (e.g. degraded -> unreachable)
    const rank: Record<HealthSeverity, number> = {
      healthy: 0,
      degraded: 1,
      critical: 2,
      unreachable: 3,
    };

    if (!prev || rank[severity] > rank[prev.severity] || t - prev.timestamp >= this.cooldownMs) {
      this.lastAlertAt.set(nodeId, { severity, timestamp: t });
      return 'alert';
    }

    return 'suppress';
  }
}
