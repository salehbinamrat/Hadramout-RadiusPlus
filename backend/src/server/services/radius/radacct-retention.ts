import 'server-only';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/server/db/client';

/**
 * Historical usage reads and suspended destructive retention (radacct)
 * Hadramout RADIUS — P0 Accounting Integrity
 *
 * Historical aggregates are read together with live sessions; no accounting rows are deleted.
 */

export interface RadacctRetentionResult {
  retentionDays: number;
  archivedCount: number;
  deletedCount: number;
  batchesExecuted: number;
  dryRun: boolean;
  skippedReason?: string;
}

export interface ArchivedUserUsage {
  archivedInputBytes: bigint;
  archivedOutputBytes: bigint;
  archivedTotalBytes: bigint;
  archivedSessionTime: number;
}

export function resolveRetentionDays(envValue = process.env.RADACCT_RETENTION_DAYS): number {
  const parsed = Number(envValue);
  if (!Number.isFinite(parsed) || parsed < 30) return 90;
  return Math.min(Math.floor(parsed), 3650);
}

// Database counter validation is shared by authorization and accounting.
// Do not coerce malformed stored values to zero or round unsafe JS numbers.
function readExactCounter(value: bigint | number | string | null, field: string): bigint {
  if (typeof value === 'bigint' && value >= 0n) return value;
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return BigInt(value);
  if (typeof value === 'string' && /^\d{1,40}$/.test(value)) return BigInt(value);
  throw new Error(`Invalid stored accounting counter: ${field}`);
}

function readExactDuration(value: bigint | number | string | null, field: string): number {
  const seconds = readExactCounter(value, field);
  if (seconds > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error(`Unsafe stored accounting duration: ${field}`);
  return Number(seconds);
}

type ArchiveRow = {
  kind: 'archive';
  archived_input_bytes: bigint;
  archived_output_bytes: bigint;
  archived_total_bytes: bigint;
  archived_session_time: number | bigint;
};
type SummaryRow = {
  kind: 'summary';
  session_count: bigint;
  identities: bigint;
  invalid_rows: bigint;
  active_count: bigint;
  input_count: bigint;
  output_count: bigint;
  duration_count: bigint;
  input_bytes: string;
  output_bytes: string;
  duration_seconds: string;
};

function archivedCounters(row?: ArchiveRow): ArchivedUserUsage {
  if (!row) {
    return { archivedInputBytes: 0n, archivedOutputBytes: 0n, archivedTotalBytes: 0n, archivedSessionTime: 0 };
  }
  const archivedInputBytes = readExactCounter(row.archived_input_bytes, 'archived_input_bytes');
  const archivedOutputBytes = readExactCounter(row.archived_output_bytes, 'archived_output_bytes');
  const archivedTotalBytes = readExactCounter(row.archived_total_bytes, 'archived_total_bytes');
  if (archivedInputBytes + archivedOutputBytes !== archivedTotalBytes) {
    throw new Error('Archived accounting totals do not reconcile');
  }
  const archivedSessionTime = readExactDuration(row.archived_session_time, 'archived_session_time');
  return { archivedInputBytes, archivedOutputBytes, archivedTotalBytes, archivedSessionTime };
}

/**
 * radacct has a unique, persisted high-water mark per session. Aggregate only
 * these rows, never raw packets. SUM returns DECIMAL; transport sums as decimal
 * strings to avoid rounding or overflowing BIGINT. Preserve missing readings.
 */
export async function readVoucherUsageWithin(tx: Pick<Prisma.TransactionClient, '$queryRaw'>, username: string) {
  const rows = await tx.$queryRaw<Array<SummaryRow | ArchiveRow>>`
    SELECT 'summary' AS kind, COUNT(*) AS session_count, COUNT(DISTINCT acctuniqueid) AS identities,
           COUNT(CASE WHEN acctuniqueid = '' OR acctuniqueid REGEXP '^[[:space:]]|[[:space:]]$'
                     OR acctinputoctets < 0 OR acctoutputoctets < 0 OR acctsessiontime < 0
                     THEN 1 END) AS invalid_rows,
           COUNT(*) - COUNT(acctstoptime) AS active_count,
           COUNT(acctinputoctets) AS input_count, COUNT(acctoutputoctets) AS output_count,
           COUNT(acctsessiontime) AS duration_count,
           CAST(COALESCE(SUM(acctinputoctets),0) AS CHAR) AS input_bytes,
           CAST(COALESCE(SUM(acctoutputoctets),0) AS CHAR) AS output_bytes,
           CAST(COALESCE(SUM(acctsessiontime),0) AS CHAR) AS duration_seconds,
           NULL AS archived_input_bytes, NULL AS archived_output_bytes,
           NULL AS archived_total_bytes, NULL AS archived_session_time
      FROM radacct WHERE username = ${username}
    UNION ALL
    SELECT 'archive', NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,
           archived_input_bytes, archived_output_bytes, archived_total_bytes, CAST(archived_session_time AS SIGNED)
      FROM radacct_usage_archive WHERE username = ${username}`;
  let summary: SummaryRow | undefined;
  let archive: ArchiveRow | undefined;
  for (const row of rows) {
    if (row.kind === 'archive' && !archive) archive = row;
    else if (row.kind === 'summary' && !summary) summary = row;
    else throw new Error('Unexpected or duplicate accounting row');
  }
  if (!summary) throw new Error('Missing accounting summary');
  const sessionCount = readExactDuration(summary.session_count, 'session_count');
  if (readExactDuration(summary.identities, 'identities') !== sessionCount ||
      readExactDuration(summary.invalid_rows, 'invalid_rows') !== 0) {
    throw new Error('Invalid accounting counter or session identity');
  }
  const count = (n: bigint, field: string) => {
    const value = readExactDuration(n, field);
    if (value > sessionCount) throw new Error('Invalid accounting count');
    return value;
  };
  const activeSessionCount = count(summary.active_count, 'active_count');
  const inputCount = count(summary.input_count, 'input_count');
  const outputCount = count(summary.output_count, 'output_count');
  const durationCount = count(summary.duration_count, 'duration_count');
  const totalInputBytes = readExactCounter(summary.input_bytes, 'input_bytes');
  const totalOutputBytes = readExactCounter(summary.output_bytes, 'output_bytes');
  const totalSessionTimeSeconds = readExactDuration(summary.duration_seconds, 'duration_seconds');
  const archivedUsage = archivedCounters(archive);
  if (!Number.isSafeInteger(totalSessionTimeSeconds + archivedUsage.archivedSessionTime)) {
    throw new Error('Unsafe combined accounting duration');
  }
  return {
    sessionCount, activeSessionCount, inputCount, outputCount, durationCount,
    hasArchive: !!archive, archivedUsage,
    liveUsage: { totalInputBytes, totalOutputBytes, totalBytes: totalInputBytes + totalOutputBytes, totalSessionTimeSeconds },
  };
}

export function readVoucherUsageSnapshot(username: string) {
  return prisma.$transaction(tx => readVoucherUsageWithin(tx, username), { isolationLevel: 'RepeatableRead' });
}

/**
 * Destructive retention is suspended until a per-session archive and replay-safe
 * FreeRADIUS integration have been qualified. Existing aggregates remain readable.
 */
export async function pruneClosedRadacctHistory(options?: {
  retentionDays?: number; batchSize?: number; maxBatches?: number; dryRun?: boolean;
}): Promise<RadacctRetentionResult> {
  const retentionDays = options?.retentionDays ?? resolveRetentionDays();
  const dryRun = options?.dryRun ?? false;
  return { retentionDays, archivedCount: 0, deletedCount: 0, batchesExecuted: 0, dryRun,
    skippedReason: 'RETENTION_SUSPENDED_PENDING_REPLAY_SAFE_ARCHIVE' };
}
