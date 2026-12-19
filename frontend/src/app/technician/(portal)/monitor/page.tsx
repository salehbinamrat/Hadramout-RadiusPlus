'use client';

export const dynamic = 'force-dynamic';

import { useState, useEffect, useCallback, useRef } from 'react';
import {
  Monitor,
  Wifi,
  WifiOff,
  AlertTriangle,
  Users,
  RefreshCcw,
  Loader2,
  Activity,
  Download,
  Upload,
  Clock,
  MapPin,
  Package,
  Phone,
} from 'lucide-react';
import { useToast } from '@/components/cyberpunk/CyberToast';
import { formatWIB } from '@/lib/timezone';
import { apiAdmin, ApiError } from '@/lib/api/client';
import { createMonitorRequestGate } from '@/lib/monitor-request-gate';
import { Pagination } from '@/components/Pagination';
import { monitorDuration, validMonitorStats, validMonitorPage, type MonitorPage, type MonitorStats } from '@/lib/monitor-summary';
import { SourceBadge, UnreachableNotice } from '@/components/field/ConnectionBadge';

interface OnlineSession {
  uniqueId: string;
  source: 'radius' | 'mikrotik';
  username: string;
  framedIp: string;
  nasIp: string;
  uptimeSec: number;
  uptime: string;
  download: string;
  upload: string;
  customerName: string | null;
  customerPhone: string | null;
  profileName: string | null;
  areaName: string | null;
  routerName: string | null;
}

interface IsolatedCustomer {
  id: string;
  username: string;
  name: string;
  phone: string;
  expiredAt: string | null;
  profile: { name: string } | null;
  area: { name: string } | null;
}

type Stats = MonitorStats;

export default function TechnicianMonitorPage() {
  const { addToast } = useToast();
  const [sessions, setSessions] = useState<OnlineSession[]>([]);
  const [isolatedCustomers, setIsolatedCustomers] = useState<IsolatedCustomer[]>([]);
  const [stats, setStats] = useState<Stats>({ online: 0, offline: 0, unknown: 0, isolated: 0, active: 0, stopped: 0, total: 0 });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const requestGate = useRef(createMonitorRequestGate()).current;
  const [tab, setTab] = useState<'online' | 'isolated'>('online');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState<MonitorPage | null>(null);
  const [denied, setDenied] = useState(false);
  const [unreachable, setUnreachable] = useState<Array<{ id: string; name: string }>>([]);
  const [lastRefresh, setLastRefresh] = useState<Date | null>(null);

  const loadData = useCallback(async (isPoll = false) => {
    const request = requestGate.begin(isPoll);
    if (request === null) return;
    if (!isPoll) setLoading(true);
    try {
      const params = new URLSearchParams({ view: tab, page: String(page), limit: '30' });
      if (search.trim()) params.set('search', search.trim());
      const data = await apiAdmin<{ pagination?: MonitorPage; isolatedPagination?: MonitorPage; stats: Stats; sessions?: OnlineSession[]; isolatedCustomers?: IsolatedCustomer[]; unreachableRouters?: Array<{ id: string; name: string }> }>('/api/technician/monitor?' + params, { cache: 'no-store' });
      if (!requestGate.current(request)) return;
      if (!validMonitorStats(data.stats) || !Array.isArray(data.sessions) ||
          !Array.isArray(data.unreachableRouters) || !Array.isArray(data.isolatedCustomers)) {
        throw new Error('استجابة المراقبة غير صالحة');
      }
      const info = tab === 'online' ? data.pagination : data.isolatedPagination;
      if (!validMonitorPage(info, tab === 'online' ? data.sessions.length : data.isolatedCustomers.length)) {
        throw new Error('بيانات الصفحات غير مكتملة');
      }
      setPagination(info);
      setDenied(false);
      setStats(data.stats);
      setSessions(data.sessions);
      setUnreachable(data.unreachableRouters);
      setIsolatedCustomers(data.isolatedCustomers);
      setLastRefresh(new Date());
      setLoadError(false);
    } catch (error) {
      if (!requestGate.current(request)) return;
      setLoadError(true);
      if (error instanceof ApiError && [401, 403].includes(error.status)) {
        setDenied(error.status === 403);
        setLastRefresh(null);
        setSessions([]);
        setUnreachable([]);
        setIsolatedCustomers([]);
      }
      if (!isPoll) addToast({ type: 'error', title: 'تعذر تحديث المراقبة' });
    } finally {
      if (requestGate.finish(request)) setLoading(false);
    }
  }, [addToast, page, search, tab, requestGate]);

  useEffect(() => {
    requestGate.invalidate();
    setLastRefresh(null);
    setPagination(null);
    setLoadError(false);
    setUnreachable([]);
    setLoading(true);
    const timer = setTimeout(() => loadData(), search ? 300 : 0);
    const interval = setInterval(() => loadData(true), 30000);
    return () => { clearTimeout(timer); clearInterval(interval); requestGate.invalidate(); };
  }, [loadData, requestGate, search]);

  function formatDate(d: string) {
    return formatWIB(d, 'dd MMM yyyy');
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-foreground flex items-center gap-2">
            <Monitor className="w-5 h-5 text-brand-500" />
            مراقبة المشتركين
          </h1>
          <p className="text-xs text-muted-foreground mt-0.5">
            حالة اتصال المشتركين · تحديث تلقائي كل 30 ثانية
            {lastRefresh && (
              <span className="ml-1.5 text-muted-foreground">
                (آخر تحديث ناجح: {formatWIB(lastRefresh, 'HH:mm')})
              </span>
            )}
          </p>
        </div>
        <button
          onClick={() => loadData()}
          disabled={loading}
          className="flex touch-target items-center gap-2 px-3 py-2 text-xs font-semibold bg-muted hover:bg-accent text-slate-700 dark:text-rose-200 border border-slate-200 dark:border-brand-500/30 rounded-xl transition"
        >
          <RefreshCcw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          تحديث
        </button>
      </div>

      {loadError && <div role="alert" className="rounded-xl border border-destructive/30 p-3 text-sm text-destructive">
        {denied ? 'تحقّق من منطقة العمل والراوترات المخصصة لحسابك.' : lastRefresh ? 'تعذر تحديث المراقبة. البيانات المعروضة من آخر تحديث ناجح وليست حالة لحظية.' : 'تعذر تحميل بيانات المراقبة.'}
        <button type="button" onClick={() => loadData()} className="touch-target ms-2 underline font-semibold">إعادة المحاولة</button>
      </div>}
      <UnreachableNotice routers={unreachable} />

      {/* Stats cards */}
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
        {[
          {
            label: 'المتصلون',
            value: stats.online,
            icon: <Wifi className="w-4 h-4" />,
            color: 'text-green-500 bg-green-500/10 border-green-500/30',
            pulse: true,
          },
          {
            label: 'المعزولون',
            value: stats.isolated,
            icon: <AlertTriangle className="w-4 h-4" />,
            color: 'text-red-500 bg-red-500/10 border-red-500/30',
            pulse: false,
          },
          {
            label: 'غير المتصلين',
            value: stats.offline,
            icon: <WifiOff className="w-4 h-4" />,
            color: 'text-slate-500 bg-slate-500/10 border-slate-500/30',
            pulse: false,
          },
          {
            label: 'غير معروف',
            value: stats.unknown,
            icon: <AlertTriangle className="w-4 h-4" />,
            color: 'text-amber-500 bg-amber-500/10 border-amber-500/30',
            pulse: false,
          },
          {
            label: 'الاشتراكات النشطة',
            value: stats.active,
            icon: <Activity className="w-4 h-4" />,
            color: 'text-brand-500 bg-brand-500/10 border-brand-500/30',
            pulse: false,
          },
          {
            label: 'إجمالي المشتركين',
            value: stats.total,
            icon: <Users className="w-4 h-4" />,
            color: 'text-primary bg-primary/10 border-border',
            pulse: false,
          },
        ].map((s) => (
          <div
            key={s.label}
            className="bg-card/60 rounded-2xl border border-border/50 p-4"
          >
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs text-muted-foreground">{s.label}</p>
                <p className="text-2xl font-bold text-foreground">{lastRefresh ? s.value : '—'}</p>
              </div>
              <div className={`p-2.5 rounded-xl border flex items-center justify-center ${s.color} relative`}>
                {s.icon}
                {lastRefresh && !loadError && s.pulse && s.value > 0 && (
                  <span className="absolute top-0.5 right-0.5 w-2 h-2 bg-green-400 rounded-full animate-pulse" />
                )}
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Tab selector */}
      <div className="flex gap-2 bg-muted rounded-2xl p-1.5 w-fit">
        <button
          onClick={() => { setPage(1); setTab('online'); }}
          className={`flex touch-target items-center gap-2 px-4 py-2 text-xs font-bold rounded-xl transition ${
            tab === 'online'
              ? 'bg-card text-green-600 dark:text-rose-200 shadow-sm border border-green-200 dark:border-brand-500/30'
              : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          <Wifi className="w-3.5 h-3.5" />
          متصلون ({lastRefresh ? stats.online : '—'})
        </button>
        <button
          onClick={() => { setPage(1); setTab('isolated'); }}
          className={`flex touch-target items-center gap-2 px-4 py-2 text-xs font-bold rounded-xl transition ${
            tab === 'isolated'
              ? 'bg-card text-red-600 dark:text-red-400 shadow-sm border border-red-200 dark:border-red-500/30'
              : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          <WifiOff className="w-3.5 h-3.5" />
          معزولون ({lastRefresh ? stats.isolated : '—'})
        </button>
      </div>

      <input type="search" aria-label="بحث في جميع الصفحات" maxLength={191}
        value={search} onChange={e => { setPage(1); setSearch(e.target.value); }}
        placeholder="الاسم أو اسم المستخدم أو الهاتف أو رقم المشترك أو IP"
        className="touch-target rounded-xl border border-border bg-card px-3 w-full text-sm text-foreground" />
      {lastRefresh && pagination && <>
        <p role="status" className="text-sm text-muted-foreground">النتائج المطابقة {pagination.total}</p>
        <Pagination touch {...pagination} disabled={loading} onPageChange={setPage} />
      </>}
      {loading && !lastRefresh ? (
        <div className="flex items-center justify-center py-16">
          <Loader2 className="w-8 h-8 animate-spin text-brand-500" />
        </div>
      ) : !lastRefresh ? null : tab === 'online' ? (
        /* Online sessions table */
        <>
          {sessions.length === 0 ? (
            <div className="text-center py-16">
              <WifiOff className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto mb-3" />
              <p className="text-sm text-muted-foreground/70">{search ? 'لا توجد جلسات مطابقة للبحث' : 'لا توجد جلسات اتصال في آخر تحديث ناجح'}</p>
            </div>
          ) : (
            <div className="bg-card/60 rounded-2xl border border-border/50 overflow-hidden">
              {/* Mobile Card View */}
            <div className="block md:hidden divide-y divide-slate-100 dark:divide-slate-700/30">
              {sessions.map((s) => (
                <div key={s.uniqueId} className="p-3 space-y-2 hover:bg-slate-50/50 dark:hover:bg-slate-700/20 transition-colors">
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-2 h-2 bg-green-400 rounded-full flex-shrink-0 mt-1" />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-foreground truncate">{s.customerName ?? s.username}</p>
                        <p className="text-xs font-mono text-brand-500 dark:text-rose-200">{s.username} <SourceBadge source={s.source} /></p>
                        {s.customerPhone && (
                          <p className="text-xs text-muted-foreground flex items-center gap-0.5">
                            <Phone className="w-2.5 h-2.5" />{s.customerPhone}
                          </p>
                        )}
                      </div>
                    </div>
                    <span className="text-xs font-semibold text-amber-600 dark:text-amber-400 whitespace-nowrap">{monitorDuration(s.uptimeSec)}</span>
                  </div>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs ml-4">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">IP:</span>
                      <span className="font-mono text-foreground">{s.framedIp}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">الراوتر:</span>
                      <span className="text-muted-foreground truncate ml-1">{s.routerName ?? s.nasIp}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">↓ تنزيل:</span>
                      <span className="font-semibold text-green-600 dark:text-green-400">{s.download}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">↑ رفع:</span>
                      <span className="font-semibold text-blue-600 dark:text-blue-400">{s.upload}</span>
                    </div>
                    {s.areaName && (
                      <div className="col-span-2 flex items-center gap-1 text-muted-foreground">
                        <MapPin className="w-2.5 h-2.5" /><span>{s.areaName}</span>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Table */}
            <div className="overflow-x-auto hidden md:block">
                <table className="ao-table w-full">
                  <thead>
                    <tr className="bg-input/50 border-b border-border/50">
                      <th className="text-start px-4 py-3 text-[11px] font-bold text-muted-foreground">
                        المشترك / اسم المستخدم
                      </th>
                      <th className="text-start px-4 py-3 text-[11px] font-bold text-muted-foreground">
                        IP / الراوتر
                      </th>
                      <th className="text-start px-4 py-3 text-[11px] font-bold text-muted-foreground">
                        <Clock className="w-3 h-3 inline mr-1" />مدة الاتصال
                      </th>
                      <th className="text-start px-4 py-3 text-[11px] font-bold text-muted-foreground">
                        <Download className="w-3 h-3 inline mr-1" />التنزيل
                      </th>
                      <th className="text-start px-4 py-3 text-[11px] font-bold text-muted-foreground">
                        <Upload className="w-3 h-3 inline mr-1" />الرفع
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-700/30">
                    {sessions.map((s) => (
                      <tr
                        key={s.uniqueId}
                        className="transition-colors hover:bg-slate-50/50 dark:hover:bg-slate-700/20"
                      >
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <span className="w-2 h-2 bg-green-400 rounded-full flex-shrink-0" />
                            <div>
                              <p className="text-xs font-semibold text-foreground">
                                {s.customerName ?? s.username}
                              </p>
                              <p className="text-xs text-brand-500 dark:text-rose-200 font-mono">{s.username} <SourceBadge source={s.source} /></p>
                              {s.customerPhone && (
                                <p className="text-xs text-muted-foreground flex items-center gap-0.5">
                                  <Phone className="w-2.5 h-2.5" />
                                  {s.customerPhone}
                                </p>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <p className="text-xs font-mono text-foreground">{s.framedIp}</p>
                          <p className="text-xs text-muted-foreground">{s.routerName ?? s.nasIp}</p>
                          {s.areaName && (
                            <p className="text-xs text-muted-foreground flex items-center gap-0.5">
                              <MapPin className="w-2.5 h-2.5" />
                              {s.areaName}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <span className="text-xs font-semibold text-amber-600 dark:text-amber-400">
                            {monitorDuration(s.uptimeSec)}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <span className="text-xs font-semibold text-green-600 dark:text-green-400">
                            {s.download}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <span className="text-xs font-semibold text-blue-600 dark:text-blue-400">
                            {s.upload}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      ) : (
        /* Isolated customers */
        <>
          {isolatedCustomers.length === 0 ? (
            <div className="text-center py-16">
              <Wifi className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto mb-3" />
              <p className="text-sm text-muted-foreground/70">لا يوجد مشتركون معزولون في آخر تحديث ناجح</p>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {isolatedCustomers.map((c) => (
                <div
                  key={c.id}
                  className="bg-card/60 rounded-2xl border border-red-200 dark:border-red-500/20 p-4"
                >
                  <div className="flex items-start gap-3">
                    <div className="p-2 bg-red-50 dark:bg-red-500/10 rounded-xl border border-red-200 dark:border-red-500/20 flex-shrink-0 flex items-center justify-center">
                      <WifiOff className="w-4 h-4 text-red-500" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-semibold text-foreground truncate">
                        {c.name}
                      </p>
                      <p className="text-xs font-mono text-primary">{c.username}</p>
                      <p className="text-xs text-muted-foreground flex items-center gap-0.5 mt-0.5">
                        <Phone className="w-2.5 h-2.5" />
                        {c.phone}
                      </p>
                    </div>
                  </div>
                  <div className="mt-3 pt-3 border-t border-red-100 dark:border-red-500/10 space-y-1">
                    {c.profile && (
                      <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                        <Package className="w-3 h-3 flex-shrink-0" />
                        <span>{c.profile.name}</span>
                      </div>
                    )}
                    {c.area && (
                      <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                        <MapPin className="w-3 h-3 flex-shrink-0" />
                        <span>{c.area.name}</span>
                      </div>
                    )}
                    {c.expiredAt && (
                      <div className="flex items-center gap-1.5 text-[11px] text-red-500 dark:text-red-400">
                        <AlertTriangle className="w-3 h-3 flex-shrink-0" />
                        <span>انتهاء الصلاحية: {formatDate(c.expiredAt)}</span>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
