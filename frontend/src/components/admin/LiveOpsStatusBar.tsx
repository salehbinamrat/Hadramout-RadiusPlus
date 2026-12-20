'use client';

import Link from 'next/link';
import { backupLabel, type BackupReport } from '@/lib/health-backup';
import { useApiQuery } from '@/lib/api/hooks';
import { Activity, ShieldCheck, ShieldAlert, Radio, HardDrive, AlertTriangle } from 'lucide-react';

type OverallState = 'healthy' | 'degraded' | 'critical' | 'unknown' | 'down';

interface HealthCenterPayload {
  success?: boolean;
  checkedAt?: string;
  scope?: { isGlobal?: boolean; role?: string };
  summary?: {
    overallStatus?: 'healthy' | 'degraded' | 'critical';
    activeSessionsTotal?: number | null;
  };
  services?: {
    freeradius?: { status?: string; activeSessionsTotal?: number | null };
    backup?: BackupReport | null;
  };
  resources?: {
    disk?: { usedPercent?: number } | null;
  };
}

export default function LiveOpsStatusBar({ enabled }: { enabled: boolean }) {
  return enabled ? <HealthStatus /> : null;
}

function HealthStatus() {
  // Share the page query. A denied refresh must also remove privileged
  // values here, rather than showing an older poll for another minute.
  const health = useApiQuery<HealthCenterPayload>('/api/admin/system/health-center', {
    staleTime: 0, refetchInterval: 60_000,
    queryOptions: { retry: false, gcTime: 0, refetchOnWindowFocus: true, refetchOnMount: 'always' },
  });
  if (!health.isFetchedAfterMount) return null;
  const data = !health.error && health.data?.success ? health.data : null;
  const overall: OverallState = data ? data.summary?.overallStatus ?? 'unknown' : 'down';

  const radiusStatus = data?.services?.freeradius?.status ?? 'unknown';
  const radiusSessions = data?.services?.freeradius?.activeSessionsTotal;
  const activeSessions = radiusSessions === undefined ? data?.summary?.activeSessionsTotal ?? null : radiusSessions;
  const isGlobal = data?.scope?.isGlobal === true;
  const backup = data?.services?.backup;
  const diskPct = data?.resources?.disk?.usedPercent;

  const overallBadge =
    overall === 'critical' || overall === 'down'
      ? 'border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300'
      : overall === 'degraded'
        ? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300'
        : overall === 'healthy'
          ? 'border-emerald-600/30 bg-emerald-600/10 text-emerald-800 dark:text-emerald-300'
          : 'border-slate-500/40 bg-slate-500/10 text-slate-700 dark:text-slate-300';

  const overallLabel =
    overall === 'down'
      ? 'تعذر الاتصال بمركز الصحة'
      : overall === 'critical'
        ? 'حالة حرجة'
        : overall === 'degraded'
          ? 'يتطلب مراجعة'
          : overall === 'healthy'
            ? 'النظام مستقر'
            : 'حالة غير معروفة';

  return (
    <div
      dir="rtl"
      className="border-b border-border/80 bg-card/85 backdrop-blur-sm px-3 sm:px-6 py-1.5 text-[11px] sm:text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          <Link
            href="/admin/network/health"
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-semibold transition hover:opacity-90 ${overallBadge}`}
          >
            {overall === 'down' || overall === 'critical' ? (
              <AlertTriangle className="h-3.5 w-3.5" />
            ) : (
              <Activity className="h-3.5 w-3.5" />
            )}
            <span>{overallLabel}</span>
          </Link>

          <span className="inline-flex items-center gap-1.5 text-muted-foreground">
            <Radio
              className={`h-3.5 w-3.5 ${
                radiusStatus === 'healthy'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : radiusStatus === 'degraded'
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-slate-500 dark:text-slate-400'
              }`}
            />
            <span>RADIUS:</span>
            <strong className="font-mono tabular-nums text-foreground" dir="ltr">
              {activeSessions !== null ? activeSessions.toLocaleString('en-US') : 'غير متاح'}
            </strong>
            {activeSessions !== null && <span className="hidden sm:inline">جلسة نشطة</span>}
          </span>

          {isGlobal && (
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              {backup?.state === 'available' && backup.filename && backup.encrypted && backup.status === 'success' ? (
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <ShieldAlert className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
              )}
              <span>النسخ الاحتياطي:</span>
              <strong className="text-foreground">
                {backupLabel(backup)}
              </strong>
            </span>
          )}

          {isGlobal && typeof diskPct === 'number' && (
            <span className="hidden md:inline-flex items-center gap-1.5 text-muted-foreground">
              <HardDrive
                className={`h-3.5 w-3.5 ${
                  diskPct >= 85 ? 'text-red-600 dark:text-red-400' : 'text-[#800020] dark:text-rose-400'
                }`}
              />
              <span>القرص:</span>
              <strong className="font-mono tabular-nums text-foreground" dir="ltr">
                {diskPct}%
              </strong>
            </span>
          )}
        </div>

        <Link
          href="/admin/network/health"
          className="inline-flex items-center gap-1 font-semibold text-[#800020] dark:text-rose-300 hover:underline"
        >
          <span>مركز مراقبة الصحة</span>
        </Link>
      </div>
    </div>
  );
}
