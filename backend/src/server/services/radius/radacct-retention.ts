import 'server-only';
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
  if (typeof value === 'string' && /^\d{1,20}$/.test(value)) return BigInt(value);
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
type SessionRow = {
  kind: 'session';
  acctuniqueid: string;
  acctsessionid: string;
  acctinputoctets: bigint | null;
  acctoutputoctets: bigint | null;
  acctsessiontime: number | bigint | null;
  acctstoptime: Date | null;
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

/** One consistent snapshot. UNION ALL keeps an archive-only account visible, never
 * multiplies the archive by session count and never hides duplicate identities.
 * Release the connection before validating potentially long session histories. */
export async function readVoucherUsageSnapshot(username: string) {
  // A UNION of INT UNSIGNED and NULL can become a Decimal in MariaDB.
  // Widen both 32-bit durations to signed BIGINT before the union.
  const rows = await prisma.$transaction(
    (tx) => tx.$queryRaw<Array<SessionRow | ArchiveRow>>`
      SELECT 'session' AS kind, acctuniqueid, acctsessionid, acctinputoctets, acctoutputoctets,
             CAST(acctsessiontime AS SIGNED) AS acctsessiontime, acctstoptime,
             NULL AS archived_input_bytes, NULL AS archived_output_bytes,
             NULL AS archived_total_bytes, NULL AS archived_session_time
        FROM radacct WHERE username = ${username}
      UNION ALL
      SELECT 'archive', NULL, NULL, NULL, NULL, NULL, NULL, archived_input_bytes,
             archived_output_bytes, archived_total_bytes, CAST(archived_session_time AS SIGNED)
        FROM radacct_usage_archive WHERE username = ${username}`,
    { isolationLevel: 'RepeatableRead' },
  );
  if (!Array.isArray(rows)) throw new Error('Invalid accounting snapshot');
  const identities = new Set<string>();
  const radacctRows = [];
  let archive: ArchiveRow | undefined;
  let liveDuration = 0;
  for (const row of rows) {
    if (row.kind === 'archive') {
      if (archive) throw new Error('Duplicate usage archive');
      archive = row;
      continue;
    }
    if (row.kind !== 'session') throw new Error('Unexpected accounting row');
    const identity = row.acctuniqueid;
    if (typeof identity !== 'string' || !identity.trim() || identity !== identity.trim() || identities.has(identity)) {
      throw new Error('Invalid or duplicate persisted accounting session identity');
    }
    identities.add(identity);
    // Early Start packets may have null counters. Preserve null until aggregation.
    const { acctinputoctets, acctoutputoctets, acctsessiontime } = row;
    const duration = acctsessiontime === null ? null : readExactDuration(acctsessiontime, 'acctsessiontime');
    liveDuration += duration ?? 0;
    if (!Number.isSafeInteger(liveDuration)) throw new Error('Unsafe accumulated live session duration');
    radacctRows.push({
      acctuniqueid: identity,
      acctsessionid: row.acctsessionid,
      acctstoptime: row.acctstoptime,
      acctsessiontime: duration,
      acctinputoctets: acctinputoctets === null ? null : readExactCounter(acctinputoctets, 'acctinputoctets'),
      acctoutputoctets: acctoutputoctets === null ? null : readExactCounter(acctoutputoctets, 'acctoutputoctets'),
    });
  }
  const archivedUsage = archivedCounters(archive);
  if (!Number.isSafeInteger(liveDuration + archivedUsage.archivedSessionTime)) {
    throw new Error('Unsafe combined accounting duration');
  }
  return { radacctRows, archivedUsage };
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
