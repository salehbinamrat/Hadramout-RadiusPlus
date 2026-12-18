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
  if (typeof value === 'string' && /^\d{1,20}$/.test(value)) return BigInt(value);
  throw new Error(`Invalid stored accounting counter: ${field}`);
}

function readExactDuration(value: bigint | number | string | null, field: string): number {
  const seconds = readExactCounter(value, field);
  if (seconds > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error(`Unsafe stored accounting duration: ${field}`);
  return Number(seconds);
}

/**
 * Fetch persistent archived cumulative usage for a given username.
 * A missing table or failed query is an error, never zero usage.
 */
export async function getArchivedUsageForUser(username: string, db: Prisma.TransactionClient): Promise<ArchivedUserUsage> {
    const rows = await db.$queryRawUnsafe<
      Array<{
        archived_input_bytes: bigint | number | string | null;
        archived_output_bytes: bigint | number | string | null;
        archived_total_bytes: bigint | number | string | null;
        archived_session_time: number | string | null;
      }>
    >(
      `SELECT archived_input_bytes, archived_output_bytes, archived_total_bytes, archived_session_time
       FROM radacct_usage_archive
       WHERE username = ?
       LIMIT 1`,
      username,
    );

    if (!Array.isArray(rows) || rows.length > 1) throw new Error('Invalid archive query result');
    if (rows.length === 0) {
      return {
        archivedInputBytes: 0n,
        archivedOutputBytes: 0n,
        archivedTotalBytes: 0n,
        archivedSessionTime: 0,
      };
    }

    const r = rows[0];
    const archivedInputBytes = readExactCounter(r.archived_input_bytes, 'archived_input_bytes');
    const archivedOutputBytes = readExactCounter(r.archived_output_bytes, 'archived_output_bytes');
    const archivedTotalBytes = readExactCounter(r.archived_total_bytes, 'archived_total_bytes');
    if (archivedInputBytes + archivedOutputBytes !== archivedTotalBytes) {
      throw new Error('Archived accounting totals do not reconcile');
    }
    const archivedSessionTime = readExactDuration(r.archived_session_time, 'archived_session_time');
    return { archivedInputBytes, archivedOutputBytes, archivedTotalBytes, archivedSessionTime };

}

/** One consistent snapshot: archive and live rows cannot straddle a retention commit. */
export async function readVoucherUsageSnapshot(username: string) {
  return prisma.$transaction(async (tx) => {
    const radacctRows = await tx.radacct.findMany({
      where: { username },
      select: { acctuniqueid: true, acctsessionid: true, acctinputoctets: true,
        acctoutputoctets: true, acctsessiontime: true, acctstoptime: true },
    });
    // acctuniqueid is a unique, non-null column in Prisma and FreeRADIUS SQL.
    // A blank identity must not fall back to acctsessionid (not globally unique).
    const identities = new Set<string>();
    let liveDuration = 0;
    for (const row of radacctRows) {
      const identity = row.acctuniqueid;
      if (typeof identity !== 'string' || !identity.trim() || identity !== identity.trim() || identities.has(identity)) {
        throw new Error('Invalid or duplicate persisted accounting session identity');
      }
      identities.add(identity);
      // Null live counters are allowed by the existing SQL schema for early packets.
      readExactCounter(row.acctinputoctets ?? 0n, 'acctinputoctets');
      readExactCounter(row.acctoutputoctets ?? 0n, 'acctoutputoctets');
      liveDuration += readExactDuration(row.acctsessiontime ?? 0, 'acctsessiontime');
      if (!Number.isSafeInteger(liveDuration)) throw new Error('Unsafe accumulated live session duration');
    }
    const archivedUsage = await getArchivedUsageForUser(username, tx);
    if (!Number.isSafeInteger(liveDuration + archivedUsage.archivedSessionTime)) {
      throw new Error('Unsafe combined accounting duration');
    }
    return { radacctRows, archivedUsage };
  }, { isolationLevel: 'RepeatableRead' });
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
