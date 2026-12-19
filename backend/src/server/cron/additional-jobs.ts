/**
 * Cron jobs tambahan — hotspot_sync, agent_sales, session_monitor, pppoe_session_sync
 *
 * Implementasi 4 job yang sebelumnya hanya placeholder "not yet implemented".
 */
import { prisma } from '@/server/db/client';
import { nowWIB } from '@/lib/timezone';
import { listPppActiveStrict } from '@/server/services/mikrotik/active-sessions.service';
import { reconcilePppoeSessions, type PppoeSyncOptions } from '@/server/services/radius/pppoe-session-sync';
import { storeSessionObservations } from '@/server/services/session-sync-report';
export { runHotspotSync, runVoucherStatusSync } from './voucher-minute';

// ─── agent_sales ────────────────────────────────────────────────────────────
/**
 * Catat penjualan voucher agent:
 *   - Cari voucher dengan status ACTIVE/EXPIRED yang punya agentId & firstLoginAt
 *     yang belum tercatat di agent_sales
 *   - Buat record agent_sale untuk tracking komisi/setoran
 */
export async function runAgentSales(): Promise<{ recorded: number; total: number; errors: string[] }> {
  const errors: string[] = [];

  try {
    const pending = await prisma.$queryRaw<Array<{
      id: string; code: string; agentId: string; profileName: string; amount: number; firstLoginAt: Date;
    }>>`
      SELECT v.id, v.code, v.agentId, p.name AS profileName, v.snapshot_reseller_fee AS amount, v.firstLoginAt
      FROM hotspot_vouchers v
      JOIN hotspot_profiles p ON p.id = v.profileId
      WHERE v.status IN ('ACTIVE','EXPIRED','SOLD') AND v.agentId IS NOT NULL
        AND v.firstLoginAt IS NOT NULL AND v.snapshot_reseller_fee IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM agent_sales s WHERE s.voucherCode = v.code)
      ORDER BY v.firstLoginAt, v.id LIMIT 500`;
    if (!pending.length) return { recorded: 0, total: 0, errors };
    // A deterministic primary key makes duplicate cron executions idempotent.
    const result = await prisma.agentSale.createMany({
      data: pending.map(v => ({
        id: 'sale_' + v.id, agentId: v.agentId, voucherCode: v.code,
        profileName: v.profileName, amount: v.amount, createdAt: v.firstLoginAt,
      })), skipDuplicates: true,
    });
    return { recorded: result.count, total: pending.length, errors };
  } catch {
    return { recorded: 0, total: 0, errors: ['تعذر تسجيل عمولات الوكلاء'] };
  }
}

// ─── session_monitor ────────────────────────────────────────────────────────
/**
 * Monitor sesi mencurigakan:
 *   - Sesi di radacct dengan acctstoptime IS NULL tapi user sudah isolated/suspended
 *   - Sesi dengan durasi > 30 hari (kemungkinan stale)
 *   - Sesi dengan username yang tidak ada di pppoe_users (orphan)
 *   - Log ke cron_history untuk alert admin
 */
export async function runSessionMonitor(): Promise<{ suspicious: number; stale: number; orphaned: number; errors: string[] }> {
  const errors: string[] = [];
  const now = nowWIB();
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  try {
    // 1. Sesi aktif (acctstoptime IS NULL) dari user yang sudah isolated/suspended
    const suspiciousSessions = await prisma.radacct.findMany({
      where: {
        acctstoptime: null,
        username: {
          in: (await prisma.pppoeUser.findMany({
            where: { status: { in: ['isolated', 'suspended'] } },
            select: { username: true },
          })).map(u => u.username),
        },
      },
      select: { radacctid: true, username: true, nasipaddress: true, acctstarttime: true },
      take: 50,
    });

    // 2. Sesi stale — acctstoptime IS NULL dan acctstarttime > 30 hari
    const staleSessions = await prisma.radacct.findMany({
      where: {
        acctstoptime: null,
        acctstarttime: { lt: thirtyDaysAgo },
      },
      select: { radacctid: true, username: true, acctstarttime: true },
      take: 50,
    });

    // 3. Sesi orphan — username di radacct tidak ada di pppoe_users maupun hotspot_vouchers
    const activeUsernames = await prisma.radacct.findMany({
      where: { acctstoptime: null },
      select: { username: true },
      distinct: ['username'],
    });

    const orphanedSessions: { radacctid: BigInt; username: string }[] = [];
    if (activeUsernames.length > 0) {
      const [knownPppoeUsers, knownVouchers] = await Promise.all([
        prisma.pppoeUser.findMany({
          where: { username: { in: activeUsernames.map(u => u.username) } },
          select: { username: true },
        }),
        prisma.hotspotVoucher.findMany({
          where: { code: { in: activeUsernames.map(u => u.username) } },
          select: { code: true },
        }),
      ]);
      const knownUsers = new Set([
        ...knownPppoeUsers.map(u => u.username),
        ...knownVouchers.map(v => v.code),
      ]);

      const orphanUsernames = activeUsernames
        .map(u => u.username)
        .filter(u => !knownUsers.has(u));

      if (orphanUsernames.length > 0) {
        const orphanDb = await prisma.radacct.findMany({
          where: {
            acctstoptime: null,
            username: { in: orphanUsernames },
          },
          select: { radacctid: true, username: true },
          take: 50,
        });
        orphanedSessions.push(...orphanDb.map(s => ({ radacctid: s.radacctid, username: s.username })));

        // An absent account is an alert, not an Accounting-Stop.
      }
    }

    // Log summary
    if (suspiciousSessions.length > 0) {
      console.log(`[SESSION_MONITOR] ${suspiciousSessions.length} suspicious sessions (user isolated/suspended but still active)`);
    }
    if (staleSessions.length > 0) {
      console.log(`[SESSION_MONITOR] ${staleSessions.length} stale sessions (>30 days) — review required`);
    }
    if (orphanedSessions.length > 0) {
      console.log(`[SESSION_MONITOR] ${orphanedSessions.length} orphaned sessions (not registered) — review required`);
    }

    return {
      suspicious: suspiciousSessions.length,
      stale: staleSessions.length,
      orphaned: orphanedSessions.length,
      errors,
    };
  } catch (error: any) {
    errors.push(error?.message || 'Unknown error');
    return { suspicious: 0, stale: 0, orphaned: 0, errors };
  }
}

// ─── pppoe_session_sync ─────────────────────────────────────────────────────
export async function runPppoeSessionSync(options?: PppoeSyncOptions) {
  const result = await reconcilePppoeSessions(prisma, id => listPppActiveStrict(id, false), options);
  // Manual sync stores its combined RADIUS and live-only samples in the route.
  if (!options?.routerIds && result.routers.length) {
    try {
      await storeSessionObservations('pppoe', result.routers);
    } catch {
      result.errors.push('تعذّر حفظ وقت آخر رصد للأجهزة.');
    }
  }
  return result;
}
