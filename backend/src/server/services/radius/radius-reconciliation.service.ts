import { reconcileDelayedAccountingPackets } from './accounting-recovery';
export { reconcileDelayedAccountingPackets };
import 'server-only';
import { effectiveSubscriptionAccess, subscriptionAccess } from './access-policy';
import { prisma } from '@/server/db/client';

/**
 * RADIUS Reconciliation Service
 *
 * Compares SalfaNet DB (pppoeUser) vs FreeRADIUS DB (radcheck/radusergroup/radreply)
 * and reports drift:
 *   - missing in RADIUS (user exists in SalfaNet but not in RADIUS)
 *   - stale in RADIUS (entry exists in RADIUS but user deleted/inactive in SalfaNet)
 *   - mismatch password
 *   - mismatch profile/group
 *   - mismatch IP
 *
 * Does NOT auto-repair. Returns a report for admin review.
 * Admin can trigger repair via the sync-all-radius endpoint.
 */

export interface ReconciliationReport {
  totalSalfaNetUsers: number;
  totalRadiusUsers: number;
  missingInRadius: Array<{
    pppoeUserId: string;
    username: string;
    reason: string;
  }>;
  staleInRadius: Array<{
    nasIdentifier: string | null;
    sourceId: number;
    tables: string[]; // radcheck, radusergroup, radreply
    category: 'known_stale' | 'unknown' | 'delete_queued';
    hasDeleteQueueEntry: boolean;
  }>;
  mismatchPassword: Array<{
    pppoeUserId: string;
    username: string;
  }>;
  mismatchProfile: Array<{
    pppoeUserId: string;
    username: string;
    expectedGroup: string;
    actualGroup: string | null;
  }>;
  mismatchIp: Array<{
    pppoeUserId: string;
    username: string;
    expectedIp: string;
    actualIp: string | null;
  }>;
  summary: {
    totalIssues: number;
    criticalCount: number; // missing + mismatch password
    warningCount: number; // mismatch profile/ip + stale
    knownStaleCount: number;
    unknownStaleCount: number;
    deleteQueuedCount: number;
  };
  accountingRecovery?: {
    sampledRows: number;
    deduplicatedSessions: number;
    duplicatePacketsDropped: number;
  };
}

/**
 * Run a full reconciliation between SalfaNet DB and FreeRADIUS DB.
 * Reads in batches to avoid memory issues with large datasets.
 * Uses cursor pagination to avoid loading entire RADIUS tables into memory.
 */
export async function runReconciliation(batchSize = 500): Promise<ReconciliationReport> {
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 5000) throw Error('Invalid batch size');
  const now = new Date();
  // The same login can occur on several NAS or in the separate voucher pool.
  // Never let the last observed row for another NAS stand in for this account.
  const key = (username: string, nas: string | null) => JSON.stringify([username, nas]);
  type Identity = { username: string; nas_identifier: string | null; id: number };
  const radiusTablePresence = new Map<string, Identity & { tables: Set<string> }>();
  const remember = (row: Identity, table: string) => {
    const id = key(row.username, row.nas_identifier);
    const entry = radiusTablePresence.get(id) ?? {
      username: row.username, nas_identifier: row.nas_identifier, id: row.id, tables: new Set<string>(),
    };
    entry.tables.add(table);
    radiusTablePresence.set(id, entry);
    return id;
  };
  const radiusPasswords = new Map<string, string>();
  const radiusGroups = new Map<string, string[]>();
  const radiusIps = new Map<string, string>();

  // Read radcheck in batches
  let radcheckCursor: number | undefined;
  do {
    const batch = await prisma.radcheck.findMany({
        take: batchSize,
        ...(radcheckCursor ? { skip: 1, cursor: { id: radcheckCursor } } : {}),
        orderBy: { id: 'asc' },
        select: { id: true, username: true, value: true, attribute: true, nas_identifier: true },
      });
    for (const rc of batch) {
      if (rc.attribute !== 'Cleartext-Password') continue;
      radiusPasswords.set(remember(rc, 'radcheck'), rc.value);
    }
    radcheckCursor = batch.length > 0 ? batch[batch.length - 1].id : undefined;
  } while (radcheckCursor);

  // Read radusergroup in batches
  let radusergroupCursor: number | undefined;
  do {
    const batch = await prisma.radusergroup.findMany({
        take: batchSize,
        ...(radusergroupCursor ? { skip: 1, cursor: { id: radusergroupCursor } } : {}),
        orderBy: { id: 'asc' },
        select: { id: true, username: true, groupname: true, nas_identifier: true },
      });
    for (const rug of batch) {
      const id = remember(rug, 'radusergroup');
      const groups = radiusGroups.get(id) ?? [];
      groups.push(rug.groupname);
      radiusGroups.set(id, groups);
    }
    radusergroupCursor = batch.length > 0 ? batch[batch.length - 1].id : undefined;
  } while (radusergroupCursor);

  // Read radreply in batches
  let radreplyCursor: number | undefined;
  do {
    const batch = await prisma.radreply.findMany({
        take: batchSize,
        ...(radreplyCursor ? { skip: 1, cursor: { id: radreplyCursor } } : {}),
        orderBy: { id: 'asc' },
        select: { id: true, username: true, value: true, attribute: true, nas_identifier: true },
      });
    for (const rr of batch) {
      if (rr.attribute !== 'Framed-IP-Address') continue;
      radiusIps.set(remember(rr, 'radreply'), rr.value);
    }
    radreplyCursor = batch.length > 0 ? batch[batch.length - 1].id : undefined;
  } while (radreplyCursor);

  // Find missing in RADIUS (user exists in SalfaNet but not in RADIUS)
  const missingInRadius: ReconciliationReport['missingInRadius'] = [];
  const mismatchPassword: ReconciliationReport['mismatchPassword'] = [];
  const mismatchProfile: ReconciliationReport['mismatchProfile'] = [];
  const mismatchIp: ReconciliationReport['mismatchIp'] = [];

  let totalSalfaNetUsers = 0;
  const totalRadiusUsers = radiusTablePresence.size;
  let userCursor: string | undefined;
  do {
    const batch = await prisma.pppoeUser.findMany({
      take: batchSize,
      ...(userCursor ? { skip: 1, cursor: { id: userCursor } } : {}),
      orderBy: { id: 'asc' },
      where: {
        OR: [{ approvalStatus: null }, { approvalStatus: 'approved' }],
        connectionType: 'PPPOE', routerId: { not: null }, router: { isActive: true, authMode: 'radius' },
      },
      select: {
        id: true, username: true, password: true, ipAddress: true, routerId: true, status: true,
        expiredAt: true, autoIsolationEnabled: true, profile: { select: { groupName: true } },
        paymentPromises: { where: { status: 'active', promiseDate: { gt: now } }, select: { id: true }, take: 1 },
      },
    });
    totalSalfaNetUsers += batch.length;
    for (const user of batch) {
      // Avoid a promise lookup for every expired subscriber in a large reconciliation.
      const access = user.paymentPromises?.length
        ? await effectiveSubscriptionAccess(prisma, user, now)
        : subscriptionAccess(user, now);
      // Inactive users must have no password. Any remaining entry will appear
      // in the stale list below, never as a proposed password restoration.
      if (access === 'reject') continue;
      const id = key(user.username, user.routerId);
      const identity = { pppoeUserId: user.id, username: user.username };
      if (!radiusTablePresence.delete(id)) {
        missingInRadius.push({ ...identity, reason: 'Missing RADIUS entries on the assigned NAS' });
        continue;
      }
      if (radiusPasswords.get(id) !== user.password) mismatchPassword.push(identity);
      const expectedGroup = access === 'isolation' ? 'isolir' : user.profile?.groupName;
      const groups = radiusGroups.get(id) ?? [];
      if (!expectedGroup || groups.length !== 1 || groups[0] !== expectedGroup) {
        mismatchProfile.push({ ...identity, expectedGroup: expectedGroup ?? '',
          actualGroup: groups.find(group => group !== expectedGroup) ?? groups[0] ?? null });
      }
      const expectedIp = access === 'ordinary' ? user.ipAddress || null : null;
      const actualIp = radiusIps.get(id) ?? null;
      if (actualIp !== expectedIp) mismatchIp.push({ ...identity, expectedIp: expectedIp ?? '', actualIp });
    }
    userCursor = batch.length > 0 ? batch[batch.length - 1].id : undefined;
  } while (userCursor);

  // Legacy queue entries contain usernames, not the NAS. Do not classify any
  // row as safe for deletion from a name match. Report source table/id for
  // manual review without exposing potential vouchers or orphan credentials.
  const staleInRadius: ReconciliationReport['staleInRadius'] = [];
  const candidates = Array.from(radiusTablePresence.values());
  for (let i = 0; i < candidates.length; i += batchSize) {
    const batch = candidates.slice(i, i + batchSize);
    const vouchers = await prisma.hotspotVoucher.findMany({
      where: { code: { in: batch.map(row => row.username) } }, select: { code: true },
    });
    const codes = new Set(vouchers.map(v => v.code));
    for (const row of batch) {
      if (codes.has(row.username)) continue;
      staleInRadius.push({ nasIdentifier: row.nas_identifier, sourceId: row.id, tables: Array.from(row.tables),
        category: 'unknown', hasDeleteQueueEntry: false });
    }
  }

  const knownStaleCount = staleInRadius.filter(s => s.category === 'known_stale').length;
  const unknownStaleCount = staleInRadius.filter(s => s.category === 'unknown').length;
  const deleteQueuedCount = staleInRadius.filter(s => s.category === 'delete_queued').length;

  const criticalCount = missingInRadius.length + mismatchPassword.length;
  const warningCount = mismatchProfile.length + mismatchIp.length + staleInRadius.length;

  // Audit recent radacct rows with monotonic high-watermark deduplication
  let accountingRecovery = { sampledRows: 0, deduplicatedSessions: 0, duplicatePacketsDropped: 0 };
  try {
    const recentAcct = await prisma.radacct.findMany({
      take: Math.min(batchSize, 500),
      orderBy: { radacctid: 'desc' },
      select: {
        acctuniqueid: true,
        acctsessionid: true,
        username: true,
        nasipaddress: true,
        acctinputoctets: true,
        acctoutputoctets: true,
        acctsessiontime: true,
        acctstoptime: true,
      },
    });
    if (recentAcct.length > 0) {
      const recovered = reconcileDelayedAccountingPackets(
        recentAcct.map((r) => ({
          acctUniqueId: r.acctuniqueid || r.acctsessionid,
          acctSessionId: r.acctsessionid,
          nasIpAddress: r.nasipaddress,
          inputOctets: r.acctinputoctets ?? 0n,
          outputOctets: r.acctoutputoctets ?? 0n,
          sessionTimeSeconds: r.acctsessiontime ?? 0,
          isStop: Boolean(r.acctstoptime),
        })),
      );
      accountingRecovery = {
        sampledRows: recentAcct.length,
        deduplicatedSessions: recovered.length,
        duplicatePacketsDropped: recovered.reduce((sum, s) => sum + s.duplicatesIgnored, 0),
      };
    }
  } catch {
    // Non-fatal: keep reconciliation report available even if radacct query fails
  }

  return {
    accountingRecovery,
    totalSalfaNetUsers,
    totalRadiusUsers,
    missingInRadius,
    staleInRadius,
    mismatchPassword,
    mismatchProfile,
    mismatchIp,
    summary: {
      totalIssues: criticalCount + warningCount,
      criticalCount,
      warningCount,
      knownStaleCount,
      unknownStaleCount,
      deleteQueuedCount,
    },
  };
}
