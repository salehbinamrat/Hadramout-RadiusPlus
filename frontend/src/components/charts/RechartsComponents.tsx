'use client';

import { useState, useEffect } from 'react';
import {
  LineChart, Line, BarChart, Bar, PieChart, Pie, Cell,
  XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer,
  Area, AreaChart, ComposedChart
} from 'recharts';
import type { TooltipPayloadEntry, PieLabelRenderProps } from 'recharts';

function useResponsiveHeight(defaultHeight: number): number {
  const [height, setHeight] = useState(defaultHeight);
  useEffect(() => {
    const update = () => {
      if (window.innerWidth < 640) {
        setHeight(Math.round(defaultHeight * 0.75));
      } else {
        setHeight(defaultHeight);
      }
    };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [defaultHeight]);
  return height;
}

// Color palettes
// Azure Ocean palette (docs/AZURE_OCEAN_DESIGN_SYSTEM.md).
const COLORS = {
  primary: '#465fff',
  secondary: '#6366f1',
  success: '#10b981',
  warning: '#f59e0b',
  danger: '#ef4444',
  info: '#0ea5e9',
  purple: '#8b5cf6',
  pink: '#ec4899',
};

const PIE_COLORS = ['#465fff', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#0ea5e9'];

// Grid and axis read the theme so they stay visible in both modes.
const GRID_STROKE = 'var(--border)';
const AXIS_TICK = { fontSize: 11, fill: 'var(--muted-foreground)' };

// Types
export interface ChartData {
  [key: string]: string | number;
}

interface BaseChartProps {
  data: ChartData[];
  loading?: boolean;
  height?: number;
}

// Currency formatter
const compactAmount = new Intl.NumberFormat('ar-YE-u-nu-latn', {
  notation: 'compact', maximumFractionDigits: 1,
});
const formatCurrency = (value: number) => compactAmount.format(value);

// Custom tooltip
interface CustomTooltipProps {
  active?: boolean;
  payload?: ReadonlyArray<TooltipPayloadEntry>;
  label?: string | number;
  valuePrefix?: string;
  valueSuffix?: string;
}

const CustomTooltip = ({ active, payload, label, valuePrefix = '', valueSuffix = '' }: CustomTooltipProps) => {
  if (active && payload && payload.length) {
    return (
      <div dir="rtl" className="bg-popover text-popover-foreground border border-border rounded-xl shadow-[0_12px_32px_-12px_rgb(15_23_42/0.35)] px-3 py-2">
        <p className="text-xs font-medium text-foreground mb-1">{label}</p>
        {payload.map((entry: TooltipPayloadEntry, index: number) => (
          <p key={index} className="text-xs" style={{ color: entry.color }}>
            {entry.name}: {valuePrefix}{typeof entry.value === 'number' ? entry.value.toLocaleString('en-US') : entry.value}{valueSuffix}
          </p>
        ))}
      </div>
    );
  }
  return null;
};

// ==================== REVENUE CHART ====================
interface RevenueLineChartProps extends BaseChartProps {
  dataKey?: string;
}

export function RevenueLineChart({ data, loading, height = 250, dataKey = 'revenue' }: RevenueLineChartProps) {
  const h = useResponsiveHeight(height);
  if (loading) return <div className="flex items-center justify-center" style={{ height: h }}><span className="text-xs text-muted-foreground">جارٍ التحميل...</span></div>;
  if (!data || data.length === 0) return <div className="flex items-center justify-center" style={{ height: h }}><span className="text-xs text-muted-foreground">لا توجد بيانات متاحة</span></div>;

  return (
    <ResponsiveContainer width="100%" height={h}>
      <AreaChart data={data} margin={{ top: 5, right: 5, left: -15, bottom: 0 }}>
        <defs>
          <linearGradient id="revenueGradient" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor={COLORS.primary} stopOpacity={0.3}/>
            <stop offset="95%" stopColor={COLORS.primary} stopOpacity={0}/>
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke={GRID_STROKE} vertical={false} />
        <XAxis dataKey="month" tick={AXIS_TICK} tickLine={false} axisLine={false} />
        <YAxis tickFormatter={formatCurrency} tick={AXIS_TICK} tickLine={false} axisLine={false} />
        <Tooltip content={<CustomTooltip valuePrefix="" />} />
        <Area
          type="monotone"
          dataKey={dataKey}
          stroke={COLORS.primary}
          strokeWidth={3}
          fill="url(#revenueGradient)"
          name="الإيرادات"
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}

// ==================== CATEGORY BAR CHART ====================
interface CategoryBarChartProps extends BaseChartProps {
  dataKey?: string;
  nameKey?: string;
}

export function CategoryBarChart({ data, loading, height = 250, dataKey = 'amount', nameKey = 'category' }: CategoryBarChartProps) {
  const h = useResponsiveHeight(height);
  if (loading) return <div className="flex items-center justify-center" style={{ height: h }}><span className="text-xs text-muted-foreground">جارٍ التحميل...</span></div>;
  if (!data || data.length === 0) return <div className="flex items-center justify-center" style={{ height: h }}><span className="text-xs text-muted-foreground">لا توجد بيانات متاحة</span></div>;

  return (
    <ResponsiveContainer width="100%" height={h}>
      <BarChart data={data} margin={{ top: 5, right: 5, left: -15, bottom: 30 }}>
        <CartesianGrid strokeDasharray="3 3" stroke={GRID_STROKE} vertical={false} />
        <XAxis
          dataKey={nameKey}
          tick={AXIS_TICK}
          tickLine={false}
          axisLine={false}
          angle={-25}
          textAnchor="end"
          height={60}
          interval={0}
        />
        <YAxis tickFormatter={formatCurrency} tick={AXIS_TICK} tickLine={false} axisLine={false} />
        <Tooltip content={<CustomTooltip valuePrefix="" />} />
        <Bar dataKey={dataKey} fill={COLORS.primary} radius={[4, 4, 0, 0]} name="العدد" />
      </BarChart>
    </ResponsiveContainer>
  );
}

// ==================== USER STATUS PIE CHART ====================
interface UserStatusPieChartProps extends BaseChartProps {}

export function UserStatusPieChart({ data, loading, height = 200 }: UserStatusPieChartProps) {
  const h = useResponsiveHeight(height);
  if (loading) return <div className="flex items-center justify-center" style={{ height: h }}><span className="text-xs text-muted-foreground">جارٍ التحميل...</span></div>;
  if (!data || data.length === 0) return <div className="flex items-center justify-center" style={{ height: h }}><span className="text-xs text-muted-foreground">لا توجد بيانات متاحة</span></div>;

  const _total = data.reduce((sum, item) => sum + (Number(item.value) || 0), 0);

  return (
    <ResponsiveContainer width="100%" height={h}>
      <PieChart>
        <Pie
          data={data}
          cx="50%"
          cy="50%"
          innerRadius={45}
          outerRadius={70}
          paddingAngle={2}
          dataKey="value"
          nameKey="name"
          label={({ name, percent }: PieLabelRenderProps) => `${name} ${((percent || 0) * 100).toFixed(0)}%`}
          labelLine={false}
          stroke="var(--card)"
          strokeWidth={2}
        >
          {data.map((entry, index) => (
            <Cell key={`cell-${index}`} fill={PIE_COLORS[index % PIE_COLORS.length]} />
          ))}
        </Pie>
        <Tooltip formatter={(value) => [(Number(value) ?? 0).toLocaleString('en-US'), 'المستخدمون']} />
      </PieChart>
    </ResponsiveContainer>
  );
}

// ==================== USER GROWTH LINE CHART ====================
interface UserGrowthChartProps extends BaseChartProps {}

export function UserGrowthChart({ data, loading, height = 200 }: UserGrowthChartProps) {
  const h = useResponsiveHeight(height);
  if (loading) return <div className="flex items-center justify-center" style={{ height: h }}><span className="text-xs text-muted-foreground">جارٍ التحميل...</span></div>;
  if (!data || data.length === 0) return <div className="flex items-center justify-center" style={{ height: h }}><span className="text-xs text-muted-foreground">لا توجد بيانات متاحة</span></div>;

  return (
    <ResponsiveContainer width="100%" height={h}>
      <LineChart data={data} margin={{ top: 5, right: 5, left: -15, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke={GRID_STROKE} vertical={false} />
        <XAxis dataKey="month" tick={AXIS_TICK} tickLine={false} axisLine={false} />
        <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} />
        <Tooltip content={<CustomTooltip />} />
        <Line
          type="monotone"
          dataKey="newUsers"
          stroke={COLORS.success}
          strokeWidth={3}
          dot={{ fill: COLORS.success, r: 4 }}
          name="المستخدمون الجدد"
        />
        <Line
          type="monotone"
          dataKey="totalUsers"
          stroke={COLORS.secondary}
          strokeWidth={3}
          dot={{ fill: COLORS.secondary, r: 4 }}
          name="إجمالي المستخدمين"
        />
      </LineChart>
    </ResponsiveContainer>
  );
}

// ==================== VOUCHER SALES BAR CHART ====================
interface VoucherSalesChartProps extends BaseChartProps {}

export function VoucherSalesChart({ data, loading, height = 200 }: VoucherSalesChartProps) {
  const h = useResponsiveHeight(height);
  if (loading) return <div className="flex items-center justify-center" style={{ height: h }}><span className="text-xs text-muted-foreground">جارٍ التحميل...</span></div>;
  if (!data || data.length === 0) return <div className="flex items-center justify-center" style={{ height: h }}><span className="text-xs text-muted-foreground">لا توجد بيانات متاحة</span></div>;

  return (
    <ResponsiveContainer width="100%" height={h}>
      <BarChart data={data} layout="vertical" margin={{ top: 5, right: 5, left: 0, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke={GRID_STROKE} horizontal={false} />
        <XAxis type="number" tick={AXIS_TICK} tickLine={false} axisLine={false} />
        <YAxis dataKey="profile" type="category" tick={{ fontSize: 9 }} tickLine={false} axisLine={false} width={60} />
        <Tooltip content={<CustomTooltip />} />
        <Bar dataKey="sold" fill={COLORS.info} radius={[0, 4, 4, 0]} name="المبيعات" />
      </BarChart>
    </ResponsiveContainer>
  );
}

// ==================== VOUCHER STATUS PIE CHART ====================
interface VoucherStatusPieChartProps extends BaseChartProps {}

export function VoucherStatusPieChart({ data, loading, height = 200 }: VoucherStatusPieChartProps) {
  const h = useResponsiveHeight(height);
  if (loading) return <div className="flex items-center justify-center" style={{ height: h }}><span className="text-xs text-muted-foreground">جارٍ التحميل...</span></div>;
  if (!data || data.length === 0) return <div className="flex items-center justify-center" style={{ height: h }}><span className="text-xs text-muted-foreground">لا توجد بيانات متاحة</span></div>;

  const statusColors: Record<string, string> = {
    'ACTIVE': COLORS.success,
    'USED': COLORS.info,
    'EXPIRED': COLORS.danger,
    'UNUSED': COLORS.warning,
  };

  return (
    <ResponsiveContainer width="100%" height={h}>
      <PieChart>
        <Pie
          data={data}
          cx="50%"
          cy="50%"
          innerRadius={40}
          outerRadius={65}
          paddingAngle={2}
          dataKey="value"
          nameKey="name"
        >
          {data.map((entry, index) => (
            <Cell key={`cell-${index}`} fill={statusColors[entry.name as string] || PIE_COLORS[index % PIE_COLORS.length]} />
          ))}
        </Pie>
        <Tooltip formatter={(value) => [(Number(value) ?? 0).toLocaleString('en-US'), 'الكروت']} />
        <Legend
          layout="horizontal"
          verticalAlign="bottom"
          align="center"
          wrapperStyle={{ fontSize: '10px', paddingTop: '10px' }}
        />
      </PieChart>
    </ResponsiveContainer>
  );
}

// ==================== SESSIONS AREA CHART ====================
interface SessionsChartProps extends BaseChartProps {}

export function SessionsChart({ data, loading, height = 200 }: SessionsChartProps) {
  const h = useResponsiveHeight(height);
  if (loading) return <div className="flex items-center justify-center" style={{ height: h }}><span className="text-xs text-muted-foreground">جارٍ التحميل...</span></div>;
  if (!data || data.length === 0) return <div className="flex items-center justify-center" style={{ height: h }}><span className="text-xs text-muted-foreground">لا توجد بيانات متاحة</span></div>;

  return (
    <ResponsiveContainer width="100%" height={h}>
      <AreaChart data={data} margin={{ top: 5, right: 5, left: -15, bottom: 0 }}>
        <defs>
          <linearGradient id="pppoeGradient" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor={COLORS.primary} stopOpacity={0.4}/>
            <stop offset="95%" stopColor={COLORS.primary} stopOpacity={0}/>
          </linearGradient>
          <linearGradient id="hotspotGradient" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor={COLORS.warning} stopOpacity={0.4}/>
            <stop offset="95%" stopColor={COLORS.warning} stopOpacity={0}/>
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke={GRID_STROKE} vertical={false} />
        <XAxis dataKey="time" tick={AXIS_TICK} tickLine={false} axisLine={false} />
        <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} />
        <Tooltip content={<CustomTooltip />} />
        <Area type="monotone" dataKey="pppoe" stroke={COLORS.primary} fill="url(#pppoeGradient)" strokeWidth={3} name="PPPoE" />
        <Area type="monotone" dataKey="hotspot" stroke={COLORS.warning} fill="url(#hotspotGradient)" strokeWidth={3} name="Hotspot" />
        <Legend wrapperStyle={{ fontSize: '10px' }} />
      </AreaChart>
    </ResponsiveContainer>
  );
}

// ==================== BANDWIDTH CHART ====================
interface BandwidthChartProps extends BaseChartProps {}

export function BandwidthChart({ data, loading, height = 200 }: BandwidthChartProps) {
  const h = useResponsiveHeight(height);
  if (loading) return <div className="flex items-center justify-center" style={{ height: h }}><span className="text-xs text-muted-foreground">جارٍ التحميل...</span></div>;
  if (!data || data.length === 0) return <div className="flex items-center justify-center" style={{ height: h }}><span className="text-xs text-muted-foreground">لا توجد بيانات متاحة</span></div>;

  const formatBandwidth = (value: number) => {
    if (value >= 1024) return `${(value / 1024).toFixed(1)} GB`;
    return `${value.toFixed(0)} MB`;
  };

  return (
    <ResponsiveContainer width="100%" height={h}>
      <AreaChart data={data} margin={{ top: 5, right: 5, left: -15, bottom: 0 }}>
        <defs>
          <linearGradient id="uploadGradient" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor={COLORS.success} stopOpacity={0.4}/>
            <stop offset="95%" stopColor={COLORS.success} stopOpacity={0}/>
          </linearGradient>
          <linearGradient id="downloadGradient" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor={COLORS.info} stopOpacity={0.4}/>
            <stop offset="95%" stopColor={COLORS.info} stopOpacity={0}/>
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke={GRID_STROKE} vertical={false} />
        <XAxis dataKey="time" tick={AXIS_TICK} tickLine={false} axisLine={false} />
        <YAxis tickFormatter={formatBandwidth} tick={AXIS_TICK} tickLine={false} axisLine={false} />
        <Tooltip formatter={(value) => [formatBandwidth(Number(value) ?? 0), '']} />
        <Area type="monotone" dataKey="upload" stroke={COLORS.success} fill="url(#uploadGradient)" strokeWidth={3} name="الرفع" />
        <Area type="monotone" dataKey="download" stroke={COLORS.info} fill="url(#downloadGradient)" strokeWidth={3} name="التنزيل" />
        <Legend wrapperStyle={{ fontSize: '10px' }} />
      </AreaChart>
    </ResponsiveContainer>
  );
}

// ==================== INCOME VS EXPENSE CHART ====================
interface IncomeExpenseChartProps extends BaseChartProps {}

export function IncomeExpenseChart({ data, loading, height = 250 }: IncomeExpenseChartProps) {
  const h = useResponsiveHeight(height);
  if (loading) return <div className="flex items-center justify-center" style={{ height: h }}><span className="text-xs text-muted-foreground">جارٍ التحميل...</span></div>;
  if (!data || data.length === 0) return <div className="flex items-center justify-center" style={{ height: h }}><span className="text-xs text-muted-foreground">لا توجد بيانات متاحة</span></div>;

  return (
    <ResponsiveContainer width="100%" height={h}>
      <BarChart data={data} margin={{ top: 5, right: 5, left: -15, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke={GRID_STROKE} vertical={false} />
        <XAxis dataKey="month" tick={AXIS_TICK} tickLine={false} axisLine={false} />
        <YAxis tickFormatter={formatCurrency} tick={AXIS_TICK} tickLine={false} axisLine={false} />
        <Tooltip content={<CustomTooltip valuePrefix="" />} />
        <Legend wrapperStyle={{ fontSize: '10px' }} />
        <Bar dataKey="income" fill={COLORS.success} radius={[4, 4, 0, 0]} name="الإيرادات" />
        <Bar dataKey="expense" fill={COLORS.danger} radius={[4, 4, 0, 0]} name="المصروفات" />
      </BarChart>
    </ResponsiveContainer>
  );
}

// Daily and monthly figures share one YER scale and an accessible table.
interface RevenueTrendChartProps extends BaseChartProps {
  xKey?: string;
  showExpenses?: boolean;
}

export function RevenueTrendChart({
  data, loading, height = 240, xKey = 'month', showExpenses = false,
}: RevenueTrendChartProps) {
  const h = useResponsiveHeight(height);
  if (loading || !data?.length) {
    return <div className="flex items-center justify-center text-xs text-muted-foreground" style={{ height: h }}>
      {loading ? 'جارٍ التحميل…' : 'لا توجد بيانات متاحة'}
    </div>;
  }
  const comparison = data.every(point => typeof point.previousIncome === 'number');
  return (
    <div className="min-w-0">
      <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs font-medium text-foreground">
        <span className="flex items-center gap-1.5"><i aria-hidden className="size-2.5 rounded-sm bg-[#087E73] dark:bg-teal-400" />الإيرادات</span>
        {comparison && <span className="flex items-center gap-1.5"><i aria-hidden className="w-5 border-t-2 border-dashed border-[#9E3052] dark:border-rose-300" />إيرادات الفترة السابقة</span>}
        {showExpenses && <span className="flex items-center gap-1.5"><i aria-hidden className="size-2.5 rounded-sm bg-[#B56A15] dark:bg-amber-300" />المصروفات</span>}
      </div>
      <div dir="ltr" className="[--income:#087E73] [--comparison:#9E3052] [--expense:#B56A15] dark:[--income:#2dd4bf] dark:[--comparison:#fda4af] dark:[--expense:#fcd34d]">
        <ResponsiveContainer width="100%" height={h}>
          <ComposedChart data={data} margin={{ top: 10, right: 12, left: 0, bottom: 0 }} barGap={2}>
            <CartesianGrid strokeDasharray="3 4" stroke={GRID_STROKE} vertical={false} />
            <XAxis dataKey={xKey} minTickGap={16} tick={AXIS_TICK} tickLine={false} axisLine={false} />
            <YAxis tickFormatter={formatCurrency} tick={AXIS_TICK} tickLine={false} axisLine={false} width={68} />
            <Tooltip content={<CustomTooltip valueSuffix=" ر.ي" />} cursor={{ fill: 'var(--muted)', fillOpacity: 0.5 }} />
            <Bar dataKey="income" name="الإيرادات" fill="var(--income)" radius={[3, 3, 0, 0]} maxBarSize={42} isAnimationActive={false} />
            {showExpenses && <Bar dataKey="expense" name="المصروفات" fill="var(--expense)" radius={[3, 3, 0, 0]} maxBarSize={36} isAnimationActive={false} />}
            {comparison && <Line dataKey="previousIncome" name="إيرادات الفترة السابقة" stroke="var(--comparison)"
              strokeWidth={2.5} strokeDasharray="5 3" dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <details className="mt-2 text-xs">
        <summary className="ao-focus inline-flex min-h-11 cursor-pointer items-center rounded-lg font-semibold text-primary underline underline-offset-4">جدول القيم بالريال اليمني</summary>
        <div className="max-h-64 overflow-auto rounded-lg border border-border">
          <table className="w-full whitespace-nowrap text-start tabular-nums">
            <caption className="sr-only">القيم المالية بالريال اليمني حسب الفترة</caption>
            <thead className="sticky top-0 bg-muted"><tr className="[&>th]:p-2 [&>th]:text-start">
              <th scope="col">الفترة</th><th scope="col">الإيرادات</th>
              {comparison && <th scope="col">الإيرادات السابقة</th>}
              {showExpenses && <th scope="col">المصروفات</th>}
            </tr></thead>
            <tbody>{data.map(row => (
              <tr key={row[xKey]} className="border-t border-border [&>*]:p-2">
                <th scope="row" className="text-start font-medium">{row[xKey]}</th>
                <td>{row.income.toLocaleString('en-US')}</td>
                {comparison && <td>{row.previousIncome.toLocaleString('en-US')}</td>}
                {showExpenses && <td>{row.expense.toLocaleString('en-US')}</td>}
              </tr>
            ))}</tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

// ==================== STATUS DONUT (center total + legend) ====================
interface StatusDonutProps extends BaseChartProps {
  centerLabel?: string;
  colors?: Record<string, string>;
}

export function StatusDonut({ data, loading, height = 200, centerLabel = 'Total', colors = {} }: StatusDonutProps) {
  if (loading) return <div className="flex items-center justify-center" style={{ height }}><span className="text-xs text-muted-foreground">جارٍ التحميل...</span></div>;
  if (!data || data.length === 0) return <div className="flex items-center justify-center" style={{ height }}><span className="text-xs text-muted-foreground">لا توجد بيانات متاحة</span></div>;
  const total = data.reduce((sum, d) => sum + (Number(d.value) || 0), 0);
  const colorOf = (name: string, i: number) => colors[name] || PIE_COLORS[i % PIE_COLORS.length];

  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center xl:flex-col xl:items-stretch [&>div:first-child]:self-center">
      <div className="relative shrink-0" style={{ width: height, height }}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={data} dataKey="value" nameKey="name" innerRadius="68%" outerRadius="100%"
              paddingAngle={1} stroke="none" startAngle={90} endAngle={-270} isAnimationActive={false}>
              {data.map((d, i) => <Cell key={String(d.name)} fill={colorOf(String(d.name), i)} />)}
            </Pie>
            <Tooltip formatter={(value) => [(Number(value) ?? 0).toLocaleString('en-US'), 'المشتركون']} />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-2xl font-bold tabular-nums text-foreground">{total.toLocaleString('en-US')}</span>
          <span className="text-xs text-muted-foreground">{centerLabel}</span>
        </div>
      </div>
      <ul className="w-full min-w-0 flex-1 divide-y divide-border">
        {data.map((d, i) => {
          const v = Number(d.value) || 0;
          return (
            <li key={String(d.name)} className="flex items-center gap-2.5 py-2 text-sm">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: colorOf(String(d.name), i) }} />
              <span className="min-w-[4.5rem] flex-1 truncate text-foreground">{String(d.name)}</span>
              <span className="font-semibold tabular-nums text-foreground">{v.toLocaleString('en-US')}</span>
              <span className="w-14 text-right text-xs tabular-nums text-muted-foreground">{total ? ((v / total) * 100).toLocaleString('ar-u-nu-latn', { maximumFractionDigits: 1 }) : '0'}%</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
