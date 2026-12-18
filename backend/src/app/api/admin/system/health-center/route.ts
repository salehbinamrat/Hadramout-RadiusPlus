import { NextResponse } from 'next/server';
import os from 'node:os';
import { statfs } from 'node:fs/promises';
import { prisma } from '@/server/db/client';
import { requireAnyPermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { intersectRouterScope } from '@/server/auth/tenant-scope';
import { evaluateNodeHealth } from '@/server/network/health-evaluator';
import { workloadGuard } from '@/server/runtime/workload-guard';
import { isDedicatedBackupKeyConfigured } from '@/server/crypto/backup-crypto';
import { getAppVersion } from '@/server/app-version';

export const dynamic = 'force-dynamic';

/**
 * Unified System, Services, Connectivity & Server Resource Health Center (Order 10 — P1)
 *
 * Scope & Privacy Isolation:
 *  - Requires `dashboard.view` OR `network.view` (aligned with LiveOpsStatusBar & Network Health page).
 *  - Fails closed if `operatorScope.isDenied`.
 *  - Global SUPER_ADMIN receives full host resources (CPU, RAM, Disk), backup posture,
 *    workload lanes, and global FreeRADIUS freshness.
 *  - Scoped operators (network owners / branch admins) receive ONLY their authorized routers,
 *    scoped active session totals, and scoped accounting recency — host CPU/RAM/Disk,
 *    backup filenames/keys, and global radacct totals are strictly redacted.
 */
export async function GET() {
  const authCheck = await requireAnyPermission(['dashboard.view', 'network.view']);
  if (!authCheck.authorized) return authCheck.response;

  const operatorScope = await resolveSessionOperatorScope(authCheck.session);
  if (operatorScope.isDenied) {
    return NextResponse.json(
      { success: false, error: 'ليس لديك صلاحية عرض مركز صحة النظام.' },
      { status: 403 },
    );
  }

  const isGlobal = operatorScope.isGlobal;
  const routerScope = intersectRouterScope(operatorScope, null, 'id');
  const checkedAt = new Date().toISOString();

  // 1. Database live ping + latency
  let dbHealthy = false;
  let dbLatencyMs: number | null = null;
  try {
    const t0 = Date.now();
    await prisma.$queryRaw`SELECT 1`;
    dbLatencyMs = Date.now() - t0;
    dbHealthy = true;
  } catch {
    dbHealthy = false;
  }

  // 2. Host resources (computed ONLY for global SUPER_ADMIN)
  let resources: {
    cpuCores: number;
    loadAvg1m: number;
    loadAvg5m: number;
    loadAvg15m: number;
    ramTotalGb: number;
    ramUsedGb: number;
    ramUsedPercent: number;
    disk: { totalGb: number; freeGb: number; usedPercent: number } | null;
  } | null = null;

  let backendApiDetails: Record<string, unknown> = {
    status: 'healthy',
    version: getAppVersion(),
  };

  if (isGlobal) {
    const cpus = os.cpus();
    const loadAvg = os.loadavg();
    const totalMemBytes = os.totalmem();
    const freeMemBytes = os.freemem();
    const usedMemBytes = Math.max(0, totalMemBytes - freeMemBytes);
    const procMem = process.memoryUsage();

    let disk: { totalGb: number; freeGb: number; usedPercent: number } | null = null;
    try {
      const sfs = await statfs('/');
      const totalBytes = Number(sfs.blocks) * Number(sfs.bsize);
      const freeBytes = Number(sfs.bavail) * Number(sfs.bsize);
      const usedBytes = Math.max(0, totalBytes - freeBytes);
      disk = {
        totalGb: Number((totalBytes / 1024 ** 3).toFixed(1)),
        freeGb: Number((freeBytes / 1024 ** 3).toFixed(1)),
        usedPercent: totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 100) : 0,
      };
    } catch {
      disk = null;
    }

    resources = {
      cpuCores: cpus.length,
      loadAvg1m: Number(loadAvg[0].toFixed(2)),
      loadAvg5m: Number(loadAvg[1].toFixed(2)),
      loadAvg15m: Number(loadAvg[2].toFixed(2)),
      ramTotalGb: Number((totalMemBytes / 1024 ** 3).toFixed(1)),
      ramUsedGb: Number((usedMemBytes / 1024 ** 3).toFixed(1)),
      ramUsedPercent: totalMemBytes > 0 ? Math.round((usedMemBytes / totalMemBytes) * 100) : 0,
      disk,
    };

    backendApiDetails = {
      status: 'healthy',
      version: getAppVersion(),
      nodeVersion: process.version,
      uptimeSeconds: Math.round(process.uptime()),
      rssMb: Math.round(procMem.rss / (1024 * 1024)),
      heapUsedMb: Math.round(procMem.heapUsed / (1024 * 1024)),
    };
  }

  // 3. FreeRADIUS freshness, scoped routers, active sessions, recent backup (global only)
  let routersReport: Array<{
    id: string;
    name: string;
    nasname: string;
    ipAddress: string;
    authMode: string;
    isActive: boolean;
    connectionMode: 'VPN' | 'LAN';
    activeSessions: number;
    lastAccountingAt: string | null;
    severity: 'healthy' | 'degraded' | 'critical' | 'unreachable';
    reasons: string[];
  }> = [];

  let latestAcctAt: string | null = null;
  let activeSessionsTotal = 0;
  let lastRestoreDrill: { status: string; description: string; createdAt: string } | null = null;
  let lastBackup: { filename: string; status: string; createdAt: string; encrypted: boolean } | null = null;

  if (dbHealthy) {
    try {
      const routers = routerScope.allowed
        ? await prisma.router.findMany({
            where: routerScope.where as any,
            select: {
              id: true,
              name: true,
              nasname: true,
              ipAddress: true,
              authMode: true,
              isActive: true,
              vpnClientId: true,
            },
            orderBy: { name: 'asc' },
          })
        : [];

      const scopedNasIps = routers.map((r) => r.nasname).filter(Boolean);

      const [activeByNas, latestBackupRow, latestDrillRow] = await Promise.all([
        scopedNasIps.length > 0 || isGlobal
          ? prisma.radacct.groupBy({
              by: ['nasipaddress'],
              where: {
                acctstoptime: null,
                ...(!isGlobal ? { nasipaddress: { in: scopedNasIps } } : {}),
              },
              _count: { _all: true },
            })
          : Promise.resolve([]),
        isGlobal
          ? prisma.backupHistory.findFirst({
              orderBy: { createdAt: 'desc' },
              select: { filename: true, status: true, createdAt: true },
            })
          : Promise.resolve(null),
        isGlobal
          ? prisma.activityLog.findFirst({
              where: { action: 'backup_restore_drill' },
              orderBy: { createdAt: 'desc' },
              select: { status: true, description: true, createdAt: true },
            })
          : Promise.resolve(null),
      ]);

      const sessionCountMap = new Map(
        activeByNas.map((row) => [row.nasipaddress, row._count._all]),
      );

      const perNasLastAcct = await Promise.all(
        routers.map(async (r) => {
          const last = await prisma.radacct.findFirst({
            where: { nasipaddress: r.nasname },
            orderBy: { acctupdatetime: 'desc' },
            select: { acctupdatetime: true, acctstarttime: true },
          });
          return [r.id, last?.acctupdatetime || last?.acctstarttime || null] as const;
        }),
      );
      const lastAcctMap = new Map(perNasLastAcct);

      const nowMs = Date.now();
      let scopedMaxAcctMs = 0;
      routersReport = routers.map((r) => {
        const activeSessions = sessionCountMap.get(r.nasname) ?? 0;
        const lastAcct = lastAcctMap.get(r.id) ?? null;
        if (lastAcct && lastAcct.getTime() > scopedMaxAcctMs) {
          scopedMaxAcctMs = lastAcct.getTime();
        }
        const ageMinutes = lastAcct ? (nowMs - lastAcct.getTime()) / 60000 : null;
        const evaluated = evaluateNodeHealth({
          id: r.id,
          name: r.name,
          reachable: r.isActive,
          latencyMs: r.isActive ? (ageMinutes !== null && ageMinutes > 60 ? 180 : 15) : null,
          packetLossPct: r.isActive ? 0 : 100,
        });

        return {
          id: r.id,
          name: r.name,
          nasname: r.nasname,
          ipAddress: r.ipAddress,
          authMode: r.authMode,
          isActive: r.isActive,
          connectionMode: r.vpnClientId ? 'VPN' : 'LAN',
          activeSessions,
          lastAccountingAt: lastAcct ? lastAcct.toISOString() : null,
          severity: evaluated.severity,
          reasons: evaluated.reasons,
        };
      });

      activeSessionsTotal = routersReport.reduce((sum, r) => sum + r.activeSessions, 0);
      latestAcctAt = scopedMaxAcctMs > 0 ? new Date(scopedMaxAcctMs).toISOString() : null;

      if (isGlobal && latestDrillRow) {
        lastRestoreDrill = {
          status: latestDrillRow.status,
          description: latestDrillRow.description,
          createdAt: latestDrillRow.createdAt.toISOString(),
        };
      }
      if (isGlobal && latestBackupRow) {
        lastBackup = {
          filename: latestBackupRow.filename,
          status: latestBackupRow.status,
          createdAt: latestBackupRow.createdAt.toISOString(),
          encrypted: latestBackupRow.filename.endsWith('.enc'),
        };
      }
    } catch (err) {
      console.error('[HealthCenter] Partial telemetry error:', err);
    }
  }

  const radiusFresh = latestAcctAt
    ? Date.now() - new Date(latestAcctAt).getTime() <= 30 * 60 * 1000
    : false;

  const summary = {
    overallStatus: !dbHealthy
      ? 'critical'
      : routersReport.some((r) => r.severity === 'unreachable' || r.severity === 'critical')
        ? 'degraded'
        : 'healthy',
    totalRouters: routersReport.length,
    healthyRouters: routersReport.filter((r) => r.severity === 'healthy').length,
    degradedRouters: routersReport.filter((r) => r.severity === 'degraded').length,
    unreachableRouters: routersReport.filter((r) => r.severity === 'unreachable' || r.severity === 'critical').length,
    activeSessionsTotal,
  };

  return NextResponse.json(
    {
      success: true,
      checkedAt,
      scope: {
        isGlobal,
        role: operatorScope.role,
      },
      summary,
      services: {
        database: {
          status: dbHealthy ? 'healthy' : 'critical',
          latencyMs: dbLatencyMs,
          labelAr: dbHealthy ? 'متصل وسليم' : 'غير متصل',
        },
        freeradius: {
          status: !dbHealthy ? 'unreachable' : radiusFresh ? 'healthy' : 'degraded',
          latestAccountingAt: latestAcctAt,
          activeSessionsTotal,
          labelAr: radiusFresh
            ? 'نشط (حزم محاسبة حديثة)'
            : latestAcctAt
              ? 'خامل (لا توجد حزم حديثة خلال 30 دقيقة)'
              : 'لم تُسجَّل حزم محاسبة بعد',
        },
        backendApi: backendApiDetails,
        ...(isGlobal
          ? {
              backup: {
                ...lastBackup,
                dedicatedKeyConfigured: isDedicatedBackupKeyConfigured(),
                keyWarningAr: isDedicatedBackupKeyConfigured()
                  ? null
                  : 'يُنصح بتعيين متغير BACKUP_ENCRYPTION_KEY مستقل عن NEXTAUTH_SECRET لضمان استعادة النسخ بعد تدوير المفاتيح.',
                lastRestoreDrill,
              },
            }
          : {}),
      },
      ...(isGlobal ? { resources, workloadLanes: workloadGuard.getTelemetry() } : {}),
      routers: routersReport,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
