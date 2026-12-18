'use client';

export const dynamic = 'force-dynamic';

import { useState, useEffect, useCallback, useRef } from 'react';
import {
  Users,
  Search,
  RefreshCcw,
  Loader2,
  Wifi,
  WifiOff,
  AlertTriangle,
  Clock,
  CalendarDays,
  X,
  MapPin,
  Phone,
  Navigation,
  List,
  Map as MapIcon,
} from 'lucide-react';
import nextDynamic from 'next/dynamic';
import CustomerDetailSheet from '@/components/field/CustomerDetailSheet';
import { mapsLinks, type MapPoint } from '@/components/field/CustomerMap';
import { useToast } from '@/components/cyberpunk/CyberToast';
import { formatWIB } from '@/lib/timezone';
import { useTranslation } from '@/hooks/useTranslation';
import { apiAdmin } from '@/lib/api';
import { Pagination } from '@/components/Pagination';
import { createMonitorRequestGate } from '@/lib/monitor-request-gate';
import { validCustomerCoordinates } from '@/lib/customer-map-coordinates';

interface Customer {
  id: string;
  username: string;
  customerId: string | null;
  name: string;
  phone: string;
  email: string | null;
  address: string | null;
  status: string;
  paymentStatus?: 'paid' | 'unpaid' | 'overdue';
  subscriptionType: string;
  expiredAt: string | null;
  createdAt: string;
  latitude: number | null;
  longitude: number | null;
  connectionType: string | null;
  installDate: string | null;
  profile: {
    id: string;
    name: string;
    price: number;
    downloadSpeed: number;
    uploadSpeed: number;
  } | null;
  area: { id: string; name: string } | null;
  router: { id: string; name: string } | null;
}

const STATUS_CONFIG: Record<string, { dot: string; badge: string; icon: React.ReactNode }> = {
  active: {
    dot: 'bg-green-400',
    badge: 'bg-green-50 dark:bg-green-500/15 text-green-700 dark:text-green-400 border border-green-200 dark:border-green-500/30',
    icon: <Wifi className="w-3 h-3" />,
  },
  isolated: {
    dot: 'bg-red-400',
    badge: 'bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-400 border border-red-200 dark:border-red-500/30',
    icon: <WifiOff className="w-3 h-3" />,
  },
  stopped: {
    dot: 'bg-slate-400',
    badge: 'bg-muted/60 text-muted-foreground border border-border/40',
    icon: <AlertTriangle className="w-3 h-3" />,
  },
  blocked: {
    dot: 'bg-orange-400',
    badge: 'bg-orange-50 dark:bg-orange-500/15 text-orange-700 dark:text-orange-400 border border-orange-200 dark:border-orange-500/30',
    icon: <AlertTriangle className="w-3 h-3" />,
  },
  expired: {
    dot: 'bg-amber-400',
    badge: 'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-500/30',
    icon: <Clock className="w-3 h-3" />,
  },
};

const STATUS_FILTERS = ['active', 'isolated', 'stopped', 'blocked', 'expired'] as const;

const CustomerMap = nextDynamic(() => import('@/components/field/CustomerMap'), { ssr: false });

const toneOf = (status: string): MapPoint['tone'] =>
  status === 'active' ? 'green' : status === 'isolated' || status === 'suspended' ? 'red' : status === 'expired' || status === 'blocked' ? 'amber' : 'slate';

function formatIDR(n: number) {
  return `${Math.round(Number(n) || 0).toLocaleString('en-US')} ر.ي`;
}

function formatDate(d: string) {
  return formatWIB(d, 'dd MMM yyyy');
}

function isNearExpiry(d: string | null) {
  if (!d) return false;
  return (new Date(d).getTime() - Date.now()) / 86400000 <= 7;
}

export default function TechnicianCustomersPage() {
  const { t } = useTranslation();
  const { addToast } = useToast();

  const STATUS_LABEL: Record<string, string> = {
    active: t('techPortal.active'),
    isolated: t('techPortal.isolated'),
    stopped: t('techPortal.stopped'),
    blocked: t('techPortal.blocked'),
    expired: t('techPortal.expired'),
  };

  const [customers, setCustomers] = useState<Customer[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState(false);
  const listGate = useRef(createMonitorRequestGate()).current;
  const mapGate = useRef(createMonitorRequestGate()).current;
  const [search, setSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const LIMIT = 30;

  const loadCustomers = useCallback(async () => {
    const request = listGate.begin();
    if (request === null) return;
    setLoading(true);
    setListError(false);
    try {
      const p = new URLSearchParams({ page: String(page), limit: String(LIMIT) });
      if (search) p.set('search', search);
      if (filterStatus) p.set('status', filterStatus);
      const data = await apiAdmin<{ users: Customer[]; total: number; pages: number }>(`/api/technician/customers?${p}`);
      if (!listGate.current(request)) return;
      if (!Array.isArray(data.users) || !Number.isFinite(data.total) || !Number.isFinite(data.pages)) throw new Error('استجابة غير صالحة');
      setCustomers(data.users);
      setTotal(data.total);
      setPages(data.pages);
    } catch {
      if (!listGate.current(request)) return;
      setListError(true);
      addToast({ type: 'error', title: t('techPortal.failedLoadCustomers') });
    } finally {
      if (listGate.finish(request)) setLoading(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, search, filterStatus, addToast]);

  useEffect(() => { loadCustomers(); return () => listGate.invalidate(); }, [loadCustomers, listGate]);

  // Map view: all matching customers with coordinates, not just this page.
  const [view, setView] = useState<'list' | 'map'>('list');
  const [mapCustomers, setMapCustomers] = useState<Customer[]>([]);
  const [mapLoading, setMapLoading] = useState(false);
  const [mapTruncated, setMapTruncated] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const [detail, setDetail] = useState<Customer | null>(null);

  const loadMap = useCallback(async () => {
    const request = mapGate.begin();
    if (request === null) return;
    setMapLoading(true);
    setMapError(null);
    try {
      const p = new URLSearchParams({ map: '1' });
      if (search) p.set('search', search);
      if (filterStatus) p.set('status', filterStatus);
      const data = await apiAdmin<{ points: Customer[]; truncated?: boolean }>(`/api/technician/customers?${p}`);
      if (!mapGate.current(request)) return;
      if (!Array.isArray(data.points)) throw new Error('استجابة الخريطة غير صالحة');
      setMapCustomers(data.points);
      setMapTruncated(data.truncated === true);
    } catch (e: unknown) {
      if (mapGate.current(request)) setMapError(e instanceof Error ? e.message : 'تعذر تحميل خريطة المشتركين');
    } finally {
      if (mapGate.finish(request)) setMapLoading(false);
    }
  }, [search, filterStatus]);

  useEffect(() => {
    if (view === 'map') loadMap();
    else setMapLoading(false);
    return () => mapGate.invalidate();
  }, [view, loadMap, mapGate]);

  const mapPoints: MapPoint[] = mapCustomers.filter(c => validCustomerCoordinates(c.latitude, c.longitude)).map((c) => ({
    id: c.id,
    name: c.name || c.username,
    subtitle: [c.profile?.name, c.area?.name].filter(Boolean).join(' · '),
    lat: c.latitude as number,
    lng: c.longitude as number,
    tone: toneOf(c.status),
  }));

  const openDetail = (c: Customer) => setDetail(c);
  const nameButton = (c: Customer, className = '') => (
    <button
      type="button"
      onClick={() => openDetail(c)}
      className={`text-left font-semibold text-foreground text-[13px] hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded ${className}`}
    >
      {c.name}
    </button>
  );

  return (
    <div className="p-4 lg:p-6 space-y-4">

      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="salfanet-page-title">
            {t('techPortal.customers')}
          </h1>
          <p className="text-xs text-muted-foreground/70 mt-0.5">
            {total.toLocaleString('en-US')} {t('techPortal.customersSubtitle')}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex rounded-xl border border-border bg-card p-0.5" role="group" aria-label="طريقة العرض">
            {([['list', 'القائمة', List], ['map', 'الخريطة', MapIcon]] as const).map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                aria-pressed={view === key}
                onClick={() => setView(key)}
                className={`h-9 pointer-coarse:h-11 px-3 inline-flex items-center gap-1.5 rounded-lg text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${view === key ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'}`}
              >
                <Icon className="w-3.5 h-3.5" /> {label}
              </button>
            ))}
          </div>
          <button
            onClick={view === 'map' ? loadMap : loadCustomers}
            disabled={loading || mapLoading}
            aria-label={t('techPortal.refresh')}
            className="flex items-center gap-1.5 px-3 h-9 pointer-coarse:h-11 text-xs font-semibold bg-card hover:bg-muted text-muted-foreground border border-border rounded-xl transition"
          >
            <RefreshCcw className={`w-3.5 h-3.5 ${loading || mapLoading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">{t('techPortal.refresh')}</span>
          </button>
        </div>
      </div>

      {/* Search + Filter */}
      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
          <input
            value={search}
            onChange={(e) => { setPage(1); setSearch(e.target.value); }}
            placeholder={t('techPortal.searchCustomer')}
            className="w-full pl-9 pr-8 py-2.5 text-sm bg-card border border-border rounded-xl text-foreground placeholder-slate-400 focus:outline-none focus:border-border focus:ring-1 focus:ring-primary/20 transition"
          />
          {search && (
            <button onClick={() => { setPage(1); setSearch(''); }} className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 hover:bg-slate-100 dark:hover:bg-white/10 rounded-full transition" aria-label="مسح البحث">
              <X className="w-3 h-3 text-slate-400" />
            </button>
          )}
        </div>
        <select
          value={filterStatus}
          onChange={(e) => { setPage(1); setFilterStatus(e.target.value); }}
          className="px-3 py-2.5 text-sm bg-card border border-border rounded-xl text-foreground focus:outline-none focus:border-border transition sm:w-40"
        >
          <option value="">{t('techPortal.allStatus')}</option>
          {STATUS_FILTERS.map((s) => (
            <option key={s} value={s}>{STATUS_LABEL[s]}</option>
          ))}
        </select>
      </div>

      {/* Active filter pill */}
      {filterStatus && (
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground/70">التصفية:</span>
          <button
            onClick={() => { setPage(1); setFilterStatus(''); }}
            className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-full ${STATUS_CONFIG[filterStatus]?.badge ?? ''}`}
          >
            {STATUS_CONFIG[filterStatus]?.icon}
            {STATUS_LABEL[filterStatus]}
            <X className="w-2.5 h-2.5 ml-0.5" />
          </button>
        </div>
      )}

      {view === 'map' ? (
        <section aria-label="خريطة المشتركين">
          {mapLoading ? (
            <div className="flex items-center justify-center py-20 gap-2 text-sm text-muted-foreground"><Loader2 className="w-4 h-4 animate-spin" /> جارٍ تحميل الخريطة...</div>
          ) : mapError ? (
            <div className="rounded-2xl border border-border bg-card p-6 text-center">
              <p className="text-sm font-semibold text-foreground">تعذر تحميل الخريطة</p>
              <p className="text-sm text-muted-foreground mt-1">{mapError}</p>
              <button type="button" onClick={loadMap} className="mt-3 h-10 px-4 rounded-xl border border-border text-sm font-medium hover:bg-muted">إعادة المحاولة</button>
            </div>
          ) : mapPoints.length === 0 ? (
            <div className="rounded-2xl border border-border bg-card p-8 text-center">
              <MapPin className="w-6 h-6 mx-auto text-muted-foreground" />
              <p className="text-sm font-semibold text-foreground mt-2">لا توجد مواقع صالحة للمشتركين</p>
              <p className="text-sm text-muted-foreground mt-1">أضف الإحداثيات عند تسجيل المشترك أو اطلب من الإدارة استكمالها.</p>
            </div>
          ) : (
            <>
              {mapTruncated && <p role="alert" className="mb-2 text-sm text-amber-600">الخريطة تعرض أول 5000 موقع مطابق. ضيّق البحث لعرض نتائج إضافية.</p>}
              <CustomerMap points={mapPoints} onSelect={(id) => setDetail(mapCustomers.find((c) => c.id === id) ?? null)} selectedId={detail?.id} className="h-[62dvh] min-h-[360px]" />
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-emerald-600" aria-hidden /> نشط</span>
                <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-red-600" aria-hidden /> معزول</span>
                <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-[#D97706]" aria-hidden /> منتهي / محظور</span>
                <span>{mapPoints.length} مشتركًا بإحداثيات صالحة. اضغط على النقطة للتفاصيل.</span>
              </div>
            </>
          )}
        </section>
      ) : loading ? (
        <div className="flex flex-col items-center justify-center py-20 gap-3">
          <Loader2 className="w-8 h-8 animate-spin text-primary" />
          <p className="text-xs text-slate-400 dark:text-muted-foreground/40">{t('techPortal.loading')}</p>
        </div>
      ) : listError ? (
        <div role="alert" className="rounded-xl border border-destructive/30 p-4 text-sm text-destructive">تعذر تحميل قائمة المشتركين. <button type="button" onClick={loadCustomers} className="ms-2 underline font-semibold">إعادة المحاولة</button></div>
      ) : customers.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 gap-3">
          <div className="w-14 h-14 rounded-2xl bg-slate-100 dark:bg-muted/60 flex items-center justify-center">
            <Users className="w-7 h-7 text-slate-300 dark:text-primary/30" />
          </div>
          <p className="text-sm text-slate-500 dark:text-muted-foreground/40">{t('techPortal.noData')}</p>
          {search && (
            <button onClick={() => { setPage(1); setSearch(''); }} className="text-xs text-primary hover:underline">
              مسح البحث
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Mobile Card View */}
          <div className="block md:hidden divide-y divide-slate-100 dark:divide-violet-500/8">
            {customers.map((c) => {
              const cfg = STATUS_CONFIG[c.status] ?? STATUS_CONFIG.stopped;
              const nearExpiry = isNearExpiry(c.expiredAt);
              return (
                <div key={c.id} className="p-3 space-y-2 hover:bg-slate-50 dark:hover:bg-primary/10 transition-colors">
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className={`w-1.5 h-8 rounded-full flex-shrink-0 ${cfg.dot}`} />
                      <div className="min-w-0">
                        {nameButton(c, 'block truncate max-w-full')}
                        <p className="text-[11px] font-mono text-sky-600 dark:text-brand-500 truncate">
                          {c.username}
                          {c.customerId && <span className="ml-1.5 text-primary/60">#{c.customerId}</span>}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 flex-shrink-0">
                      {c.paymentStatus && c.paymentStatus !== 'paid' && (
                        <span className={`inline-flex items-center px-2 py-0.5 text-[11px] font-bold rounded-full ${
                          c.paymentStatus === 'overdue'
                            ? 'bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-400 border border-red-200 dark:border-red-500/30'
                            : 'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-amber-500/30'
                        }`}>
                          {c.paymentStatus === 'overdue' ? 'متأخر السداد' : 'غير مدفوع'}
                        </span>
                      )}
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold rounded-full ${cfg.badge}`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${cfg.dot}`} />
                        {STATUS_LABEL[c.status] ?? c.status}
                      </span>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] ml-3.5">
                    <div className="flex items-center gap-1 text-muted-foreground/70">
                      <Phone className="w-2.5 h-2.5 flex-shrink-0" />
                      <span>{c.phone}</span>
                    </div>
                    {c.profile ? (
                      <div className="text-right">
                        <span className="font-medium text-foreground/80">{c.profile.name}</span>
                        <span className="text-slate-400 dark:text-muted-foreground/40 ml-1">{formatIDR(c.profile.price)}</span>
                      </div>
                    ) : <div />}
                    {c.area && (
                      <div className="flex items-center gap-1 text-slate-400 dark:text-muted-foreground/40">
                        <MapPin className="w-2.5 h-2.5 flex-shrink-0" />
                        <span className="truncate">{c.area.name}</span>
                      </div>
                    )}
                    {c.router && (
                      <div className="flex items-center gap-1 text-slate-400 dark:text-muted-foreground/35">
                        <Wifi className="w-2.5 h-2.5 flex-shrink-0" />
                        <span className="truncate">{c.router.name}</span>
                      </div>
                    )}
                    {c.expiredAt && (
                      <div className={`col-span-2 flex items-center gap-1 ${nearExpiry ? 'text-red-500 dark:text-red-400 font-semibold' : 'text-muted-foreground/70'}`}>
                        <CalendarDays className="w-3 h-3 flex-shrink-0" />
                        <span>انتهاء الصلاحية: {formatDate(c.expiredAt)}</span>
                      </div>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2 ml-3.5 pt-1">
                    <button type="button" onClick={() => openDetail(c)} className="h-10 rounded-xl border border-border text-xs font-semibold text-foreground hover:bg-muted">التفاصيل</button>
                    {c.latitude != null && c.longitude != null && validCustomerCoordinates(c.latitude, c.longitude)
                      ? <a href={mapsLinks(c.latitude, c.longitude).directions} target="_blank" rel="noopener noreferrer" className="h-10 inline-flex items-center justify-center gap-1.5 rounded-xl border border-border text-xs font-semibold text-foreground hover:bg-muted"><Navigation className="w-3.5 h-3.5" /> الاتجاهات</a>
                      : <span className="h-10 inline-flex items-center justify-center rounded-xl bg-muted text-[11px] text-muted-foreground">لا توجد إحداثيات صالحة</span>}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop Table */}
          <div className="bg-card rounded-2xl border border-border overflow-hidden hidden md:block">
            <div className="overflow-x-auto">
              <table className="ao-table w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-100 dark:border-border bg-input/40">
                    <th className="text-left px-4 py-3 text-[11px] font-semibold text-muted-foreground/70 whitespace-nowrap">
                      {t('techPortal.name')} / اسم المستخدم
                    </th>
                    <th className="text-left px-4 py-3 text-[11px] font-semibold text-muted-foreground/70 whitespace-nowrap">
                      {t('techPortal.phone')}
                    </th>
                    <th className="text-left px-4 py-3 text-[11px] font-semibold text-muted-foreground/70 whitespace-nowrap">
                      الباقة
                    </th>
                    <th className="text-left px-4 py-3 text-[11px] font-semibold text-muted-foreground/70 whitespace-nowrap">
                      المنطقة / الراوتر
                    </th>
                    <th className="text-left px-4 py-3 text-[11px] font-semibold text-muted-foreground/70 whitespace-nowrap">
                      الموقع
                    </th>
                    <th className="text-left px-4 py-3 text-[11px] font-semibold text-muted-foreground/70 whitespace-nowrap">
                      انتهاء الصلاحية
                    </th>
                    <th className="text-left px-4 py-3 text-[11px] font-semibold text-muted-foreground/70 whitespace-nowrap">
                      الحالة
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-violet-500/8">
                  {customers.map((c) => {
                    const cfg = STATUS_CONFIG[c.status] ?? STATUS_CONFIG.stopped;
                    const nearExpiry = isNearExpiry(c.expiredAt);
                    return (
                      <tr
                        key={c.id}
                        className="hover:bg-slate-50 dark:hover:bg-primary/10 transition-colors"
                      >
                        {/* Name + Username */}
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2.5">
                            <span className={`w-1.5 h-8 rounded-full flex-shrink-0 ${cfg.dot}`} />
                            <div className="min-w-0">
                              {nameButton(c, 'block truncate max-w-[160px]')}
                              <p className="text-[11px] font-mono text-sky-600 dark:text-brand-500 truncate">
                                {c.username}
                                {c.customerId && (
                                  <span className="ml-1.5 text-primary/60 dark:text-primary/50">
                                    #{c.customerId}
                                  </span>
                                )}
                              </p>
                            </div>
                          </div>
                        </td>

                        {/* Phone */}
                        <td className="px-4 py-3">
                          <span className="text-[12px] text-muted-foreground whitespace-nowrap truncate overflow-hidden">
                            {c.phone}
                          </span>
                        </td>

                        {/* Package */}
                        <td className="px-4 py-3">
                          {c.profile ? (
                            <div>
                              <p className="text-[12px] font-medium text-foreground/80 whitespace-nowrap">
                                {c.profile.name}
                              </p>
                              <p className="text-[11px] text-slate-400 dark:text-muted-foreground/40">
                                {formatIDR(c.profile.price)}
                              </p>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-300 dark:text-slate-600">-</span>
                          )}
                        </td>

                        {/* Area / Router */}
                        <td className="px-4 py-3">
                          <div className="flex flex-col gap-0.5">
                            {c.area && (
                              <div className="flex items-center gap-1 text-[11px] text-muted-foreground/70">
                                <MapPin className="w-2.5 h-2.5 flex-shrink-0" />
                                <span className="truncate max-w-[100px]">{c.area.name}</span>
                              </div>
                            )}
                            {c.router && (
                              <div className="flex items-center gap-1 text-[11px] text-slate-400 dark:text-muted-foreground/35">
                                <Wifi className="w-2.5 h-2.5 flex-shrink-0" />
                                <span className="truncate max-w-[100px]">{c.router.name}</span>
                              </div>
                            )}
                            {!c.area && !c.router && (
                              <span className="text-[11px] text-slate-300 dark:text-slate-600">-</span>
                            )}
                          </div>
                        </td>

                        {/* Location */}
                        <td className="px-4 py-3 whitespace-nowrap">
                          {c.latitude != null && c.longitude != null && validCustomerCoordinates(c.latitude, c.longitude) ? (
                            <>
                              <p className="text-[11px] text-muted-foreground tabular-nums">{c.latitude.toFixed(5)}, {c.longitude.toFixed(5)}</p>
                              <a href={mapsLinks(c.latitude, c.longitude).directions} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline">
                                <Navigation className="w-3 h-3" /> الاتجاهات
                              </a>
                            </>
                          ) : <span className="text-[11px] text-muted-foreground">غير متوفر</span>}
                        </td>

                        {/* Expiry */}
                        <td className="px-4 py-3 whitespace-nowrap">
                          {c.expiredAt ? (
                            <div className={`flex items-center gap-1 text-[12px] ${nearExpiry ? 'text-red-500 dark:text-red-400 font-semibold' : 'text-muted-foreground/70'}`}>
                              <CalendarDays className="w-3 h-3 flex-shrink-0" />
                              {formatDate(c.expiredAt)}
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-300 dark:text-slate-600">-</span>
                          )}
                        </td>

                        {/* Status badge */}
                        <td className="px-4 py-3">
                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold rounded-full ${cfg.badge}`}>
                            <span className={`w-1.5 h-1.5 rounded-full ${cfg.dot} flex-shrink-0`} />
                            {STATUS_LABEL[c.status] ?? c.status}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Pagination */}
          <Pagination
            page={page}
            totalPages={pages}
            total={total}
            limit={LIMIT}
            onPageChange={(p) => setPage(p)}
          />
        </>
      )}

      {detail && (
        <CustomerDetailSheet
          customer={detail}
          onClose={() => setDetail(null)}
        />
      )}
    </div>
  );
}
