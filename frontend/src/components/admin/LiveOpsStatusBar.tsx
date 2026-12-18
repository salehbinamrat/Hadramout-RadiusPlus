'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Activity, ShieldCheck, ShieldAlert, Radio, HardDrive, AlertTriangle } from 'lucide-react';

type OverallState = 'healthy' | 'degraded' | 'critical' | 'unknown' | 'down';

interface HealthCenterPayload {
  success?: boolean;
  checkedAt?: string;
  scope?: { isGlobal?: boolean; role?: string };
  summary?: {
    overallStatus?: 'healthy' | 'degraded' | 'critical';
    activeSessionsTotal?: number;
  };
  services?: {
    freeradius?: { status?: string; activeSessionsTotal?: number };
    backup?: { status?: string; encrypted?: boolean; dedicatedKeyConfigured?: boolean };
  };
  resources?: {
    disk?: { usedPercent?: number } | null;
  };
}

export default function LiveOpsStatusBar({ enabled }: { enabled: boolean }) {
  const [data, setData] = useState<HealthCenterPayload | null>(null);
  const [fetchState, setFetchState] = useState<'loading' | 'ok' | 'error'>('loading');

  useEffect(() => {
    if (!enabled) return;
    let active = true;

    const load = async () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      try {
        const res = await fetch('/api/admin/system/health-center', {
          credentials: 'include',
          cache: 'no-store',
        });
        if (!active) return;
        if (!res.ok) {
          setFetchState('error');
          return;
        }
        const json = (await res.json()) as HealthCenterPayload;
        if (active && json?.success) {
          setData(json);
          setFetchState('ok');
        } else if (active) {
          setFetchState('error');
        }
      } catch {
        if (active) setFetchState('error');
      }
    };

    const onVisibility = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        void load();
      }
    };

    void load();
    const timer = setInterval(() => void load(), 60_000);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility);
    }
    return () => {
      active = false;
      clearInterval(timer);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility);
      }
    };
  }, [enabled]);

  if (!enabled) return null;
  if (fetchState === 'loading' && !data) return null;

  // Never default missing or failed health telemetry to 'healthy' (Order 10 — P1)
  const overall: OverallState =
    fetchState === 'error'
      ? data
        ? 'degraded'
        : 'down'
      : data?.summary?.overallStatus ?? 'unknown';

  const radiusStatus = data?.services?.freeradius?.status ?? 'unknown';
  const activeSessions =
    data?.services?.freeradius?.activeSessionsTotal ??
    data?.summary?.activeSessionsTotal ??
    null;
  const isGlobal = Boolean(data?.scope?.isGlobal);
  const backupEncrypted = Boolean(data?.services?.backup?.encrypted);
  const backupStatus = data?.services?.backup?.status ?? null;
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
          ? fetchState === 'error'
            ? 'بيانات قديمة (فشل التحديث)'
            : 'يتطلب مراجعة'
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

          {isGlobal && backupStatus !== null && (
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              {backupEncrypted && backupStatus === 'success' ? (
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <ShieldAlert className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
              )}
              <span>النسخ الاحتياطي:</span>
              <strong className="text-foreground">
                {backupStatus === 'success'
                  ? backupEncrypted
                    ? 'مشفر ومؤمّن'
                    : 'ناجح'
                  : 'بحاجة لفحص'}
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
