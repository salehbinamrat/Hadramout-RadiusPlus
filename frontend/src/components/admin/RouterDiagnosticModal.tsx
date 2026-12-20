'use client';

import { useEffect, useState, useCallback, useRef } from 'react';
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
  readingState?: 'success' | 'failed' | 'unsupported';
}

interface DiagnosticPayload {
  routerId: string;
  checkedAt?: string;
  routerName: string;
  authMode: 'radius' | 'local';
  readOnly: boolean;
  noProductionMutation: boolean;
  api: {
    state: string;
    latencyMs: number | null;
    tcpReachable?: boolean | null;
    authenticationVerified?: boolean;
    error: string | null;
  };
  radiusAccounting: {
    state: string;
    lastPacketAt: string | null;
    activeSessionsCount?: number | null;
    staleSessionsCount?: number | null;
    error: string | null;
  };
  coa: {
    state: string;
    radclientAvailable: boolean | null;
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

function statusBadge({ status, readingState }: DiagnosticCheckItem) {
  switch (status) {
    case 'pass':
      return {
        label: readingState === 'success' ? 'نجحت القراءة' : 'سليم',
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
        label: 'تعذّر',
        cls: 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800/60',
        icon: <XCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />,
      };
    default:
      return {
        label: readingState === 'unsupported' ? 'غير مدعوم' : 'غير مختبر',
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
  const request = useRef<AbortController | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  const runDiagnostics = useCallback(
    async (deep = false) => {
      if (!router) return;
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      setDeepRunning(deep);
      setLoading(true);
      setData(null);
      setCopied(false);
      setError(null);

      try {
        const res = await fetch(
          `/api/network/routers/${encodeURIComponent(router.id)}/diagnostics${deep ? '?deep=1' : ''}`,
          { credentials: 'include', cache: 'no-store', signal: controller.signal },
        );
        const json = await res.json();
        if (controller.signal.aborted) return;
        if (!res.ok || !json?.success || json.data?.routerId !== router.id || !Array.isArray(json.data?.checks)) {
          throw new Error(json?.error || 'تعذر تشغيل معالج التشخيص');
        }
        setData(json.data as DiagnosticPayload);
      } catch (err: unknown) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'تعذر الاتصال بخدمة التشخيص');
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          setDeepRunning(false);
        }
      }
    },
    [router],
  );

  useEffect(() => {
    const element = dialog.current;
    if (!router || !element) return;
    element.showModal();
    void runDiagnostics(false);
    return () => {
      request.current?.abort();
      element.close();
    };
  }, [router, runDiagnostics]);

  if (!router) return null;

  const checkedAt = data?.checkedAt ? new Date(data.checkedAt).toLocaleString('ar-YE-u-nu-latn', { timeZone: 'Asia/Aden' }) : null;
  const handleCopyReport = async () => {
    if (!data) return;
    const lines = [
      `تقرير تشخيص الراوتر (للقراءة فقط): ${data.routerName} (${router.nasname})`,
      ...(checkedAt ? ['وقت الفحص بتوقيت عدن ' + checkedAt] : []),
      `الخلاصة: ${data.overallSummaryAr}`,
      `وضع المصادقة: ${data.authMode === 'radius' ? 'RADIUS مركزي' : 'محلي (Local)'}`,
      `الجلسات المفتوحة: ${data.radiusAccounting.activeSessionsCount ?? 'غير متاح'} | العالقة: ${data.radiusAccounting.staleSessionsCount ?? 'غير متاح'}`,
      '--- نتائج الفحوصات ---',
      ...data.checks.map(
        (c, idx) => `${idx + 1}. [${statusBadge(c).label}] ${c.titleAr}: ${c.detailAr}`,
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
    <dialog
      ref={dialog}
      dir="rtl"
      style={{ margin: 'auto' }}
      className="w-full max-w-2xl overflow-visible border-0 bg-transparent p-3 sm:p-4 backdrop:bg-black/55"
      onCancel={onClose}
      aria-label="معالج تشخيص الراوتر وRADIUS"
    >
      <div className="w-full max-w-2xl max-h-[90dvh] flex flex-col rounded-2xl border border-border bg-card shadow-2xl overflow-hidden">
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
        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4" aria-live="polite">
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
                {checkedAt && <p className="mt-1 text-xs text-muted-foreground">وقت الفحص بتوقيت عدن <bdi>{checkedAt}</bdi></p>}
              </div>

              {/* 3 Independent Service Pills (never conflating API with RADIUS) */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="rounded-xl border border-border bg-muted/35 p-3">
                  <p className="text-[11px] font-semibold text-muted-foreground">منفذ MikroTik API</p>
                  <p className="mt-1 text-sm font-bold text-foreground">
                    {data.api.tcpReachable == null ? 'غير مدعوم' : data.api.tcpReachable ? 'قابل للوصول' : 'تعذّر الوصول'}
                    {data.api.latencyMs != null && (
                      <span className="text-xs font-normal text-muted-foreground mr-1.5">
                        ({data.api.latencyMs < 1 ? 'أقل من 1 ملّي ثانية' : data.api.latencyMs + 'ms'})
                      </span>
                    )}
                  </p>
                </div>
                <div className="rounded-xl border border-border bg-muted/35 p-3">
                  <p className="text-[11px] font-semibold text-muted-foreground">محاسبة RADIUS</p>
                  <p className="mt-1 text-sm font-bold text-foreground">
                    {data.radiusAccounting.activeSessionsCount == null ? 'العدد غير متاح' : `${data.radiusAccounting.activeSessionsCount} جلسة مفتوحة`}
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
                    {data.coa.state === 'configured' ? 'الاستقبال مفعّل' : data.coa.incomingCoaEnabled === false ? 'الاستقبال معطّل'
                      : data.coa.radclientAvailable === false ? 'لا تتوفر radclient' : 'غير مؤكّد'}
                    {data.coa.incomingCoaPort != null && (
                      <span className="text-xs font-normal text-muted-foreground mr-1.5">
                        (:{data.coa.incomingCoaPort})
                      </span>
                    )}
                  </p>
                </div>
              </div>

              {/* Checklist */}
              <div className="space-y-2.5">
                {data.checks.filter(item => item.id !== 'routeros_readonly').map((item) => {
                  const badge = statusBadge(item);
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
                        <p className="mt-1 text-xs text-muted-foreground leading-relaxed break-words">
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
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg ao-gradient-primary hover:brightness-110 text-white text-xs font-semibold transition disabled:opacity-50"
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
    </dialog>
  );
}
