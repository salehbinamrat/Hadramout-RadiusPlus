'use client';

import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Database,
  HardDrive,
  Lock,
  Network,
  RefreshCcw,
  Server,
  ShieldCheck,
  Stethoscope,
  XCircle,
} from 'lucide-react';
import { useApiQuery } from '@/lib/api/hooks';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

interface HealthCenterPayload {
  success: boolean;
  checkedAt: string;
  summary: {
    overallStatus: 'healthy' | 'degraded' | 'critical';
    totalRouters: number;
    healthyRouters: number;
    degradedRouters: number;
    unreachableRouters: number;
    activeSessionsTotal: number;
  };
  services: {
    database: { status: string; latencyMs: number | null; labelAr: string };
    freeradius: { status: string; latestAccountingAt: string | null; activeSessionsTotal: number; labelAr: string };
    backendApi: { status: string; version?: string; nodeVersion?: string; uptimeSeconds?: number | null; rssMb?: number | null; heapUsedMb?: number | null };
    backup: { filename: string; status: string; createdAt: string; encrypted: boolean } | null;
  };
  resources: {
    cpuCores: number;
    loadAvg1m: number;
    loadAvg5m: number;
    loadAvg15m: number;
    ramTotalGb: number;
    ramUsedGb: number;
    ramUsedPercent: number;
    disk: { totalGb: number; freeGb: number; usedPercent: number } | null;
  } | null;
  workloadLanes: Array<{
    lane: string;
    labelAr: string;
    activeGlobal: number;
    maxGlobal: number;
    maxPerScope: number;
    completed: number;
    rejectedGlobal: number;
    rejectedScope: number;
  }>;
  routers: Array<{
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
  }>;
}

interface DiagnosticCheckItem {
  id: string;
  titleAr: string;
  status: 'pass' | 'warn' | 'fail' | 'untested';
  detailAr: string;
}

interface DiagnosticPayload {
  routerId: string;
  routerName: string;
  readOnly: boolean;
  noProductionMutation: boolean;
  overallSummaryAr: string;
  checks: DiagnosticCheckItem[];
}

function statusBadge(status: string) {
  switch (status) {
    case 'healthy':
    case 'pass':
    case 'success':
      return (
        <Badge className="bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
          <CheckCircle2 className="h-3.5 w-3.5 ml-1" /> سليم
        </Badge>
      );
    case 'degraded':
    case 'warn':
      return (
        <Badge className="bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
          <AlertTriangle className="h-3.5 w-3.5 ml-1" /> تنبيه
        </Badge>
      );
    case 'untested':
      return (
        <Badge className="bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
          لم يُختبر
        </Badge>
      );
    default:
      return (
        <Badge className="bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300 border border-red-200 dark:border-red-800">
          <XCircle className="h-3.5 w-3.5 ml-1" /> حرج
        </Badge>
      );
  }
}

export default function SystemHealthCenterPage() {
  const healthQ = useApiQuery<HealthCenterPayload>('/api/admin/system/health-center', {
    refetchInterval: 30000,
  });

  const [diagRouterName, setDiagRouterName] = useState<string | null>(null);
  const [diagLoading, setDiagLoading] = useState(false);
  const [diagError, setDiagError] = useState<string | null>(null);
  const [diagResult, setDiagResult] = useState<DiagnosticPayload | null>(null);

  const runReadOnlyDiagnostic = async (routerId: string, routerName: string, deep: boolean) => {
    setDiagRouterName(routerName);
    setDiagLoading(true);
    setDiagError(null);
    setDiagResult(null);
    try {
      const httpRes = await fetch(
        `/api/network/routers/${encodeURIComponent(routerId)}/diagnostics${deep ? '?deep=1' : ''}`,
        { credentials: 'include' },
      );
      const res: { success: boolean; data?: DiagnosticPayload; error?: string } = await httpRes.json();
      if (!res?.success || !res.data) {
        setDiagError(res?.error || 'تعذر تنفيذ الفحص التشخيصي.');
      } else {
        setDiagResult(res.data);
      }
    } catch (err: any) {
      setDiagError(err?.message || 'حدث خطأ أثناء الاتصال بخدمة التشخيص.');
    } finally {
      setDiagLoading(false);
    }
  };

  const data = healthQ.data;

  return (
    <div className="space-y-6 p-4 md:p-6" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl md:text-2xl font-bold text-foreground flex items-center gap-2">
            <Activity className="h-6 w-6 text-[#800020] dark:text-[#e05a7a]" />
            مركز مراقبة صحة النظام والشبكة
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            متابعة حية لمحرك RADIUS وقاعدة البيانات وموارد الخادم وحالة الراوترات، مع معالج تشخيص للقراءة فقط دون تعديل أجهزة الإنتاج.
          </p>
        </div>
        <Button
          variant="outline"
          onClick={() => healthQ.refetch()}
          disabled={healthQ.isFetching}
          className="border-[#800020]/30 hover:bg-[#800020]/10"
        >
          <RefreshCcw className={`h-4 w-4 ml-2 ${healthQ.isFetching ? 'animate-spin' : ''}`} />
          تحديث الحالة
        </Button>
      </div>

      {healthQ.isLoading && (
        <Card>
          <CardContent className="p-6 text-sm text-muted-foreground">جاري تحميل بيانات مركز المراقبة…</CardContent>
        </Card>
      )}

      {healthQ.error && (
        <Card className="border-red-300 dark:border-red-800">
          <CardContent className="p-6 text-sm text-red-700 dark:text-red-300">
            تعذر تحميل بيانات صحة النظام. تأكد من الصلاحيات وحالة الخادم الخلفي.
          </CardContent>
        </Card>
      )}

      {data && (
        <>
          {/* Core Services Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold flex items-center justify-between">
                  <span className="flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-[#800020] dark:text-[#e05a7a]" /> محرك FreeRADIUS</span>
                  {statusBadge(data.services.freeradius.status)}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground space-y-1">
                <p className="text-foreground font-medium">{data.services.freeradius.labelAr}</p>
                <p>الجلسات النشطة: <span className="font-mono font-bold text-foreground">{data.services.freeradius.activeSessionsTotal}</span></p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold flex items-center justify-between">
                  <span className="flex items-center gap-2"><Database className="h-4 w-4 text-[#800020] dark:text-[#e05a7a]" /> قاعدة البيانات</span>
                  {statusBadge(data.services.database.status)}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground space-y-1">
                <p className="text-foreground font-medium">{data.services.database.labelAr}</p>
                <p>زمن الاستجابة: <span className="font-mono font-bold text-foreground">{data.services.database.latencyMs ?? '-'} ms</span></p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold flex items-center justify-between">
                  <span className="flex items-center gap-2"><Server className="h-4 w-4 text-[#800020] dark:text-[#e05a7a]" /> خادم API</span>
                  {statusBadge(data.services.backendApi.status)}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground space-y-1">
                {data.services.backendApi.rssMb != null ? (
                  <>
                    <p>الذاكرة (RSS): <span className="font-mono font-bold text-foreground">{data.services.backendApi.rssMb} MB</span></p>
                    <p>مدة التشغيل: <span className="font-mono text-foreground">{Math.floor((data.services.backendApi.uptimeSeconds ?? 0) / 60)} دقيقة</span></p>
                  </>
                ) : (
                  <p>تفاصيل الخادم متاحة للمدير العام فقط.</p>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold flex items-center justify-between">
                  <span className="flex items-center gap-2"><Lock className="h-4 w-4 text-[#800020] dark:text-[#e05a7a]" /> النسخ الاحتياطي</span>
                  {data.services.backup ? statusBadge(data.services.backup.status) : statusBadge('untested')}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground space-y-1">
                {data.services.backup ? (
                  <>
                    <p className="text-foreground font-medium truncate" dir="ltr">{data.services.backup.filename}</p>
                    <p>{data.services.backup.encrypted ? 'مشفر AES-256-GCM' : 'نسخة تقليدية'}</p>
                  </>
                ) : (
                  <p>لا توجد نسخ احتياطية مسجلة بعد.</p>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Server Resources + Workload Bulkhead Lanes */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <Cpu className="h-4 w-4 text-[#800020] dark:text-[#e05a7a]" /> موارد الخادم
                </CardTitle>
                <CardDescription>حمل المعالج والذاكرة والقرص الصلب لحظيًا.</CardDescription>
              </CardHeader>
              <CardContent>
                {data.resources ? (
                  <div className="grid grid-cols-3 gap-3 text-center">
                    <div className="rounded-lg border border-border p-3 bg-muted/30">
                      <p className="text-xs text-muted-foreground">المعالج ({data.resources.cpuCores} أنوية)</p>
                      <p className="mt-1 text-lg font-bold font-mono text-foreground" dir="ltr">{data.resources.loadAvg1m}</p>
                      <p className="text-[11px] text-muted-foreground">حمل دقيقة واحدة</p>
                    </div>
                    <div className="rounded-lg border border-border p-3 bg-muted/30">
                      <p className="text-xs text-muted-foreground">الذاكرة العشوائية</p>
                      <p className="mt-1 text-lg font-bold font-mono text-foreground">{data.resources.ramUsedPercent}%</p>
                      <p className="text-[11px] text-muted-foreground font-mono" dir="ltr">{data.resources.ramUsedGb} / {data.resources.ramTotalGb} GB</p>
                    </div>
                    <div className="rounded-lg border border-border p-3 bg-muted/30">
                      <p className="text-xs text-muted-foreground flex items-center justify-center gap-1"><HardDrive className="h-3.5 w-3.5" /> القرص</p>
                      <p className="mt-1 text-lg font-bold font-mono text-foreground">{data.resources.disk ? `${data.resources.disk.usedPercent}%` : '-'}</p>
                      <p className="text-[11px] text-muted-foreground font-mono" dir="ltr">
                        {data.resources.disk ? `متاح ${data.resources.disk.freeGb} GB` : 'غير متاح'}
                      </p>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground rounded-lg border border-dashed border-border p-4 text-center">
                    مقاييس موارد الخادم محجوبة وفق نطاق صلاحيات المشغل ومقصورة على المدير العام.
                  </p>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">حارس الأحمال وأولوية RADIUS</CardTitle>
                <CardDescription>عزل العمليات الثقيلة ومنع استحواذ شبكة واحدة على موارد الخادم.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-2">
                {data.workloadLanes.length === 0 ? (
                  <p className="text-xs text-muted-foreground rounded-lg border border-dashed border-border p-4 text-center">
                    تفاصيل مسارات الأحمال العامة مقصورة على المدير العام.
                  </p>
                ) : data.workloadLanes.map((lane) => (
                  <div key={lane.lane} className="flex items-center justify-between rounded-md border px-3 py-2 text-xs">
                    <span className="font-medium text-foreground">{lane.labelAr}</span>
                    <div className="flex items-center gap-3 font-mono text-muted-foreground">
                      <span>نشط: <strong className="text-foreground">{lane.activeGlobal}/{lane.maxGlobal}</strong></span>
                      <span>مكتمل: {lane.completed}</span>
                      <span>مؤجل: {lane.rejectedGlobal + lane.rejectedScope}</span>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>

          {/* Routers Health & Read-Only Diagnostic Wizard */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <Network className="h-4 w-4 text-[#800020] dark:text-[#e05a7a]" />
                الراوترات والاتصال ومعالج التشخيص الآمن (للقراءة فقط)
              </CardTitle>
              <CardDescription>
                فحص اتصال MikroTik وRADIUS والمحاسبة وCoA دون إجراء أي تعديل تلقائي على أجهزة الإنتاج.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              {data.routers.length === 0 ? (
                <p className="p-6 text-center text-sm text-muted-foreground">لا توجد راوترات ضمن نطاق الصلاحيات الحالي.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="bg-muted/50 text-right text-xs text-muted-foreground">
                        <th className="px-4 py-2.5">الراوتر</th>
                        <th className="px-4 py-2.5">العنوان</th>
                        <th className="px-4 py-2.5">الربط</th>
                        <th className="px-4 py-2.5">الجلسات</th>
                        <th className="px-4 py-2.5">الحالة</th>
                        <th className="px-4 py-2.5">تشخيص آمن</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {data.routers.map((r) => (
                        <tr key={r.id}>
                          <td className="px-4 py-2.5 font-medium text-foreground">{r.name}</td>
                          <td className="px-4 py-2.5 font-mono text-xs text-muted-foreground" dir="ltr">{r.ipAddress || r.nasname}</td>
                          <td className="px-4 py-2.5">
                            <Badge variant="outline">{r.connectionMode}</Badge>
                          </td>
                          <td className="px-4 py-2.5 font-mono font-semibold">{r.activeSessions}</td>
                          <td className="px-4 py-2.5">{statusBadge(r.severity)}</td>
                          <td className="px-4 py-2.5">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => runReadOnlyDiagnostic(r.id, r.name, true)}
                              disabled={diagLoading}
                              className="h-8 text-xs border-[#800020]/30 hover:bg-[#800020]/10"
                            >
                              <Stethoscope className="h-3.5 w-3.5 ml-1" />
                              فحص للقراءة فقط
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Diagnostic Result Panel */}
          {(diagLoading || diagError || diagResult) && (
            <Card className="border-[#800020]/40">
              <CardHeader>
                <CardTitle className="text-base flex items-center justify-between">
                  <span className="flex items-center gap-2">
                    <Stethoscope className="h-4 w-4 text-[#800020] dark:text-[#e05a7a]" />
                    نتيجة معالج التشخيص: {diagRouterName}
                  </span>
                  <Badge variant="outline" className="border-emerald-500 text-emerald-700 dark:text-emerald-300">
                    وضع القراءة فقط — بدون تعديل على الراوتر
                  </Badge>
                </CardTitle>
                {diagResult && <CardDescription>{diagResult.overallSummaryAr}</CardDescription>}
              </CardHeader>
              <CardContent className="space-y-3">
                {diagLoading && <p className="text-sm text-muted-foreground">جاري تنفيذ الفحص الآمن للاتصال وإعدادات RADIUS وCoA…</p>}
                {diagError && <p className="text-sm text-red-700 dark:text-red-300">{diagError}</p>}
                {diagResult?.checks?.map((item) => (
                  <div key={item.id} className="flex items-start justify-between gap-3 rounded-lg border p-3">
                    <div>
                      <p className="text-sm font-semibold text-foreground">{item.titleAr}</p>
                      <p className="text-xs text-muted-foreground mt-0.5">{item.detailAr}</p>
                    </div>
                    <div className="shrink-0">{statusBadge(item.status)}</div>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
