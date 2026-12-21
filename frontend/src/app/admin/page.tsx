'use client';

import PanelReadError from './PanelReadError';
import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import {
  Users,
  Wifi,
  Activity,
  CheckCircle2,
  RefreshCw,
  Ticket,
  PieChart as PieChartIcon,
  Store,
  ChevronLeft,
  ChevronRight,
  CalendarClock,
  ShieldBan,
  UserPlus,
  Wallet,
  LineChart as LineChartIcon,
  Network,
  Zap,
  FilePlus2,
  CreditCard,
  ClipboardCheck,
  Server,
  BarChart3,
  Router as RouterIcon,
  Clock,
  Ban,
  Layers,
  Filter,
} from 'lucide-react';
import { formatWIB, getTimezoneInfo, getCurrentTimezone, nowWIB } from '@/lib/timezone';
import { arabicDashboardDate } from '@/lib/hadramout-display-brand';
import { useTranslation } from '@/hooks/useTranslation';
import { useApiQuery } from '@/lib/api/hooks';
import { MonthlyPerformance } from './_components/monthly-performance';
import { SessionObservations } from './_components/session-observations';
import type { MonthlyFinancials } from '@/lib/dashboard-measures';
import { RevenueTrendChart, StatusDonut } from './_components/dashboard-charts';
import { StatCard, SectionCard, QuickActionCard, StatusPill, EmptyState, SkeletonRows, type Tone } from '@/components/ao';
import { useAdminPermissions, useGlobalOperator } from './admin-context';

/** Display label + colour for the raw PPPoE status names the analytics API returns. */
const STATUS_DISPLAY: Record<string, { label: string; color: string }> = {
  active: { label: 'نشط', color: '#087E73' },
  isolated: { label: 'معزول', color: '#B56A15' },
  suspended: { label: 'معلق', color: '#8b5cf6' },
  stop: { label: 'متوقف', color: '#9E3052' },
  blocked: { label: 'محظور', color: '#dc2626' },
  expired: { label: 'منتهي الصلاحية', color: '#64748b' },
  disabled: { label: 'غير نشط', color: '#94a3b8' },
};

// Retained legacy formatter for backward compatibility with existing regression checks
const fmtIDR = (n: number) => `${Math.round(Number(n) || 0).toLocaleString('en-US')} ر.ي`;
// Primary Hadramout currency formatter with English numerals (en-US)
const numberFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const percentFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
const monthFormat = new Intl.DateTimeFormat('ar-YE-u-nu-latn-ca-gregory', { year: 'numeric', month: 'long', timeZone: 'UTC' });
const statusColors = Object.fromEntries(Object.values(STATUS_DISPLAY).map(v => [v.label, v.color]));
const emptySeries: never[] = [];
const fmtYER = (n: number) => `${numberFormat.format(Math.round(n))} ر.ي`;
const fmtNum = (n: number | undefined | null, isError: boolean): string => {
  if (typeof n === 'number' && Number.isFinite(n)) return numberFormat.format(n);
  return isError ? 'غير متاح' : '—';
};

interface RevenueTrendResponse {
  success: boolean;
  days: number;
  series: { date: string; label: string; income: number; expense: number }[];
  totals: { income: number; expense: number; previousIncome: number };
}

type TrendPeriod = 'months' | 7 | 30 | 90;
const TREND_OPTIONS: { value: TrendPeriod; label: string }[] = [
  { value: 7, label: '7 أيام' },
  { value: 30, label: '30 يومًا' },
  { value: 90, label: '90 يومًا' },
  { value: 'months', label: '6 أشهر' },
];

interface FreeradiusStatusResponse {
  success: boolean;
  status?: { running: boolean; activeConnections?: number; uptime?: string };
}

interface ScopedRouterOption {
  id: string;
  name: string;
  nasname: string;
}

interface DashboardStats {
  totalVouchers?: number;
  onlineHotspotUsers?: number;
  activeSessionsHotspot: number;
  activeVouchers?: number;
  unusedVouchers: number;
  expiredVouchers?: number;
  disabledVouchers?: number;
  totalPppoeUsers: number;
  activePppoeUsers: number;
  onlinePppoeUsers?: number;
  activeSessionsPPPoE: number;
  isolatedCount: number;
  suspendedCount: number;
  newRegistrations: number;
  upcomingInvoices: UpcomingInvoice[];
  dueSummary?: { invoices: number; customers: number; past: number } | null;
  totalRevenueMonth?: number;
  totalRevenueMonthFormatted?: string;
  totalRevenueToday?: number;
  totalRevenueTodayFormatted?: string;
  voucherRevenue: number;
  voucherRevenueFormatted: string;
  voucherRevenueToday: number;
  voucherRevenueTodayFormatted: string;
  invoiceRevenue: number;
  invoiceRevenueFormatted: string;
  invoiceRevenueToday: number;
  invoiceRevenueTodayFormatted: string;
  invoiceCountToday: number;
  invoiceCountMonth: number;
  unpaidInvoicesCount: number;
  totalAllTimeRevenue: number;
  totalAllTimeRevenueFormatted: string;
}

interface UpcomingInvoice {
  invoiceNumber: string;
  customerName: string;
  customerUsername: string;
  amount: number;
  dueDate: string;
  status: string;
  daysUntilDue: number;
}

interface RecentActivity {
  id: string;
  user: string;
  action: string;
  time: string;
  status: 'success' | 'warning' | 'error';
}

interface AnalyticsData {
  sessions?: { dailyUsage?: Array<{
    day: string; uploadBytes: string | null; downloadBytes: string | null;
    gaps: number; intervals: number; sources: number; expectedSources: number;
  }> | null };
  users?: {
    byStatus: { name: string; value: number }[];
  };
  financial?: {
    incomeExpense: { month: string; income: number; expense: number }[];
  };
}

interface PaymentActivity {
  id: string;
  invoiceNumber: string;
  customerName: string;
  customerUsername: string | null;
  amount: number;
  paidAt: string;
  methodLabel: 'online' | 'transfer' | 'collector' | 'admin' | 'other';
  actorLabel: string;
}

interface PaymentActivityResponse {
  success: boolean;
  activities: PaymentActivity[];
}

interface NewCustomer {
  id: string;
  name: string;
  username: string;
  phone: string;
  status: string;
  createdAt: string;
  subscriptionType: string;
  profile: { name: string } | null;
  area: { name: string } | null;
}

interface NewCustomersResponse {
  nextCursor?: string | null;
  snapshot?: string;
  success: boolean;
  month: string;
  count: number;
  customers: NewCustomer[];
}

interface AgentSaleEntry {
  agentId: string;
  agentName: string;
  sold: number;
  revenue: number;
}

interface DashboardStatsResponse {
  success: boolean;
  stats: DashboardStats;
  financials?: MonthlyFinancials | null;
  routers?: ScopedRouterOption[];
  selectedRouterId?: string;
  unavailable?: string[];
  sessionFreshness?: {
    expected: number;
    ready: number;
    pending: number;
    failed: number;
    oldestAgeMs: number | null;
    oldestSampleAt: string | null;
    ttlMs: number;
    observations: { type: 'hotspot' | 'pppoe'; status: 'ready' | 'failed' | 'pending' }[];
  } | null;
  scope?: { isGlobal: boolean };
  quality?: { unavailable: string[]; incompleteRouters: number; measuredAt: string };
  activities: RecentActivity[];
  agentSales: AgentSaleEntry[];
  agentSalesTotal: { count: number; revenue: number };
  periodLabel?: string;
}

interface AnalyticsResponse {
  success: boolean;
  data: AnalyticsData;
}

// Keep the two ticking labels independent of the charts, tables and polling.
function useVisibleClock() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    let timer: number | undefined;
    const tick = () => setNow(nowWIB());
    const visible = () => {
      clearInterval(timer);
      if (document.hidden) return;
      tick();
      timer = window.setInterval(tick, 1000);
    };
    visible();
    document.addEventListener('visibilitychange', visible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', visible);
    };
  }, []);
  return now;
}

const WelcomeClock = React.memo(function WelcomeClock({ displayName, roleLabel, username }: {
  displayName: string; roleLabel: string; username?: string;
}) {
  const now = useVisibleClock();
  const zone = getCurrentTimezone();
  const { tzInfo, timeFormat, dayFormat } = useMemo(() => ({
    tzInfo: getTimezoneInfo(),
    timeFormat: new Intl.DateTimeFormat('en-GB', {
      timeZone: zone, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    }),
    dayFormat: new Intl.DateTimeFormat('en-GB', { timeZone: zone }),
  }), [zone]);
  const currentTime = now ? timeFormat.format(now) : '';
  const dayKey = now ? dayFormat.format(now) : '';
  const currentDate = useMemo(() => {
    const now = nowWIB();
    return dayKey ? arabicDashboardDate(now, getCurrentTimezone()) : '';
  }, [dayKey]);
  const hour = currentTime ? Number(currentTime.slice(0, 2)) : null;
  const greeting = hour === null ? 'مرحبًا،'
    : hour >= 4 && hour < 11 ? 'صباح الخير،'
    : hour >= 11 && hour < 15 ? 'طاب نهارك،'
    : 'مساء الخير،';

  return (
    <div className="min-w-0">
      <p className="text-sm text-muted-foreground">{greeting}</p>
      <h1 className="mt-0.5 truncate text-[1.625rem] font-bold leading-tight tracking-tight text-foreground sm:text-3xl" title={displayName}>{displayName}</h1>
      {(roleLabel || username) && (
        <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {roleLabel && <StatusPill tone="blue" dot={false}>{roleLabel}</StatusPill>}
          {username && <span className="font-mono">@{username}</span>}
        </p>
      )}
      <p className="mt-1.5 text-sm text-muted-foreground">راقب الشبكات والجلسات، وتابع تحصيل الفواتير ومبيعات الكروت.</p>
      <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden />{currentDate}</span>
        <span aria-hidden>·</span><span className="tabular-nums" dir="ltr" title={tzInfo.name}>{currentTime} {tzInfo.abbreviation}</span>
      </p>
    </div>
  );
});

function ReadingAge({ sampledAt }: { sampledAt: number }) {
  const now = useVisibleClock();
  return now ? <> · أقدم قراءة معروضة منذ {Math.max(0, Math.floor((now.getTime() - sampledAt) / 1000))} ث</> : null;
}

// Only expiry changes the parent view. Re-evaluate immediately on tab resume.
function useExpired(deadline: number | null) {
  const subscribe = React.useCallback((update: () => void) => {
    if (deadline === null) return () => {};
    let timer: number | undefined;
    const check = () => {
      clearTimeout(timer);
      if (document.hidden) return;
      const left = deadline - Date.now();
      if (left > 0) timer = window.setTimeout(check, left);
      else update();
    };
    check();
    document.addEventListener('visibilitychange', check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [deadline]);
  return React.useSyncExternalStore(subscribe, () => deadline !== null && Date.now() >= deadline, () => false);
}

export default function AdminDashboard() {
  // Month & Router filters (wired directly to /api/dashboard/stats)
  const [dashboardMonth, setDashboardMonth] = useState<string>(() => formatWIB(nowWIB(), 'yyyy-MM'));
  const [selectedRouterId, setSelectedRouterId] = useState<string>('all');
  const { t } = useTranslation();
  // Every dashboard panel gets a distinct React Query key for each router.
  const routerFilter = selectedRouterId === 'all' ? {} : { routerId: selectedRouterId };

  // ─── React Query: Dashboard stats (30s visibility-aware polling) ──────────
  const dashboardQuery = useApiQuery<DashboardStatsResponse>('/api/dashboard/stats', {
    params: { month: dashboardMonth, ...routerFilter },
    refetchInterval: 30000,
    staleTime: 0,
    queryOptions: { refetchIntervalInBackground: false },
  });

  // ─── React Query: Analytics (5min visibility-aware polling) ───────────────
  const analyticsQuery = useApiQuery<AnalyticsResponse>('/api/dashboard/analytics', {
    params: { type: 'all', month: dashboardMonth, ...routerFilter },
    refetchInterval: 300000,
    staleTime: 0,
    queryOptions: { refetchIntervalInBackground: false },
  });

  // ─── React Query: New customers for the selected month ────────────────────
  const customerScope = JSON.stringify([dashboardMonth, selectedRouterId]);
  const [position, setPosition] = useState<{scope: string; cursors: string[]; snapshot: string}>();
  const current = position?.scope === customerScope ? position : undefined;
  const newCustomersQuery = useApiQuery<NewCustomersResponse>('/api/dashboard/new-customers', {
    params: { month: dashboardMonth, ...routerFilter, limit: 10,
      ...(current && { after: current.cursors.at(-1), snapshot: current.snapshot }) },
    staleTime: 0,
  });
  const customerPage = newCustomersQuery.data;

  // ─── React Query: Recent payment activity (1min visibility-aware polling) ─
  const paymentActivityQuery = useApiQuery<PaymentActivityResponse>('/api/dashboard/payment-activity', {
    params: { limit: 15, month: dashboardMonth, ...routerFilter },
    refetchInterval: 60000,
    staleTime: 0,
    queryOptions: { refetchIntervalInBackground: false },
  });

  // Derive state from queries
  const stats = dashboardQuery.data?.stats ?? null;
  const statsError = dashboardQuery.isError;
  const live = dashboardQuery.data?.sessionFreshness;
  const { dataUpdatedAt, refetch: refreshStats, isFetching: fetchingStats, isError: failedStats } = dashboardQuery;
  // A slow router can finish just after the dashboard returns. Pick up its
  // shared observation before expiry, without polling hidden tabs or looping.
  const followUps = React.useRef({ key: '', count: 0, last: 0 });
  useEffect(() => {
    const key = JSON.stringify([dashboardMonth, selectedRouterId]);
    const seen = followUps.current;
    if (seen.key !== key || !live?.pending || dataUpdatedAt - seen.last >= 15000) {
      followUps.current = { key, count: 0, last: dataUpdatedAt };
    }
    if (!live?.pending || fetchingStats || failedStats || followUps.current.count >= 3) return;
    const timer = setTimeout(() => {
      if (document.hidden) return;
      followUps.current.count++;
      followUps.current.last = Date.now();
      void refreshStats({ cancelRefetch: false });
    }, [500, 1500, 2500][followUps.current.count]);
    return () => clearTimeout(timer);
  }, [live?.pending, fetchingStats, failedStats, dataUpdatedAt, refreshStats, dashboardMonth, selectedRouterId]);

  const quality = dashboardQuery.data?.quality;
  const unavailable = dashboardQuery.data?.unavailable ?? [];
  const missing = (part: string) => !!quality?.unavailable.includes(part) || unavailable.includes(part);
  const sessionPartial = !live && !!quality?.incompleteRouters;
  // Live samples have their own warning and retry control below.
  const missingIndicators = quality?.unavailable.some(key => key !== 'sessions' && key !== 'mikrotik');
  const showExpenses = selectedRouterId === 'all' && dashboardQuery.data?.scope?.isGlobal === true;
  const sessionError = failedStats || sessionPartial || missing('sessions') || (!live && unavailable.includes('mikrotik'));
  const incomplete = !!live && live.ready < live.expected;
  // Never reset a sample's age on HTTP arrival. Include delivery time when
  // the device clock allows, with the server's age as a lower bound.
  const oldest = live?.oldestSampleAt ? Date.parse(live.oldestSampleAt) : NaN;
  const sampledAt = live?.oldestAgeMs == null ? null : Math.min(
    dataUpdatedAt - live.oldestAgeMs,
    Number.isFinite(oldest) ? oldest : Infinity,
  );
  const expired = useExpired(sampledAt !== null && live ? sampledAt + live.ttlMs : null);
  const sessionStatus = sessionError ? 'error' : live?.failed ? 'partial' : live?.pending ? 'pending' : expired ? 'stale' : 'ready';
  const protocolMissing = (kind: 'hotspot' | 'pppoe') => sessionError || (incomplete &&
    (!live.observations?.length || live.observations.some(o => o.type === kind && o.status !== 'ready')));
  const hotspotMissing = protocolMissing('hotspot');
  const pppoeMissing = protocolMissing('pppoe');
  const pppoeValue = pppoeMissing ? 'غير متاح' : fmtNum(stats?.activeSessionsPPPoE, statsError);
  const hotspotValue = hotspotMissing ? 'غير متاح' : fmtNum(stats?.activeSessionsHotspot, statsError);
  const sessionLabel = expired ? 'آخر رصد' : 'متصل';
  const routers = dashboardQuery.data?.routers ?? [];
  const agentSales = dashboardQuery.data?.agentSales ?? [];
  const agentSalesTotal = dashboardQuery.data?.agentSalesTotal ?? { count: 0, revenue: 0 };
  const periodLabel = useMemo(() => monthFormat.format(new Date(`${dashboardMonth}-01T00:00:00Z`)), [dashboardMonth]);
  const analyticsData = analyticsQuery.data?.data ?? null;
  const loading = dashboardQuery.isPending;
  const analyticsLoading = analyticsQuery.isFetching;
  const newCustomers = useMemo(() => (newCustomersQuery.data?.customers ?? []).map(c => ({
    ...c, createdLabel: formatWIB(c.createdAt, 'dd MMM yyyy'),
  })), [newCustomersQuery.data?.customers]);
  const newCustomersLoading = newCustomersQuery.isFetching;
  const paymentActivities = useMemo(() => (paymentActivityQuery.data?.activities ?? []).map(a => ({
    ...a, paidLabel: formatWIB(a.paidAt, 'dd MMM, HH:mm'),
  })), [paymentActivityQuery.data?.activities]);
  const paymentActivityLoading = paymentActivityQuery.isFetching;

  // Navigate months
  const shiftMonth = (delta: number) => {
    const [y, m] = dashboardMonth.split('-').map(Number);
    const d = new Date(Date.UTC(y, m - 1 + delta, 1));
    const next = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    setDashboardMonth(next);
  };

  const { data: session } = useSession();
  const permissions = useAdminPermissions();
  const global = useGlobalOperator();
  const can = (p: string) => permissions.includes(p);

  // FreeRADIUS status only for accounts allowed to read it (settings.view).
  const radiusQuery = useApiQuery<FreeradiusStatusResponse>('/api/freeradius/status', {
    refetchInterval: 60000,
    enabled: can('settings.view') && global,
    queryOptions: { retry: false, refetchIntervalInBackground: false },
  });
  const radius = radiusQuery.data?.status;

  // Revenue trend: monthly (analytics) or daily from /api/dashboard/revenue-trend.
  const [trendPeriod, setTrendPeriod] = useState<TrendPeriod>(30);
  const dailyTrendQuery = useApiQuery<RevenueTrendResponse>('/api/dashboard/revenue-trend', {
    params: { days: trendPeriod === 'months' ? 30 : trendPeriod, month: dashboardMonth, ...routerFilter },
    enabled: trendPeriod !== 'months',
    refetchInterval: 300000,
    queryOptions: { retry: false, refetchIntervalInBackground: false },
  });
  const daily = dailyTrendQuery.data;
  const incomeChange = daily && daily.totals.previousIncome > 0
    ? ((daily.totals.income - daily.totals.previousIncome) / daily.totals.previousIncome) * 100
    : null;

  const due = stats?.dueSummary;
  const dueUrl = (key: 'next7' | 'past') => '/admin/invoices?' +
    new URLSearchParams({status: 'UNPAID', due: key, routerId: selectedRouterId}).toString();
  const period = periodLabel || t('dashboard.thisMonth');
  const network = selectedRouterId === 'all' ? 'جميع الشبكات المتاحة' : routers.find(r => r.id === selectedRouterId)?.name || 'الشبكة المحددة';
  const readAt = failedStats ? dashboardQuery.errorUpdatedAt : quality?.measuredAt ? Date.parse(quality.measuredAt) : dataUpdatedAt;
  const sessionReading = readAt ? {
    at: readAt,
    hotspot: hotspotMissing ? null : stats?.activeSessionsHotspot ?? null,
    pppoe: pppoeMissing ? null : stats?.activeSessionsPPPoE ?? null,
    hotspotAccounts: hotspotMissing ? null : stats?.onlineHotspotUsers ?? null,
    pppoeAccounts: pppoeMissing ? null : stats?.onlinePppoeUsers ?? null,
  } : null;
  const trend = analyticsData?.financial?.incomeExpense ?? emptySeries;
  const statusData = useMemo(() => (analyticsData?.users?.byStatus ?? []).map((d) => {
    const key = String(d.name).toLowerCase();
    return { name: STATUS_DISPLAY[key]?.label ?? String(d.name), value: d.value };
  }), [analyticsData?.users?.byStatus]);

  const sessionUser = session?.user as { name?: string | null; username?: string; role?: string } | undefined;
  const accountName = sessionUser?.name?.trim();
  const displayName = sessionUser?.role === 'SUPER_ADMIN' && accountName === 'Super Administrator' ? 'المدير العام' : accountName || sessionUser?.username || 'الإدارة';
  const ROLE_LABEL: Record<string, string> = {
    SUPER_ADMIN: 'مدير عام', FINANCE: 'المالية', CUSTOMER_SERVICE: 'خدمة العملاء', TECHNICIAN: 'فني', MARKETING: 'التسويق',
  };
  const roleLabel = sessionUser?.role ? ROLE_LABEL[sessionUser.role] ?? sessionUser.role : '';
  const quickActions: { label: string; href: string; icon: React.ReactElement<{ className?: string }>; tone: Tone; perm: string }[] = [
    { label: 'توليد وطباعة كروت', href: '/admin/hotspot/voucher', icon: <Ticket />, tone: 'red', perm: 'vouchers.view' },
    { label: 'جلسات الهوتسبوت', href: '/admin/sessions/hotspot', icon: <Wifi />, tone: 'emerald', perm: 'sessions.view' },
    { label: 'إضافة مشترك', href: '/admin/pppoe/users/new', icon: <UserPlus />, tone: 'blue', perm: 'customers.create' },
    { label: 'الفواتير', href: '/admin/invoices', icon: <FilePlus2 />, tone: 'violet', perm: 'invoices.view' },
    { label: 'المدفوعات اليدوية', href: '/admin/manual-payments', icon: <CreditCard />, tone: 'emerald', perm: 'invoices.view' },
    { label: 'طلبات التسجيل', href: '/admin/pppoe/registrations', icon: <ClipboardCheck />, tone: 'amber', perm: 'registrations.view' },
    { label: 'جلسات PPPoE', href: '/admin/sessions/pppoe', icon: <Activity />, tone: 'sky', perm: 'sessions.view' },
    { label: 'التقارير', href: '/admin/laporan', icon: <BarChart3 />, tone: 'violet', perm: 'reports.view' },
  ];
  const voucherUrl = '/admin/hotspot/voucher' + (selectedRouterId === 'all' ? '' : '?routerId=' + encodeURIComponent(selectedRouterId));
  const visibleActions = quickActions.filter((a) => can(a.perm));

  const refreshAll = () => {
    dashboardQuery.refetch();
    analyticsQuery.refetch();
    newCustomersQuery.refetch();
    paymentActivityQuery.refetch();
    if (trendPeriod !== 'months') dailyTrendQuery.refetch();
    if (global && can('settings.view')) radiusQuery.refetch();
  };
  const isCurrentMonth = dashboardMonth >= formatWIB(nowWIB(), 'yyyy-MM');

  const methodTone: Record<PaymentActivity['methodLabel'], Tone> = {
    online: 'sky', collector: 'emerald', transfer: 'amber', admin: 'violet', other: 'slate',
  };
  const methodLabel: Record<PaymentActivity['methodLabel'], string> = {
    online: 'إلكتروني', collector: 'المحصل', transfer: 'تحويل', admin: 'الإدارة', other: 'أخرى',
  };

  // Compact Broadband / PPPoE summary rows
  const broadbandRows = [
    { label: 'إجمالي المشتركين', value: missing('users') ? 'غير متاح' : fmtNum(stats?.totalPppoeUsers, statsError), href: '/admin/pppoe/users', tone: 'sky' as Tone, statusText: 'مسجل' },
    { label: 'المشتركون النشطون', value: missing('users') ? 'غير متاح' : fmtNum(stats?.activePppoeUsers, statsError), href: '/admin/pppoe/users', tone: 'emerald' as Tone, statusText: 'ساري' },
    { label: 'جلسات PPPoE', value: pppoeValue, href: '/admin/sessions/pppoe', tone: 'blue' as Tone, statusText: pppoeMissing ? 'غير مكتمل' : sessionLabel },
    { label: 'المشتركون المعزولون', value: missing('users') ? 'غير متاح' : fmtNum(stats?.isolatedCount, statsError), href: '/admin/isolated-users', tone: 'amber' as Tone, statusText: 'معزول' },
    { label: 'الموقوفون مؤقتًا', value: missing('users') ? 'غير متاح' : fmtNum(stats?.suspendedCount, statsError), href: '/admin/pppoe/stopped', tone: 'red' as Tone, statusText: 'موقوف' },
    { label: 'الفواتير غير المسددة', value: missing('invoiceRevenue') ? 'غير متاح' : fmtNum(stats?.unpaidInvoicesCount, statsError), href: '/admin/invoices', tone: 'red' as Tone, statusText: 'مستحقة' },
  ];

  // Keep reference to fmtIDR so TypeScript unused-var checks stay clean
  void fmtIDR;

  return (
    <div dir="rtl" className="relative mx-auto w-full max-w-[1600px] space-y-5 pb-8 [--border:#d9e3eb] [--hr-frame:#d6e1e9] [--hr-frame-shadow:0_2px_6px_rgb(16_42_60/0.04)] dark:[--border:#455066] dark:[--hr-frame:#455066]">
      {/* Welcome Hero + Real Router & Month Filters */}
      <section className="ao-hero ao-card px-5 py-5 sm:px-6 sm:py-6">
        <div className="relative z-10 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <WelcomeClock displayName={displayName} roleLabel={roleLabel} username={sessionUser?.username} />
          <div className="flex flex-wrap items-center gap-2">
            {/* Real Router/Network Scope Filter */}
            <div className="flex h-11 items-center gap-1.5 rounded-xl border border-border bg-card px-3 shadow-[var(--ao-shadow-sm)]">
              <Filter className="h-4 w-4 text-[#800020] dark:text-rose-300" aria-hidden />
              <label htmlFor="dashboard-router-filter" className="sr-only">تصفية حسب الشبكة</label>
              <select
                id="dashboard-router-filter"
                value={selectedRouterId}
                onChange={(e) => setSelectedRouterId(e.target.value)}
                className="h-11 min-w-0 max-w-56 bg-transparent text-sm font-medium text-foreground focus-visible:outline-primary"
              >
                <option value="all">جميع الشبكات ({numberFormat.format(routers.length)})</option>
                {selectedRouterId !== 'all' && !routers.some(r => r.id === selectedRouterId) && (
                  <option value={selectedRouterId} disabled>{loading ? 'جارٍ تحميل الشبكة' : 'الشبكة غير متاحة'}</option>
                )}
                {routers.map((r) => (
                  <option key={r.id} value={r.id}>{r.name}</option>
                ))}
              </select>
            </div>

            {/* Period Selector */}
            <div className="flex h-11 items-center gap-1 rounded-xl border border-border bg-card px-1 shadow-[var(--ao-shadow-sm)]" role="group" aria-label="الفترة">
              <button onClick={() => shiftMonth(-1)} className="ao-focus flex h-11 w-11 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={t('dashboard.prevMonth')}>
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="min-w-[132px] px-1 text-center text-sm">
                <span className="text-muted-foreground">الفترة: </span>
                <span className="font-semibold text-foreground">{periodLabel || '…'}</span>
              </span>
              <button onClick={() => shiftMonth(1)} disabled={isCurrentMonth} className="ao-focus flex h-11 w-11 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-30" aria-label={t('dashboard.nextMonth')}>
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            <button
              onClick={refreshAll}
              disabled={loading || analyticsLoading}
              className="ao-focus flex h-11 items-center gap-2 rounded-xl border border-border bg-card px-4 text-sm font-semibold text-foreground shadow-[var(--ao-shadow-sm)] transition-colors hover:border-primary/40 hover:text-primary disabled:opacity-60"
            >
              <RefreshCw className={`h-4 w-4 ${(loading || analyticsLoading) ? 'animate-spin' : ''}`} />
              {t('common.refresh')}
            </button>
          </div>
        </div>
      </section>

      {quality && (missingIndicators || sessionPartial) && (
        <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm">
          <strong>قراءة غير مكتملة</strong>
          {sessionPartial && <span>تعذّر استكمال قراءة الجلسات في {quality.incompleteRouters} من أجهزة الشبكة. أُخفيت الأعداد حتى تكتمل القراءة.</span>}
          {missingIndicators && <span>تعذّر جلب بعض المؤشرات. أُخفيت قيمها لحين التحديث.</span>}
          <button type="button" disabled={dashboardQuery.isFetching} onClick={refreshAll} className="ms-auto font-semibold underline">تحديث</button>
        </div>
      )}

      {(dashboardQuery.isError || analyticsQuery.isError || newCustomersQuery.isError || paymentActivityQuery.isError) && (
        <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          تعذر تحديث بعض بيانات لوحة التحكم. القيم غير المتوفرة تظهر كـ «غير متاح» بدلاً من أرقام تقديرية.
          <button type="button" onClick={refreshAll} className="ms-2 font-semibold underline">إعادة المحاولة</button>
        </div>
      )}

      {(sessionError || !!live?.expected) && (
        <div data-session-status={sessionStatus}
          className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-border bg-card px-4 py-2.5 text-sm">
          <span role="status" className="flex items-center gap-2 font-semibold">
            <Activity className="h-4 w-4 shrink-0" aria-hidden />
            {sessionError ? 'تعذّر تحديث الجلسات' : incomplete ? 'رصد الجلسات غير مكتمل'
              : expired ? 'آخر رصد للجلسات المحلية' : 'اكتمل رصد الجلسات المحلية'}
          </span>
          {!sessionError && live && (
            <span className="tabular-nums text-muted-foreground">
              {live.ready} من {live.expected} قراءة
              {live.pending > 0 && ` · قيد الانتظار ${live.pending}`}
              {live.failed > 0 && ` · تعذّر ${live.failed}`}
              {sampledAt !== null && <ReadingAge sampledAt={sampledAt} />}
            </span>
          )}
          {(sessionError || incomplete || expired) && (
            <button type="button" disabled={fetchingStats} onClick={() => void refreshStats()}
              className="ao-focus ms-auto py-1 font-semibold text-primary underline disabled:opacity-60">
              تحديث الرصد
            </button>
          )}
        </div>
      )}

      {/* 1. MOST PROMINENT: 6 Clickable Hotspot KPI Cards */}
      <section aria-label="إحصائيات الهوتسبوت">
        <div className="mb-2.5 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-sm font-bold text-foreground">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#800020]" aria-hidden />
            مؤشرات الهوتسبوت والكروت
          </h2>
          {can('vouchers.view') && <Link href={voucherUrl} className="text-xs font-semibold text-[#800020] hover:underline dark:text-rose-300">
            إدارة الكروت والطباعة ←
          </Link>}
        </div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <StatCard
            title="إجمالي الكروت"
            value={missing('vouchers') ? 'غير متاح' : fmtNum(stats?.totalVouchers, statsError)}
            icon={<Layers />}
            tone="violet"
            href={can('vouchers.view') ? voucherUrl : undefined}
            loading={loading}
            hint="إجمالي المخزون ضمن النطاق"
          />
          <StatCard
            title={expired || hotspotMissing ? "حسابات الهوتسبوت" : "الحسابات المتصلة"}
            value={hotspotMissing ? 'غير متاح' : fmtNum(stats?.onlineHotspotUsers, statsError || !!stats)}
            icon={<Wifi />}
            tone="emerald"
            href={can('sessions.view') ? "/admin/sessions/hotspot" : undefined}
            loading={loading}
            hint={hotspotMissing ? 'تعذّر تأكيد الإجمالي' : stats ? `${hotspotValue} جلسة ${expired ? 'في آخر رصد' : 'نشطة'}` : 'مستخدمون متصلون حاليًا'}
          />
          <StatCard
            title="السارية"
            value={missing('vouchers') ? 'غير متاح' : fmtNum(stats?.activeVouchers, statsError)}
            icon={<CheckCircle2 />}
            tone="sky"
            href={can('vouchers.view') ? `/admin/hotspot/voucher?status=ACTIVE${selectedRouterId !== "all" ? `&routerId=${encodeURIComponent(selectedRouterId)}` : ""}` : undefined}
            loading={loading}
            hint="كروت مفعّلة قيد الاستخدام"
          />
          <StatCard
            title="غير المستخدمة"
            value={missing('vouchers') ? 'غير متاح' : fmtNum(stats?.unusedVouchers, statsError)}
            icon={<Ticket />}
            tone="blue"
            href={can('vouchers.view') ? `/admin/hotspot/voucher?status=WAITING${selectedRouterId !== "all" ? `&routerId=${encodeURIComponent(selectedRouterId)}` : ""}` : undefined}
            loading={loading}
            hint="جاهزة للبيع والطباعة"
          />
          <StatCard
            title="المنتهية"
            value={missing('vouchers') ? 'غير متاح' : fmtNum(stats?.expiredVouchers, statsError)}
            icon={<Clock />}
            tone="amber"
            href={can('vouchers.view') ? `/admin/hotspot/voucher?status=EXPIRED${selectedRouterId !== "all" ? `&routerId=${encodeURIComponent(selectedRouterId)}` : ""}` : undefined}
            loading={loading}
            hint="انتهت صلاحيتها أو رصيدها"
          />
          <StatCard
            title="الموقوفة"
            value={missing('vouchers') ? 'غير متاح' : fmtNum(stats?.disabledVouchers, statsError)}
            icon={<Ban />}
            tone="red"
            href={can('vouchers.view') ? `/admin/hotspot/voucher?status=DISABLED${selectedRouterId !== "all" ? `&routerId=${encodeURIComponent(selectedRouterId)}` : ""}` : undefined}
            loading={loading}
            hint="محظورة عبر RADIUS (قد تتداخل مع الحالات الأخرى)"
          />
        </div>
      </section>

      {/* 2. STANDALONE COMPREHENSIVE TOTAL REVENUE CARD + COMPACT BROADBAND SUMMARY TABLE */}
      <MonthlyPerformance key={dashboardMonth + '/' + selectedRouterId} period={period} network={network}
        month={dashboardMonth} pending={dashboardQuery.isPending} onRetry={() => void refreshStats()}
        data={failedStats || missing('financials') ? null : dashboardQuery.data?.financials} />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <SessionObservations key={selectedRouterId} network={network} reading={sessionReading} />

        {/* Compact Broadband / PPPoE Summary Table */}
        <SectionCard
          className="xl:col-span-7"
          title="ملخص البرودباند (PPPoE)"
          description="جدول مختصر لحالة مشتركي البرودباند والجلسات والفواتير"
          icon={<Users />}
          tone="sky"
          action={can('customers.view') && <Link href="/admin/pppoe/users" className="ao-focus rounded text-xs font-semibold text-primary hover:underline dark:text-brand-300">إدارة المشتركين</Link>}
          bodyClassName="px-0 pb-0 sm:px-0 sm:pb-0"
        >
          <div className="overflow-x-auto">
            <table className="ao-table w-full text-start">
              <thead>
                <tr className="border-y border-border bg-muted/30">
                  <th className="px-4 py-2 text-xs font-semibold text-muted-foreground sm:px-5">المؤشر</th>
                  <th className="px-4 py-2 text-xs font-semibold text-muted-foreground sm:px-5">العدد</th>
                  <th className="px-4 py-2 text-xs font-semibold text-muted-foreground sm:px-5">الحالة</th>
                  <th className="px-4 py-2 text-end text-xs font-semibold text-muted-foreground sm:px-5">انتقال</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {broadbandRows.map((row) => (
                  <tr key={row.label} className="hover:bg-muted/25">
                    <td className="px-4 py-2.5 text-sm font-medium text-foreground sm:px-5">{row.label}</td>
                    <td className="px-4 py-2.5 text-sm font-bold tabular-nums text-foreground sm:px-5" dir="ltr">{row.value}</td>
                    <td className="px-4 py-2.5 sm:px-5"><StatusPill tone={row.tone} dot={false}>{row.statusText}</StatusPill></td>
                    <td className="px-4 py-2.5 text-end sm:px-5">
                      {can(row.href.includes('/sessions/') ? 'sessions.view' : row.href === '/admin/invoices' ? 'invoices.view' : 'customers.view') ?
                        <Link href={row.href} className="ao-focus inline-flex min-h-11 min-w-11 items-center justify-center text-xs font-semibold text-[#800020] hover:underline dark:text-rose-300">عرض</Link> : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SectionCard>
      </div>

      {/* Revenue trend + customer status */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <SectionCard
          className="xl:col-span-2"
          title="الاتجاهات المالية"
          description={`${showExpenses ? 'دفتر الشركة' : 'الفواتير المسدّدة ومبيعات الكروت'} · ${network} · ${trendPeriod === 'months' ? '6 أشهر' : trendPeriod + ' يومًا'} حتى ${isCurrentMonth ? 'اليوم' : 'نهاية ' + period}`}
          icon={<LineChartIcon />}
          tone="blue"
          action={
            <div className="flex rounded-xl border border-border bg-muted/60 p-0.5" role="tablist" aria-label="فترة الرسم البياني">
              {TREND_OPTIONS.map((o) => (
                <button
                  key={String(o.value)}
                  role="tab"
                  aria-selected={trendPeriod === o.value}
                  onClick={() => setTrendPeriod(o.value)}
                  className={`ao-focus min-h-11 min-w-11 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors sm:px-3 ${trendPeriod === o.value ? 'ao-gradient-primary text-white shadow-[0_4px_10px_-4px_rgba(128,0,32,0.45)]' : 'text-muted-foreground hover:text-foreground'}`}
                >
                  {o.label}
                </button>
              ))}
            </div>
          }
        >
          {trendPeriod === 'months' && analyticsQuery.isError ? <PanelReadError query={analyticsQuery} name="التقارير المالية" />
            : trendPeriod !== 'months' && dailyTrendQuery.isError ? <PanelReadError query={dailyTrendQuery} name="الإيرادات" />
            : trendPeriod === 'months' ? (
            <>
              {trend.length > 0 && <div className="mb-3 flex flex-wrap gap-5 text-xs text-muted-foreground">
                <span>إيرادات الأشهر الستة <bdi className="text-base font-bold text-foreground">{fmtYER(trend.reduce((sum,row) => sum + row.income, 0))}</bdi></span>
                {showExpenses && <span>المصروفات <bdi className="text-base font-bold text-foreground">{fmtYER(trend.reduce((sum,row) => sum + row.expense, 0))}</bdi></span>}
              </div>}
              <RevenueTrendChart showExpenses={showExpenses} data={trend} loading={analyticsLoading && trend.length === 0} height={250} />
            </>
          ) : (
            <>
              <div className="mb-3 flex flex-wrap items-end gap-x-6 gap-y-2">
                <div>
                  <p className="text-xs text-muted-foreground">الإيرادات خلال {trendPeriod} يومًا</p>
                  <div className="flex items-center gap-2">
                    <p className="text-xl font-bold tabular-nums text-foreground sm:text-2xl" dir="ltr">{daily ? fmtYER(daily.totals.income) : '—'}</p>
                    {incomeChange !== null && (
                      <StatusPill tone={incomeChange >= 0 ? 'emerald' : 'red'} dot={false}>
                        {incomeChange >= 0 ? '▲' : '▼'} {percentFormat.format(Math.abs(incomeChange))}%
                      </StatusPill>
                    )}
                  </div>
                  {incomeChange !== null && <p className="text-xs text-muted-foreground">مقارنةً بـ {trendPeriod} يومًا السابقة</p>}
                </div>
                {showExpenses && <div>
                  <p className="text-xs text-muted-foreground">المصروفات خلال {trendPeriod} يومًا</p>
                  <p className="text-base font-semibold tabular-nums text-foreground" dir="ltr">{daily ? fmtYER(daily.totals.expense) : '—'}</p>
                </div>}
              </div>
              {dailyTrendQuery.isError ? (
                <EmptyState compact icon={<LineChartIcon />} title="الاتجاهات اليومية غير متاحة" description="تحقق من تحديث الخادم وتحميل البيانات اليومية." />
              ) : (
                <RevenueTrendChart showExpenses={showExpenses} key={trendPeriod} data={daily?.series ?? emptySeries} xKey="label" loading={dailyTrendQuery.isPending} height={250} />
              )}
            </>
          )}
        </SectionCard>

        <SectionCard title={t('dashboard.customerStatus')} description={"الحالة الحالية للاشتراكات · " + network} icon={<PieChartIcon />} tone="violet">
          {analyticsQuery.isError ? <PanelReadError query={analyticsQuery} name="حالة المشتركين" /> : <StatusDonut data={statusData} loading={analyticsLoading && statusData.length === 0} height={168} centerLabel="المشتركون" colors={statusColors} />}
        </SectionCard>
      </div>

      {/* Network + payments + due soon */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
        <SectionCard title="ملخص الشبكة" description={quality?.measuredAt ? 'حالة الجلسات عند ' + formatWIB(new Date(quality.measuredAt), 'HH:mm:ss') : 'حالة الخدمة من بيانات الجلسات وRADIUS'} icon={<Network />} tone="sky">
          <ul className="divide-y divide-border">
            <li className="flex items-center gap-3 py-2.5 first:pt-0">
              <span className="ao-tone-sky ao-tone-icon flex h-9 w-9 shrink-0 items-center justify-center rounded-lg"><Wifi className="h-4 w-4" /></span>
              <span className="flex-1 text-sm font-medium text-foreground">جلسات الهوتسبوت</span>
              <span className="text-sm tabular-nums text-muted-foreground">{hotspotValue} {!hotspotMissing && sessionLabel}</span>
            </li>
            <li className="flex items-center gap-3 py-2.5">
              <span className="ao-tone-sky ao-tone-icon flex h-9 w-9 shrink-0 items-center justify-center rounded-lg"><Activity className="h-4 w-4" /></span>
              <span className="flex-1 text-sm font-medium text-foreground">جلسات PPPoE</span>
              <span className="text-sm tabular-nums text-muted-foreground">{pppoeValue} {!pppoeMissing && sessionLabel}</span>
            </li>
            <li className="flex items-center gap-3 py-2.5">
              <span className="ao-tone-amber ao-tone-icon flex h-9 w-9 shrink-0 items-center justify-center rounded-lg"><ShieldBan className="h-4 w-4" /></span>
              <span className="flex-1 text-sm font-medium text-foreground">المشتركون المعزولون</span>
              <span className="text-sm tabular-nums text-muted-foreground">{missing('users') ? 'غير متاح' : fmtNum(stats?.isolatedCount, statsError)}</span>
            </li>
            {global && can('settings.view') && (
              <li className="flex items-center gap-3 py-2.5 last:pb-0">
                <span className="ao-tone-blue ao-tone-icon flex h-9 w-9 shrink-0 items-center justify-center rounded-lg"><Server className="h-4 w-4" /></span>
                <span className="flex-1 text-sm font-medium text-foreground">FreeRADIUS</span>
                {radiusQuery.isPending ? (
                  <span className="h-5 w-16 animate-pulse rounded-full bg-muted" />
                ) : radius ? (
                  <StatusPill tone={radius.running ? 'emerald' : 'red'}>{radius.running ? 'يعمل' : 'متوقف'}</StatusPill>
                ) : (
                  <StatusPill tone="slate">غير معروف</StatusPill>
                )}
              </li>
            )}
          </ul>
          <div className="mt-3 flex flex-wrap gap-2">
            {can('routers.view') && <Link href="/admin/network/routers" className="ao-focus inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-semibold text-foreground hover:border-primary/40 hover:text-primary"><RouterIcon className="h-3.5 w-3.5" />الراوترات / NAS</Link>}
            {can('network.view') && <Link href="/admin/network/health" className="ao-focus inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-semibold text-foreground hover:border-primary/40 hover:text-primary"><Activity className="h-3.5 w-3.5" />مركز الصحة</Link>}
            {global && can('settings.view') && <Link href="/admin/freeradius/status" className="ao-focus inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-semibold text-foreground hover:border-primary/40 hover:text-primary"><Server className="h-3.5 w-3.5" />FreeRADIUS</Link>}
          </div>
        </SectionCard>

        <SectionCard
          title={t('dashboard.paymentActivity')}
          description={'آخر المقبوضات الخارجية · ' + period}
          icon={<Wallet />}
          tone="emerald"
          bodyClassName="pt-2 sm:pt-2"
        >
          {paymentActivityQuery.isError || (!paymentActivityQuery.isPending && !Array.isArray(paymentActivityQuery.data?.activities)) ?
            <PanelReadError query={paymentActivityQuery} name="نشاط المدفوعات" /> : paymentActivityLoading && paymentActivities.length === 0 ? (
            <SkeletonRows rows={4} />
          ) : paymentActivities.length === 0 ? (
            <EmptyState compact icon={<Wallet />} title={t('dashboard.noPaymentActivity')} />
          ) : (
            <ul className="-mx-1 max-h-[296px] divide-y divide-border overflow-y-auto px-1">
              {paymentActivities.map((activity) => (
                <li key={activity.id} className="flex items-center gap-3 py-2.5">
                  <span className={`ao-tone-${methodTone[activity.methodLabel]} ao-tone-icon flex h-9 w-9 shrink-0 items-center justify-center rounded-lg`}>
                    <Wallet className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-foreground">{activity.customerName}</p>
                    <p className="truncate text-xs text-muted-foreground">{methodLabel[activity.methodLabel]} · {activity.actorLabel}</p>
                  </div>
                  <div className="shrink-0 text-end">
                    <p className="text-sm font-semibold tabular-nums text-foreground" dir="ltr">{fmtYER(activity.amount)}</p>
                    <p className="text-xs tabular-nums text-muted-foreground">{activity.paidLabel}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        <SectionCard
          className="lg:col-span-2 xl:col-span-1"
          title="فواتير الأيام السبعة بدءًا من اليوم"
          description={due && !statsError ? `${due.invoices} فاتورة · ${due.customers} مشتركين مختلفين` : 'وفق تقويم عدن'}
          icon={<CalendarClock />}
          tone="red"
          action={can('invoices.view') && <Link href={dueUrl('next7')} className="ao-focus rounded text-xs font-semibold text-primary hover:underline">عرض الكل</Link>}
          bodyClassName="pt-2 sm:pt-2"
        >
          {due && !statsError && can('invoices.view') &&
            <Link className="ao-focus mb-2 flex min-h-11 items-center justify-between rounded-lg bg-muted px-3 text-sm" href={dueUrl('past')}>
              <span>متأخرات قبل اليوم</span><bdi>{due.past}</bdi>
            </Link>}
          {statsError || missing('upcoming') ? <PanelReadError query={dashboardQuery} name="الفواتير المستحقة" />
          : !stats ? <SkeletonRows rows={4} />
          : stats.upcomingInvoices.length === 0 ? (
            <EmptyState compact icon={<CheckCircle2 />} title="لا توجد فواتير قريبة الاستحقاق" />
          ) : (
            <ul className="-mx-1 max-h-[296px] divide-y divide-border overflow-y-auto px-1">
              {stats.upcomingInvoices.map((inv) => {
                const isOverdue = inv.daysUntilDue < 0;
                const isUrgent = !isOverdue && inv.daysUntilDue <= 3;
                const tone: Tone = isOverdue ? 'red' : isUrgent ? 'amber' : 'slate';
                const labelText = isOverdue ? `متأخرة ${Math.abs(inv.daysUntilDue)} يومًا` : inv.daysUntilDue === 0 ? 'اليوم' : `متبقي ${inv.daysUntilDue} يومًا`;
                return (
                  <li key={inv.invoiceNumber} className="flex items-center gap-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-foreground">{inv.customerName}</p>
                      <p className="truncate text-xs text-muted-foreground">{inv.invoiceNumber} · {inv.customerUsername}</p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <span className="text-sm font-semibold tabular-nums text-foreground" dir="ltr">{fmtYER(inv.amount)}</span>
                      <StatusPill tone={tone} dot={false}>{labelText}</StatusPill>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </SectionCard>
      </div>

      {/* Quick actions */}
      <SectionCard title="إجراءات سريعة" description="الوظائف الأكثر استخدامًا" icon={<Zap />} tone="amber">
        {visibleActions.length === 0 ? (
          <EmptyState compact icon={<Zap />} title="لا توجد إجراءات متاحة لهذا الحساب" />
        ) : (
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 xl:grid-cols-8">
            {visibleActions.map((a) => <QuickActionCard key={a.href} label={a.label} href={a.href} icon={a.icon} tone={a.tone} />)}
          </div>
        )}
      </SectionCard>

      {/* Agent sales + new customers */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <SectionCard
          title={t('dashboard.agentVoucherSales')}
          description={period + ' · ' + network}
          icon={<Store />}
          tone="violet"
          action={!statsError && !missing('agents') && <StatusPill tone="violet" dot={false}>{numberFormat.format(agentSalesTotal.count)} {t('dashboard.agentVouchersSold')}</StatusPill>}
          bodyClassName="pt-2 sm:pt-2"
        >
          {statsError || missing('agents') ? (
            <PanelReadError query={dashboardQuery} name="مبيعات الوكلاء" />
          ) : loading ? <SkeletonRows rows={3} /> : agentSales.length === 0 ? (
            <EmptyState compact icon={<Store />} title={t('dashboard.noAgentSales')} />
          ) : (
            <>
              <ul className="divide-y divide-border">
                {agentSales.map((agent, i) => (
                  <li key={agent.agentId} className="flex items-center gap-3 py-2.5">
                    <span className="ao-gradient-primary flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-bold text-white">{i + 1}</span>
                    <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{agent.agentName}</span>
                    <span className="w-16 text-end text-sm tabular-nums text-muted-foreground">{numberFormat.format(agent.sold)}</span>
                    <span className="w-28 text-end text-sm font-semibold tabular-nums text-foreground" dir="ltr">{fmtYER(agent.revenue)}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-2 flex items-center justify-between border-t border-border pt-3">
                <span className="text-xs text-muted-foreground">{t('dashboard.agentTotalRevenue')}</span>
                <span className="text-sm font-bold tabular-nums text-foreground" dir="ltr">{fmtYER(agentSalesTotal.revenue)}</span>
              </div>
            </>
          )}
        </SectionCard>

        <SectionCard
          className="xl:col-span-2"
          title={t('dashboard.newCustomers')}
          description={periodLabel}
          icon={<UserPlus />}
          tone="blue"
          action={!newCustomersQuery.isError && newCustomersQuery.data && <StatusPill tone="blue" dot={false}>{numberFormat.format(newCustomersQuery.data.count)} {t('dashboard.customers')}</StatusPill>}
          bodyClassName="px-0 pb-0 sm:px-0 sm:pb-0"
        >
          {newCustomersQuery.isError || (!newCustomersQuery.isPending && !Array.isArray(newCustomersQuery.data?.customers)) ?
            <PanelReadError query={newCustomersQuery} name="المشتركين الجدد" /> : newCustomersLoading ? (
            <div className="px-4 pb-4 sm:px-5"><SkeletonRows rows={3} /></div>
          ) : newCustomers.length === 0 ? (
            <EmptyState compact icon={<UserPlus />} title={t('dashboard.noNewCustomers')} />
          ) : (
            <div className="overflow-x-auto">
              <table className="ao-table w-full text-start">
                <thead>
                  <tr className="border-y border-border">
                    {[t('dashboard.customerName'), 'اسم المستخدم', t('dashboard.package'), 'المنطقة', t('dashboard.registeredAt'), 'الحالة'].map((h) => (
                      <th key={h} className="whitespace-nowrap px-4 py-2.5 sm:px-5">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {newCustomers.map((c) => {
                    const key = c.status.toLowerCase();
                    const tone: Tone = key === 'active' ? 'emerald' : key === 'isolated' || key === 'suspended' ? 'amber' : key === 'blocked' || key === 'stop' ? 'red' : 'slate';
                    return (
                      <tr key={c.id}>
                        <td className="whitespace-nowrap px-4 py-3 text-sm font-medium text-foreground sm:px-5">{c.name}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-sm text-muted-foreground sm:px-5">{c.username}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-sm text-muted-foreground sm:px-5">{c.profile?.name || '-'}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-sm text-muted-foreground sm:px-5">{c.area?.name || '-'}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-sm tabular-nums text-muted-foreground sm:px-5">{c.createdLabel}</td>
                        <td className="whitespace-nowrap px-4 py-3 sm:px-5"><StatusPill tone={tone}>{STATUS_DISPLAY[key]?.label ?? c.status}</StatusPill></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex flex-wrap justify-end gap-3 px-4 text-sm">
            {current && <button className="min-h-[44px]" onClick={() => setPosition(undefined)}>العودة للبداية</button>}
            {current && current.cursors.length > 1 && <button className="min-h-[44px]" onClick={() =>
              setPosition({ ...current, cursors: current.cursors.slice(0,-1) })}>السابق</button>}
            {!newCustomersQuery.isError && customerPage?.nextCursor && customerPage.snapshot &&
              <button className="min-h-[44px]" disabled={newCustomersLoading} onClick={() =>
                setPosition({ scope: customerScope, snapshot: customerPage.snapshot!,
                  cursors: [...(current?.cursors ?? []), customerPage.nextCursor!] })}>التالي</button>}
          </div>
        </SectionCard>
      </div>
      {!analyticsQuery.isError && analyticsData?.sessions?.dailyUsage?.some(d => d.intervals || d.gaps) && (
        <details className="rounded-xl border border-border bg-card p-4">
          <summary className="cursor-pointer font-semibold">استهلاك جلسات RADIUS المقاس بتوقيت عدن</summary>
          <p className="my-2 text-sm">الفترات المرصودة فقط. لا تشمل المجاميع الفجوات أو الفترات السابقة لأول عينة.</p>
          {analyticsData.sessions.dailyUsage.map(d => <div key={d.day} className="flex flex-wrap gap-3 py-2 text-sm">
            <bdi>{d.day}</bdi>
            {d.uploadBytes == null || d.downloadBytes == null ? 'غير متاح' :
              <span>رفع {numberFormat.format(Number(d.uploadBytes))} بايت · تنزيل {numberFormat.format(Number(d.downloadBytes))} بايت</span>}
            <span>الشبكات {d.sources} من {d.expectedSources} · الفجوات {d.gaps}</span>
          </div>)}
        </details>
      )}
    </div>
  );
}
