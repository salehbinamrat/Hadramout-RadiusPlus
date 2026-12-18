'use client';

import { yemenMobile } from '@/lib/yemen-phone';
import { useState, useEffect, useCallback, useMemo } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import CustomerDetailSheet from '@/components/field/CustomerDetailSheet';
import { mapsLinks, type MapPoint } from '@/components/field/CustomerMap';
import { waLink, collectorWaText } from '@/components/field/whatsapp';
import { apiAdmin } from '@/lib/api/client';
import { formatWIB } from '@/lib/timezone';
import { ScopeFilter, scopeQuery, type ScopeValue } from '@/components/collector/ScopeFilter';
import { PageHeader, StatusPill, customerStatus, chipClass, LoadingState, ErrorState, EmptyState, ui, fmtRp, toneText } from '@/components/collector/ui';
import { Search, X, Users, Phone, MapPin, Router, Wifi, CalendarDays, MessageCircle, Receipt, ChevronUp, ChevronDown, ChevronsUpDown, ChevronLeft, ChevronRight, Map as MapIcon, List, Navigation } from 'lucide-react';
import { cn } from '@/lib/utils';

const CustomerMap = dynamic(() => import('@/components/field/CustomerMap'), { ssr: false });

interface Customer {
  id: string;
  username: string;
  name: string | null;
  customerId: string | null;
  phone: string | null;
  address: string | null;
  status: string;
  expiredAt: string | null;
  subscriptionType: string | null;
  connectionType: string | null;
  email: string | null;
  installDate: string | null;
  latitude: number | null;
  longitude: number | null;
  profile: { name: string; price: number } | null;
  area: { name: string } | null;
  router: { name: string } | null;
  unpaid_count: number;
  wa_message?: string | null;
  unpaid_amount: number;
  pay_status?: 'paid' | 'unpaid' | 'none';
  has_overdue?: boolean;
  last_paid_at?: string | null;
}

const STATUS = [
  { key: 'all', label: 'الكل' },
  { key: 'active', label: 'نشط' },
  { key: 'isolir', label: 'معزول' },
  { key: 'unpaid', label: 'غير مسدد' },
  { key: 'paid', label: 'مدفوع' },
] as const;

type SortKey = 'name' | 'customerId' | 'profile' | 'expiredAt' | 'unpaid' | 'status';

const isIsolir = (s: string) => s === 'isolated' || s === 'suspended';
const fmtDate = (d: string | null) => (d ? formatWIB(d, 'dd MMM yyyy') : '-');

/** Payment status of a customer's invoices, as the list and detail show it. */
const payStatus = (c: Customer): { tone: 'green' | 'red' | 'amber' | 'slate'; label: string } => {
  const s = c.pay_status ?? (c.unpaid_count > 0 ? 'unpaid' : 'none');
  if (s === 'unpaid') return c.has_overdue ? { tone: 'red', label: 'متأخر' } : { tone: 'amber', label: 'غير مسدد' };
  if (s === 'paid') return { tone: 'green', label: 'مدفوع' };
  return { tone: 'slate', label: 'لا يوجد فاتورة' };
};


const sortValue = (c: Customer, key: SortKey): string | number => {
  switch (key) {
    case 'customerId': return c.customerId || c.username;
    case 'profile': return c.profile?.price ?? -1;
    case 'expiredAt': return c.expiredAt ? new Date(c.expiredAt).getTime() : Number.MAX_SAFE_INTEGER;
    case 'unpaid': return c.unpaid_amount;
    case 'status': return customerStatus(c.status).label;
    default: return (c.name || c.username).toLowerCase();
  }
};

// The customers in the area / routers an admin assigned to this collector
// (Kelola Kolektor), not only those with an open invoice (that is Tagihan).
// Wide screens get a sortable table like the admin panel; phones get cards,
// since nine columns cannot be read at 390px.
export default function CollectorCustomersPage() {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [scope, setScope] = useState<ScopeValue>({ areaId: '', routerId: '' });
  const [status, setStatus] = useState<(typeof STATUS)[number]['key']>('all');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'name', dir: 1 });
  const [pageSize, setPageSize] = useState(25);
  const [page, setPage] = useState(1);
  const [assigned, setAssigned] = useState('');
  const [view, setView] = useState<'table' | 'map'>('table');
  const [detailId, setDetailId] = useState<string | null>(null);
  const [company, setCompany] = useState('');

  useEffect(() => {
    fetch('/api/public/company')
      .then((r) => r.json())
      .then((d) => { if (d.success && d.company?.name) setCompany(d.company.name); })
      .catch(() => {});
  }, []);

  useEffect(() => {
    apiAdmin<{ collector?: { scopeLabel?: string } }>('/api/collector/auth/session')
      .then((d) => setAssigned(d.collector?.scopeLabel || ''))
      .catch(() => {});
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await apiAdmin<{ users: Customer[] }>(`/api/collector/users?filter=all${scopeQuery(scope)}`);
      setCustomers(res.users || []);
    } catch (e: unknown) {
      setLoadError(e instanceof Error ? e.message : 'تعذر تحميل قائمة المشتركين');
    } finally {
      setLoading(false);
    }
  }, [scope]);

  useEffect(() => { loadData(); }, [loadData]);
  useEffect(() => { setPage(1); }, [status, search, scope, pageSize, sort]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = customers.filter((c) => {
      if (status === 'active' && c.status !== 'active') return false;
      if (status === 'isolir' && !isIsolir(c.status)) return false;
      if (status === 'unpaid' && !(c.unpaid_count > 0)) return false;
      if (status === 'paid' && c.pay_status !== 'paid') return false;
      if (!q) return true;
      return [c.name, c.username, c.customerId, c.phone, c.address].some((v) => (v || '').toLowerCase().includes(q));
    });
    return [...rows].sort((a, b) => {
      const va = sortValue(a, sort.key);
      const vb = sortValue(b, sort.key);
      return (va < vb ? -1 : va > vb ? 1 : 0) * sort.dir;
    });
  }, [customers, status, search, sort]);

  const counts = useMemo(() => ({
    all: customers.length,
    active: customers.filter((c) => c.status === 'active').length,
    isolir: customers.filter((c) => isIsolir(c.status)).length,
    unpaid: customers.filter((c) => c.unpaid_count > 0).length,
    paid: customers.filter((c) => c.pay_status === 'paid').length,
  }), [customers]);

  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const shown = filtered.slice((page - 1) * pageSize, page * pageSize);
  const totalUnpaid = filtered.reduce((s, c) => s + c.unpaid_amount, 0);

  // The map shows every filtered customer that has coordinates, not just one page.
  const mapPoints: MapPoint[] = useMemo(() => filtered
    .filter((c) => c.latitude != null && c.longitude != null)
    .map((c) => {
      const st = customerStatus(c.status);
      return {
        id: c.id,
        name: c.name || c.username,
        subtitle: c.unpaid_count > 0 ? `متأخرات ${fmtRp(c.unpaid_amount)}` : st.label,
        lat: c.latitude as number,
        lng: c.longitude as number,
        tone: c.unpaid_count > 0 ? 'red' : st.tone === 'green' ? 'green' : st.tone === 'red' ? 'red' : 'slate',
      };
    }), [filtered]);
  const detail = detailId ? customers.find((c) => c.id === detailId) || null : null;

  const nameButton = (c: Customer, className?: string) => (
    <button type="button" onClick={() => setDetailId(c.id)} className={cn('text-left font-semibold text-foreground hover:text-blue-700 dark:hover:text-blue-400 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded', className)}>
      {c.name || c.username}
    </button>
  );

  const toggleSort = (key: SortKey) => setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: 1 }));

  const SortHead = ({ k, children, className }: { k: SortKey; children: React.ReactNode; className?: string }) => {
    const active = sort.key === k;
    const Icon = !active ? ChevronsUpDown : sort.dir === 1 ? ChevronUp : ChevronDown;
    return (
      <th scope="col" aria-sort={active ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'} className={cn('px-3 py-2.5 text-left font-medium', className)}>
        <button type="button" onClick={() => toggleSort(k)} className="inline-flex items-center gap-1 -mx-1 px-1 py-0.5 rounded-md hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600">
          {children} <Icon className={cn('w-3.5 h-3.5', !active && 'opacity-50')} />
        </button>
      </th>
    );
  };

  // Labelled buttons: an icon alone did not say what a tap would do.
  // In the table they sit in a row, and from lg up they move under the number
  // in the اتصال column; on phone cards they share a full row.
  const actions = (c: Customer, layout: 'row' | 'grid' = 'row') => {
    const btn = cn(ui.btnSecondary, 'h-[36px] px-3 text-xs pointer-coarse:h-[44px] whitespace-nowrap', layout === 'grid' ? 'w-full px-2' : 'lg:hidden');
    const who = c.name || c.username;
    return (
      <div className={layout === 'grid' ? 'grid grid-cols-3 gap-2' : 'flex items-center justify-end gap-1.5'}>
        {c.unpaid_count > 0 && (
          <Link href={`/collector/billing?q=${encodeURIComponent(c.username)}`} className={cn(ui.btnPrimary, 'h-[36px] px-3 text-xs pointer-coarse:h-[44px] whitespace-nowrap', layout === 'grid' && 'w-full px-2')} title={`فتح فاتورة ${who}`}>
            <Receipt className="w-3.5 h-3.5 shrink-0" /> تحصيل
          </Link>
        )}
        {c.phone && (
          <>
            <a href={`tel:${c.phone}`} className={btn} title={`الهاتف ${who} (${c.phone})`}>
              <Phone className="w-3.5 h-3.5 shrink-0" /> اتصال
            </a>
            {yemenMobile(c.phone) && <a href={waLink(c.phone, collectorWaText(c, company))} target="_blank" rel="noopener noreferrer" className={btn} title={`إرسال رسالة واتساب إلى ${who} (${c.phone})`}>
              <MessageCircle className={cn('w-3.5 h-3.5 shrink-0', toneText('green'))} /> WhatsApp
            </a>}
          </>
        )}
      </div>
    );
  };

  return (
    <div>
      <PageHeader
        title="المشترك"
        description={assigned ? <>نطاق العمل: <span className="font-medium text-foreground">{assigned}</span></> : 'المشتركون حسب المنطقة والراوتر/NAS المخصص لك من الإدارة'}
      />

      <div className="flex flex-col lg:flex-row lg:items-center gap-3 mb-4">
        <div className="relative lg:w-96">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className={cn(ui.input, 'pl-9 pr-11')}
            placeholder="البحث بالاسم أو المعرّف أو اسم المستخدم أو الهاتف, عنوان"
            aria-label="ابحث عن مشترك"
          />
          {search && (
            <button type="button" aria-label="مسح البحث" onClick={() => setSearch('')} className="absolute right-0 top-0 h-[40px] pointer-coarse:h-[44px] w-[40px] pointer-coarse:w-[44px] flex items-center justify-center text-muted-foreground hover:text-foreground">
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        <div className="flex gap-2 flex-wrap pb-1 lg:pb-0" role="group" aria-label="Filter status">
          {STATUS.map((s) => (
            <button key={s.key} type="button" aria-pressed={status === s.key} onClick={() => setStatus(s.key)} className={chipClass(status === s.key)}>
              {s.label} <span className="opacity-75">{counts[s.key]}</span>
            </button>
          ))}
        </div>
      </div>

      <ScopeFilter value={scope} onChange={setScope} />

      {loading ? (
        <LoadingState label="جاري تحميل المشتركين..." />
      ) : loadError ? (
        <ErrorState message={loadError} onRetry={loadData} />
      ) : customers.length === 0 ? (
        <EmptyState icon={<Users className="w-5 h-5" />} title="لا يوجد مشتركون في نطاق عملك" hint="اطلب من الإدارة مراجعة المناطق والراوترات المخصصة لك في إدارة المحصّلين." />
      ) : filtered.length === 0 ? (
        <EmptyState icon={<Search className="w-5 h-5" />} title="لا يوجد مطابقة" hint="غيّر كلمة البحث أو اختر عرض الكل." />
      ) : (
        <>
          <div className="flex items-center justify-between gap-3 mb-2 text-sm">
            <p className="text-muted-foreground">
              {filtered.length} مشترك
              {totalUnpaid > 0 && <> · متأخرات <span className={cn('font-semibold', toneText('red'))}>{fmtRp(totalUnpaid)}</span></>}
            </p>
            <div className="flex items-center gap-3">
              {view === 'table' && (
                <label className="hidden md:flex items-center gap-2 text-muted-foreground">
                  عدد الصفوف في الصفحة
                  <select value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))} className="h-[36px] rounded-xl border border-border bg-card px-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600">
                    {[25, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                </label>
              )}
              <div className="flex rounded-xl border border-border bg-card p-0.5" role="group" aria-label="طريقة العرض">
                {([['table', 'قائمة', List], ['map', 'الخريطة', MapIcon]] as const).map(([key, label, Icon]) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={view === key}
                    onClick={() => setView(key)}
                    className={cn(
                      'h-[36px] pointer-coarse:h-[44px] px-3 inline-flex items-center gap-1.5 rounded-lg text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600',
                      view === key ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    <Icon className="w-4 h-4" /> {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {view === 'map' ? (
            <section aria-label="خريطة المشتركين">
              {mapPoints.length > 0 ? (
                <>
                  <CustomerMap points={mapPoints} onSelect={setDetailId} selectedId={detailId} className="h-[60dvh] min-h-[360px]" />
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-red-600" aria-hidden /> عليه متأخرات أو معزول</span>
                    <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-emerald-600" aria-hidden /> نشط بدون متأخرات</span>
                    <span>اضغط على النقطة لعرض تفاصيل المشترك.</span>
                  </div>
                </>
              ) : (
                <EmptyState icon={<MapPin className="w-5 h-5" />} title="لا يوجد مشترك بإحداثيات مسجلة" hint="تُضاف الإحداثيات من قِبل الإدارة أو الفني في بيانات المشترك." />
              )}
              {filtered.length > mapPoints.length && mapPoints.length > 0 && (
                <p className="mt-1 text-xs text-muted-foreground">{filtered.length - mapPoints.length} مشترك بدون إحداثيات ولا يظهر على الخريطة.</p>
              )}
            </section>
          ) : (
          <>
          {/* Table: tablets and up */}
          <div className={cn(ui.card, 'hidden md:block overflow-x-auto')}>
            <table className="ao-table w-full text-[13px]">
              <thead className="border-b border-border bg-muted/50 text-[13px] text-muted-foreground">
                <tr>
                  <SortHead k="customerId" className="w-36">رقم الخدمة</SortHead>
                  <SortHead k="name">المشترك</SortHead>
                  <SortHead k="profile" className="hidden lg:table-cell">الباقة</SortHead>
                  <th scope="col" className="px-3 py-2.5 text-left font-medium hidden xl:table-cell">Router / Area</th>
                  <th scope="col" className="px-3 py-2.5 text-left font-medium hidden lg:table-cell">الموقع</th>
                  <th scope="col" className="px-3 py-2.5 text-left font-medium hidden lg:table-cell">الهاتف</th>
                  <SortHead k="expiredAt" className="hidden xl:table-cell">نشط s/d</SortHead>
                  <SortHead k="status">Status</SortHead>
                  <SortHead k="unpaid">الدفع</SortHead>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">الإجراء</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {shown.map((c) => {
                  const st = customerStatus(c.status);
                  return (
                    <tr key={c.id} className="hover:bg-muted/40 align-top">
                      <td className="px-3 py-3 text-muted-foreground tabular-nums">
                        <p className="text-foreground font-medium">{c.customerId || '-'}</p>
                        <p className="break-all">{c.username}</p>
                      </td>
                      <td className="px-3 py-3 min-w-[12rem]">
                        {nameButton(c)}
                        {c.address && <p className="text-xs text-muted-foreground line-clamp-1 max-w-xs" title={c.address}>{c.address}</p>}
                        {/* Columns hidden below lg/xl fold into the name cell. */}
                        <p className="text-xs text-muted-foreground lg:hidden">{[c.profile?.name, c.phone].filter(Boolean).join(' · ')}</p>
                      </td>
                      <td className="px-3 py-3 hidden lg:table-cell">
                        {c.profile ? (
                          <>
                            <p className="text-foreground">{c.profile.name}</p>
                            <p className="text-xs text-muted-foreground">{fmtRp(c.profile.price)}/bln</p>
                          </>
                        ) : <span className="text-muted-foreground">-</span>}
                      </td>
                      <td className="px-3 py-3 hidden xl:table-cell">
                        <p className="text-foreground">{c.router?.name || '-'}</p>
                        <p className="text-xs text-muted-foreground">{c.area?.name || '-'}</p>
                      </td>
                      <td className="px-3 py-3 hidden lg:table-cell whitespace-nowrap">
                        {c.latitude != null && c.longitude != null ? (
                          <>
                            <p className="text-xs text-muted-foreground tabular-nums">{c.latitude.toFixed(5)}, {c.longitude.toFixed(5)}</p>
                            <a href={mapsLinks(c.latitude, c.longitude).directions} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline">
                              <Navigation className="w-3 h-3" /> المسار
                            </a>
                          </>
                        ) : <span className="text-xs text-muted-foreground">لا يوجد</span>}
                      </td>
                      <td className="px-3 py-3 hidden lg:table-cell whitespace-nowrap">
                        {c.phone ? (
                          <>
                            <p className="text-muted-foreground tabular-nums">{c.phone}</p>
                            <div className="flex items-center gap-3">
                              <a href={`tel:${c.phone}`} title={`الهاتف ${c.name || c.username}`} className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline">
                                <Phone className="w-3 h-3" /> اتصال
                              </a>
                              {yemenMobile(c.phone) && <a href={waLink(c.phone, collectorWaText(c, company))} target="_blank" rel="noopener noreferrer" title={`إرسال واتساب إلى ${c.name || c.username}`} className={cn('inline-flex items-center gap-1 text-xs font-medium hover:underline', toneText('green'))}>
                                <MessageCircle className="w-3 h-3" /> WhatsApp
                              </a>}
                            </div>
                          </>
                        ) : <span className="text-muted-foreground">-</span>}
                      </td>
                      <td className="px-3 py-3 hidden xl:table-cell text-muted-foreground whitespace-nowrap">{fmtDate(c.expiredAt)}</td>
                      <td className="px-3 py-3"><StatusPill tone={st.tone}>{st.label}</StatusPill></td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <StatusPill tone={payStatus(c).tone}>{payStatus(c).label}</StatusPill>
                        {c.unpaid_count > 0 ? (
                          <p className="mt-1 text-xs text-muted-foreground"><span className={cn('font-semibold', toneText('red'))}>{fmtRp(c.unpaid_amount)}</span> · {c.unpaid_count} فاتورة</p>
                        ) : c.last_paid_at ? (
                          <p className="mt-1 text-xs text-muted-foreground">مدفوعة {fmtDate(c.last_paid_at)}</p>
                        ) : null}
                      </td>
                      <td className="px-3 py-3">{actions(c)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Cards: phones */}
          <ul className="md:hidden space-y-2">
            {shown.map((c) => {
              const st = customerStatus(c.status);
              return (
                <li key={c.id} className={cn(ui.card, 'p-4')}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      {nameButton(c, 'block truncate max-w-full')}
                      <p className="text-xs text-muted-foreground truncate">{[c.customerId, c.username].filter(Boolean).join(' · ')}</p>
                    </div>
                    <StatusPill tone={st.tone}>{st.label}</StatusPill>
                  </div>
                  <div className="mt-3 grid grid-cols-1 gap-y-1.5 text-sm text-muted-foreground">
                    {c.profile && <span className="flex items-center gap-2 min-w-0"><Wifi className="w-4 h-4 shrink-0" /><span className="truncate">{c.profile.name} · {fmtRp(c.profile.price)}</span></span>}
                    {(c.area || c.router) && (
                      <span className="flex items-center gap-2 min-w-0">
                        <Router className="w-4 h-4 shrink-0" />
                        <span className="truncate">{[c.router?.name, c.area?.name].filter(Boolean).join(' · ')}</span>
                      </span>
                    )}
                    {c.expiredAt && <span className="flex items-center gap-2"><CalendarDays className="w-4 h-4 shrink-0" />ساري حتى {fmtDate(c.expiredAt)}</span>}
                    {c.address && <span className="flex items-start gap-2 min-w-0"><MapPin className="w-4 h-4 shrink-0 mt-0.5" /><span className="line-clamp-2">{c.address}</span></span>}
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <button type="button" onClick={() => setDetailId(c.id)} className={cn(ui.btnSecondary, 'h-[40px]')}>التفاصيل</button>
                    {c.latitude != null && c.longitude != null
                      ? <a href={mapsLinks(c.latitude, c.longitude).directions} target="_blank" rel="noopener noreferrer" className={cn(ui.btnSecondary, 'h-[40px]')}><Navigation className="w-4 h-4" /> المسار</a>
                      : <span className="h-[40px] inline-flex items-center justify-center rounded-xl bg-muted text-xs text-muted-foreground">لا توجد إحداثيات</span>}
                  </div>
                  <div className="mt-3 pt-3 border-t border-border space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <StatusPill tone={payStatus(c).tone}>{payStatus(c).label}</StatusPill>
                      {c.unpaid_count > 0
                        ? <p className="text-sm text-right"><span className={cn('font-semibold', toneText('red'))}>{fmtRp(c.unpaid_amount)}</span> <span className="text-muted-foreground">· {c.unpaid_count} فاتورة</span></p>
                        : c.last_paid_at && <p className="text-xs text-muted-foreground">مدفوعة {fmtDate(c.last_paid_at)}</p>}
                    </div>
                    {(c.unpaid_count > 0 || c.phone) && actions(c, 'grid')}
                  </div>
                </li>
              );
            })}
          </ul>

          {pages > 1 && (
            <nav className="mt-4 flex items-center justify-between gap-3" aria-label="الصفحات">
              <p className="text-sm text-muted-foreground">
                {(page - 1) * pageSize + 1}-{Math.min(page * pageSize, filtered.length)} من {filtered.length}
              </p>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page === 1} aria-label="الصفحة السابقة" className={cn(ui.iconBtn, 'disabled:opacity-40')}>
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="text-sm font-medium text-foreground tabular-nums">{page} / {pages}</span>
                <button type="button" onClick={() => setPage((p) => Math.min(pages, p + 1))} disabled={page === pages} aria-label="الصفحة التالية" className={cn(ui.iconBtn, 'disabled:opacity-40')}>
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </nav>
          )}
          </>
          )}
        </>
      )}

      {detail && (
        <CustomerDetailSheet
          customer={detail}
          onClose={() => setDetailId(null)}
          waText={collectorWaText(detail, company)}
          actions={detail.unpaid_count > 0 ? (
            <Link href={`/collector/billing?q=${encodeURIComponent(detail.username)}`} className={cn(ui.btnPrimary, 'w-full')}>
              <Receipt className="w-4 h-4" /> تحصيل {fmtRp(detail.unpaid_amount)}
            </Link>
          ) : undefined}
        >
          <section aria-labelledby="bill-title">
            <h4 id="bill-title" className="text-sm font-semibold text-foreground mb-1">الفاتورة</h4>
            <p className="text-sm text-muted-foreground">
              {detail.unpaid_count > 0
                ? <><span className={cn('font-semibold', toneText('red'))}>{fmtRp(detail.unpaid_amount)}</span> غير مدفوعة من {detail.unpaid_count} فاتورة.</>
                : detail.pay_status === 'paid'
                  ? <>مدفوعة بالكامل{detail.last_paid_at ? <>، آخر سداد {fmtDate(detail.last_paid_at)}</> : null}.</>
                  : 'لا توجد فواتير لهذا المشترك.'}
            </p>
          </section>
        </CustomerDetailSheet>
      )}
    </div>
  );
}
