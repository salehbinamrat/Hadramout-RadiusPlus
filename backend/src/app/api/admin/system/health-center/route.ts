import { NextResponse } from 'next/server';
import os from 'node:os';
import { statfs } from 'node:fs/promises';
import { prisma } from '@/server/db/client';
import { requireAnyPermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { intersectRouterScope } from '@/server/auth/tenant-scope';
import { freshness, freshnessMs, probeHistory } from '@/server/network/router-observations';
import { workloadGuard } from '@/server/runtime/workload-guard';
import { isDedicatedBackupKeyConfigured } from '@/server/crypto/backup-crypto';
import { getAppVersion } from '@/server/app-version';

export const dynamic = 'force-dynamic';

async function observe<T>(query: () => PromiseLike<T>) {
  try { return await query(); } catch { return undefined; }
}

function loadState(row: unknown) {
  return row === undefined ? 'failed' : row === null ? 'missing' : 'available';
}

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

  // Read each source independently. Failure of radacct or backup metadata
  // must never erase the router inventory or produce a healthy empty report.
  const [inventory, backup, drill] = await Promise.all([
    dbHealthy && routerScope.allowed ? observe(() => prisma.router.findMany({
      where: routerScope.where,
      select: { id: true, name: true, nasname: true, ipAddress: true, type: true,
        authMode: true, isActive: true, vpnClientId: true, updatedAt: true },
      orderBy: { name: 'asc' },
    })) : undefined,
    dbHealthy && isGlobal ? observe(() => prisma.backupHistory.findFirst({
      orderBy: { createdAt: 'desc' }, select: { filename: true, status: true, createdAt: true },
    })) : undefined,
    dbHealthy && isGlobal ? observe(() => prisma.activityLog.findFirst({
      where: { action: 'backup_restore_drill' }, orderBy: { createdAt: 'desc' },
      select: { status: true, description: true, createdAt: true },
    })) : undefined,
  ]);
  const routers = inventory ?? [];
  const nas = [...new Set(routers.map(r => r.nasname).filter(Boolean))];
  // Multiple router records may share an address. The radacct key alone
  // cannot attribute traffic to just one of them, even outside our scope.
  const [assignment, history] = await Promise.all([
    nas.length ? observe(() => prisma.router.groupBy({
      by: ['nasname'], where: { nasname: { in: nas } }, _count: { _all: true },
    })) : [],
    observe(() => probeHistory(prisma, routers)),
  ]);
  const unique = new Set(assignment?.filter(r => r._count._all === 1).map(r => r.nasname));
  const where = { nasipaddress: { in: [...unique] } };
  const [active, accounting] = await Promise.all([
    unique.size ? observe(() => prisma.radacct.groupBy({
      by: ['nasipaddress'], where: { ...where, acctstoptime: null }, _count: { _all: true },
    })) : undefined,
    unique.size ? observe(() => prisma.radacct.groupBy({
      by: ['nasipaddress'], where, _max: { acctupdatetime: true, acctstarttime: true, acctstoptime: true },
    })) : undefined,
  ]);
  const counts = new Map(active?.map(row => [row.nasipaddress, row._count._all]));
  const latest = new Map(accounting?.map(row => {
    const stamps = Object.values(row._max).filter((d): d is Date => d instanceof Date);
    return [row.nasipaddress, stamps.length ? new Date(Math.max(...stamps.map(Number))).toISOString() : null];
  }));
  const now = Date.now();
  const routersReport = routers.map(r => {
    const { vpnClientId, updatedAt: _updatedAt, ...device } = r;
    const reasons: string[] = [];
    const matched = unique.has(r.nasname);
    const lastAccountingAt = latest.get(r.nasname) ?? null;
    const sample = freshness(lastAccountingAt, now);
    const last = history?.get(r.id);
    const lastSuccessfulAt = last?.lastSuccessfulAt ?? null;
    const probeFresh = freshness(last?.checkedAt ?? null, now).freshness === 'fresh';
    const local = r.authMode === 'local';
    const source = local ? 'RouterOS' : 'FreeRADIUS/radacct';
    const activeSessions = matched && active ? counts.get(r.nasname) ?? 0 : null;
    const cached = freshness(lastSuccessfulAt, now);
    const observed = local ? cached : sample;
    const incomplete = !matched || !active || !accounting;
    const failed = local ? !history || (last && last.state !== 'ready') : incomplete;
    const reachable = r.isActive && probeFresh ? last?.reachable ?? null : null;
    if (!r.isActive) reasons.push('سجل الراوتر معطّل.');
    if (!history) reasons.push('تعذّر تحميل سجل قراءات RouterOS.');
    if (last?.state === 'partial') reasons.push('آخر قراءة RouterOS غير مكتملة.');
    if (last?.state === 'failed') reasons.push('تعذّرت آخر قراءة RouterOS.');
    if (last?.state === 'unreachable') reasons.push('تعذّر الوصول إلى منفذ RouterOS في آخر فحص.');
    if (!local && incomplete) reasons.push(!matched && assignment
      ? 'لا يمكن إسناد جلسات المحاسبة لعنوان NAS مفقود أو مشترك.' : 'تعذّر تحميل بعض بيانات المحاسبة.');
    if (observed.freshness === 'missing' && !failed) reasons.push(`لا توجد عينة من ${source}.`);
    if (observed.freshness === 'stale') reasons.push(`مرّ أكثر من 30 دقيقة على آخر عينة من ${source}.`);
    if (observed.freshness === 'failed') reasons.push('وقت العينة غير صالح.');
    const severity = reachable === false ? 'unreachable' : reasons.length ? 'degraded' : 'healthy';
    return {
      ...device, connectionMode: vpnClientId ? 'VPN' : 'LAN', severity, reasons, source, reachable,
      activeSessions, lastAccountingAt, lastSuccessfulAt, lastProbeAt: last?.checkedAt ?? null,
      probeState: last?.state ?? null, latencyMs: null, packetLossPct: null,
      freshness: failed ? 'failed' : observed.freshness, ageMs: observed.ageMs,
    };
  });

  const radiusRouters = routersReport.filter(r => r.authMode !== 'local' && r.isActive);
  const unavailable = !inventory || !assignment || (radiusRouters.length > 0 &&
    (!active || !accounting || radiusRouters.some(r => !unique.has(r.nasname))));
  const latestAcctAt = radiusRouters.map(r => r.lastAccountingAt).filter((d): d is string => !!d).sort().at(-1) ?? null;
  const radiusFresh = !unavailable && radiusRouters.length > 0 && radiusRouters.every(r => r.freshness === 'fresh');
  const activeSessionsTotal = !inventory || !active || !accounting || routersReport.some(r => r.activeSessions === null)
    ? null : routersReport.reduce((sum, r) => sum + r.activeSessions!, 0);
  const summary = {
    overallStatus: !dbHealthy ? 'critical'
      : !inventory || !routersReport.some(r => r.isActive) || routersReport.some(r => r.isActive && r.severity !== 'healthy') ||
          (isGlobal && (backup === undefined || drill === undefined)) ? 'degraded' : 'healthy',
    totalRouters: inventory?.length ?? null,
    healthyRouters: inventory ? routersReport.filter(r => r.severity === 'healthy').length : null,
    degradedRouters: inventory ? routersReport.filter(r => r.severity === 'degraded').length : null,
    unreachableRouters: inventory ? routersReport.filter(r => r.severity === 'unreachable').length : null,
    activeSessionsTotal,
  };
  return NextResponse.json({
    success: true, checkedAt, scope: { isGlobal, role: operatorScope.role }, summary,
    services: {
      database: { status: dbHealthy ? 'healthy' : 'critical', latencyMs: dbLatencyMs,
        labelAr: dbHealthy ? 'متصل وسليم' : 'غير متصل' },
      freeradius: {
        source: 'FreeRADIUS/radacct', latestAccountingAt: latestAcctAt, activeSessionsTotal,
        status: !dbHealthy ? 'unreachable' : radiusFresh ? 'healthy' : 'degraded',
        labelAr: unavailable ? 'تعذّر استكمال قراءة المحاسبة أو تحديد الراوتر.'
          : !radiusRouters.length ? 'لا يوجد راوتر محاسبة مفعّل ضمن النطاق.'
          : radiusFresh ? 'توجد حزم محاسبة حديثة لكل الراوترات المفعّلة.'
          : latestAcctAt ? 'توجد أجهزة بلا حزم حديثة خلال 30 دقيقة.' : 'لم تُسجَّل حزم محاسبة بعد.',
      },
      backendApi: backendApiDetails,
      ...(isGlobal ? {
        backup: {
          state: loadState(backup),
          ...(backup && { ...backup, encrypted: backup.filename.endsWith('.enc') }),
          dedicatedKeyConfigured: isDedicatedBackupKeyConfigured(),
          keyWarningAr: isDedicatedBackupKeyConfigured() ? null : 'يُنصح بتعيين مفتاح مستقل لاستعادة النسخ بعد تدوير المفاتيح.',
          drillState: loadState(drill), lastRestoreDrill: drill ?? null,
        },
      } : {}),
    },
    ...(isGlobal ? { resources, workloadLanes: workloadGuard.getTelemetry() } : {}),
    routers: routersReport, sampleTtlMs: freshnessMs,
  }, { headers: { 'Cache-Control': 'no-store' } });
}
