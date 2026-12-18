'use client';

import { useEffect, useState, useCallback } from 'react';
import {
  X,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  HelpCircle,
  Loader2,
  Copy,
  Check,
  RefreshCw,
  SearchCheck,
} from 'lucide-react';

interface DiagnosticCheckItem {
  id: string;
  titleAr: string;
  status: 'pass' | 'warn' | 'fail' | 'untested';
  detailAr: string;
}

interface DiagnosticPayload {
  routerId: string;
  routerName: string;
  authMode: 'radius' | 'local';
  readOnly: boolean;
  noProductionMutation: boolean;
  api: {
    state: string;
    latencyMs: number | null;
    tcpReachable?: boolean;
    authenticationVerified?: boolean;
    error: string | null;
  };
  radiusAccounting: {
    state: string;
    lastPacketAt: string | null;
    activeSessionsCount?: number;
    staleSessionsCount?: number;
    error: string | null;
  };
  coa: {
    state: string;
    radclientAvailable: boolean;
    incomingCoaEnabled: boolean | null;
    incomingCoaPort: number | null;
    error: string | null;
  };
  checks: DiagnosticCheckItem[];
  overallSummaryAr: string;
}

interface RouterDiagnosticModalProps {
  router: { id: string; name: string; nasname: string } | null;
  onClose: () => void;
}

function statusBadge(status: DiagnosticCheckItem['status']) {
  switch (status) {
    case 'pass':
      return {
        label: 'سليم',
        cls: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60',
        icon: <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />,
      };
    case 'warn':
      return {
        label: 'تحذير',
        cls: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/60',
        icon: <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />,
      };
    case 'fail':
      return {
        label: 'عطل',
        cls: 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800/60',
        icon: <XCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />,
      };
    default:
      return {
        label: 'غير مختبر',
        cls: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800/60 dark:text-slate-300 dark:border-slate-700',
        icon: <HelpCircle className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />,
      };
  }
}

export function RouterDiagnosticModal({ router, onClose }: RouterDiagnosticModalProps) {
  const [loading, setLoading] = useState(false);
  const [deepRunning, setDeepRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<DiagnosticPayload | null>(null);
  const [copied, setCopied] = useState(false);

  const runDiagnostics = useCallback(
    async (deep = false) => {
      if (!router) return;
      if (deep) setDeepRunning(true);
      else setLoading(true);
      setError(null);

      try {
        const res = await fetch(
          `/api/network/routers/${encodeURIComponent(router.id)}/diagnostics${deep ? '?deep=1' : ''}`,
          { credentials: 'include', cache: 'no-store' },
        );
        const json = await res.json();
        if (!res.ok || !json?.success) {
          throw new Error(json?.error || 'تعذر تشغيل معالج التشخيص');
        }
        setData(json.data as DiagnosticPayload);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'تعذر الاتصال بخدمة التشخيص');
      } finally {
        setLoading(false);
        setDeepRunning(false);
      }
    },
    [router],
  );

  useEffect(() => {
    if (router) {
      setData(null);
      setError(null);
      runDiagnostics(false);
    }
  }, [router, runDiagnostics]);

  if (!router) return null;

  const handleCopyReport = async () => {
    if (!data) return;
    const lines = [
      `تقرير تشخيص الراوتر (للقراءة فقط): ${data.routerName} (${router.nasname})`,
      `الخلاصة: ${data.overallSummaryAr}`,
      `وضع المصادقة: ${data.authMode === 'radius' ? 'RADIUS مركزي' : 'محلي (Local)'}`,
      `الجلسات المفتوحة: ${data.radiusAccounting.activeSessionsCount ?? 0} | العالقة: ${data.radiusAccounting.staleSessionsCount ?? 0}`,
      '--- نتائج الفحوصات ---',
      ...data.checks.map(
        (c, idx) => `${idx + 1}. [${statusBadge(c.status).label}] ${c.titleAr}: ${c.detailAr}`,
      ),
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors on non-HTTPS origins
    }
  };

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-xs p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="معالج تشخيص الراوتر وRADIUS"
    >
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl border border-border bg-card shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-border bg-gradient-to-l from-[#800020]/10 via-transparent to-transparent">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-[#800020]/12 text-[#800020] dark:text-rose-300 border border-[#800020]/25">
                <ShieldCheck className="w-4 h-4" />
              </span>
              <h2 className="text-base font-bold text-foreground truncate">
                معالج تشخيص MikroTik وRADIUS — {router.name}
              </h2>
            </div>
            <div className="mt-1.5 flex items-center gap-2 flex-wrap text-xs">
              <span className="hr-mono-num text-muted-foreground">{router.nasname}</span>
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-0.5 font-semibold text-emerald-700 dark:text-emerald-300">
                فحص للقراءة فقط — لا يعدّل إعدادات الإنتاج
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
            aria-label="إغلاق"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center gap-3 text-muted-foreground">
              <Loader2 className="w-7 h-7 animate-spin text-[#800020] dark:text-rose-400" />
              <p className="text-sm font-medium">جارٍ فحص الاتصال وإعدادات RADIUS والجلسات...</p>
            </div>
          ) : error ? (
            <div className="rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50/70 dark:bg-rose-950/30 p-4 text-sm text-rose-800 dark:text-rose-200">
              {error}
            </div>
          ) : data ? (
            <>
              {/* Summary banner */}
              <div className="rounded-xl border border-[#800020]/20 bg-[#800020]/5 dark:bg-[#800020]/15 px-4 py-3 text-sm text-foreground">
                <p className="font-semibold">{data.overallSummaryAr}</p>
              </div>

              {/* 3 Independent Service Pills (never conflating API with RADIUS) */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="rounded-xl border border-border bg-muted/35 p-3">
                  <p className="text-[11px] font-semibold text-muted-foreground">منفذ MikroTik API</p>
                  <p className="mt-1 text-sm font-bold text-foreground">
                    {data.api.tcpReachable ? 'قابل للوصول' : 'غير متصل'}
                    {data.api.latencyMs != null && (
                      <span className="hr-mono-num text-xs font-normal text-muted-foreground mr-1.5">
                        ({data.api.latencyMs}ms)
                      </span>
                    )}
                  </p>
                </div>
                <div className="rounded-xl border border-border bg-muted/35 p-3">
                  <p className="text-[11px] font-semibold text-muted-foreground">محاسبة RADIUS</p>
                  <p className="mt-1 text-sm font-bold text-foreground">
                    <span className="hr-mono-num">{data.radiusAccounting.activeSessionsCount ?? 0}</span> جلسة نشطة
                    {(data.radiusAccounting.staleSessionsCount ?? 0) > 0 && (
                      <span className="text-xs font-medium text-amber-700 dark:text-amber-400 mr-1.5">
                        ({data.radiusAccounting.staleSessionsCount} عالقة)
                      </span>
                    )}
                  </p>
                </div>
                <div className="rounded-xl border border-border bg-muted/35 p-3">
                  <p className="text-[11px] font-semibold text-muted-foreground">أوامر الفصل CoA</p>
                  <p className="mt-1 text-sm font-bold text-foreground">
                    {data.coa.radclientAvailable ? 'radclient جاهز' : 'غير متوفر'}
                    {data.coa.incomingCoaPort != null && (
                      <span className="hr-mono-num text-xs font-normal text-muted-foreground mr-1.5">
                        (:{data.coa.incomingCoaPort})
                      </span>
                    )}
                  </p>
                </div>
              </div>

              {/* Checklist */}
              <div className="space-y-2.5">
                {data.checks.map((item) => {
                  const badge = statusBadge(item.status);
                  return (
                    <div
                      key={item.id}
                      className="rounded-xl border border-border bg-background/70 p-3.5 flex items-start gap-3"
                    >
                      <div className="mt-0.5">{badge.icon}</div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <h3 className="text-sm font-bold text-foreground">{item.titleAr}</h3>
                          <span
                            className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${badge.cls}`}
                          >
                            {badge.label}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-muted-foreground leading-relaxed">
                          {item.detailAr}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          ) : null}
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-between gap-2 flex-wrap px-5 py-3.5 border-t border-border bg-muted/25">
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => runDiagnostics(false)}
              disabled={loading || deepRunning}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-background text-xs font-semibold text-foreground hover:bg-muted transition disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              تحديث الفحص
            </button>
            <button
              type="button"
              onClick={() => runDiagnostics(true)}
              disabled={loading || deepRunning}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#800020] hover:bg-[#660019] text-white text-xs font-semibold transition disabled:opacity-50"
            >
              {deepRunning ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <SearchCheck className="w-3.5 h-3.5" />
              )}
              فحص عميق لـ RouterOS (قراءة فقط)
            </button>
          </div>

          <div className="flex items-center gap-2">
            {data && (
              <button
                type="button"
                onClick={handleCopyReport}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-background text-xs font-semibold text-foreground hover:bg-muted transition"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'تم النسخ' : 'نسخ التقرير المنقّى'}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-lg bg-muted hover:bg-accent text-xs font-semibold text-foreground transition"
            >
              إغلاق
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
