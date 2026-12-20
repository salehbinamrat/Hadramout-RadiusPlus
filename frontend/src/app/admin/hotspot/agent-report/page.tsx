'use client';

import { useState, Fragment } from 'react';
import { RefreshCw, ChevronLeft, ChevronRight, Users, Ticket, Wallet, TrendingUp, Package, Phone, Router } from 'lucide-react';
import { formatCurrency } from '@/lib/utils';
import { useApiQuery } from '@/lib/api/hooks';
import { formatSettlementDay } from '@/lib/collector-settlements-display';

import { priceGapNotice, unitPriceLabel, type HistoricalGaps } from '@/lib/agent-report-prices';

interface ProfileBreakdown {
  profileName: string;
  generated: number;
  waiting: number;
  active: number;
  expired: number;
  sold: number;
  sellingPrice: number | null;
  costPrice: number | null;
  resellerFee: number | null;
  revenue: number;
  commission: number;
}

interface AgentReportItem extends HistoricalGaps {
  agentId: string;
  agentName: string;
  agentPhone: string;
  isActive: boolean;
  balance: number;
  router: { id: string; name: string } | null;
  totalGenerated: number;
  waiting: number;
  active: number;
  expired: number;
  sold: number;
  totalRevenue: number;
  totalCommission: number;
  adminEarnings: number;
  salesCount: number;
  totalSalesAmount: number;
  paidCount: number;
  paidAmount: number;
  unpaidCount: number;
  unpaidAmount: number;
  grossCommission: number;
  reservedAmount: number;
  cancelledAmount: number;
  pausedStock: number;
  cancelledStock: number;
  currentStock: number;
  stockValue: number;
  profileBreakdown: ProfileBreakdown[];
}

interface AgentReportResponse {
  type: string;
  periodLabel: string;
  periodKey: string;
  dateStart: string;
  dateEnd: string;
  report: AgentReportItem[];
  summary: {
    totalAgents: number;
    totalGenerated: number;
    totalSold: number;
    totalRevenue: number;
    totalCommission: number;
    totalAdminEarnings: number;
    totalStock: number;
    totalStockValue: number;
    totalSalesAmount: number;
    totalPaidAmount: number;
    totalUnpaidAmount: number;
  };
  agentId: string | null;
  routerId: string | null;
  agents: { id: string; name: string; router:{id:string;name:string}|null }[];
}

function adenDate() {
  return new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10);
}

export default function AgentReportPage() {
  const [reportType, setReportType] = useState<'daily' | 'monthly'>('daily');
  const [dateValue, setDateValue] = useState<string>(adenDate);
  const [monthValue, setMonthValue] = useState<string>(() => adenDate().slice(0, 7));
  const [filterRouter, setFilterRouter] = useState('');
  const [filterAgent, setFilterAgent] = useState<string>('');
  const [expandedAgent, setExpandedAgent] = useState<string | null>(null);

  const shiftDate = (delta: number) => {
    setExpandedAgent(null);
    const d = new Date(dateValue + 'T00:00:00');
    d.setDate(d.getDate() + delta);
    setDateValue(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
  };

  const shiftMonth = (delta: number) => {
    setExpandedAgent(null);
    const [y, m] = monthValue.split('-').map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    setMonthValue(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  };

  const getPeriodLabel = () => reportType === 'daily'
    ? formatSettlementDay(dateValue)
    : new Intl.DateTimeFormat('ar-YE-u-nu-latn-ca-gregory', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(monthValue + '-01T00:00:00Z'));

  const queryParams: Record<string, string> = {
    type: reportType,
    ...(reportType === 'daily' ? { date: dateValue } : { month: monthValue }),
    ...(filterRouter ? { routerId: filterRouter } : {}),
    ...(filterAgent && filterAgent !== 'all' ? { agentId: filterAgent } : {}),
  };

  const { data: reportData, isLoading, error: loadError, refetch } = useApiQuery<AgentReportResponse>(
    '/api/hotspot/agent-report',
    { params: queryParams, staleTime: 30000 }
  );

  const periodKey = reportType === 'daily' ? dateValue : monthValue;
  const matchesPeriod = reportData?.type === reportType && reportData?.periodKey === periodKey &&
    (reportData.routerId ?? '') === filterRouter && (reportData.agentId ?? '') === filterAgent;
  const report = matchesPeriod && !loadError ? reportData?.report || [] : [];
  const priceNotice = priceGapNotice(report);
  const summary = matchesPeriod && !loadError ? reportData?.summary : undefined;
  const agents = reportData?.agents || [];
  const networks = new Map(agents.flatMap(a=>a.router ? [[a.router.id, a.router.name] as const] : []));
  const periodLabel = getPeriodLabel();

  return (
    <div dir="rtl" className="bg-background relative">
      <div className="relative z-10 space-y-6">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-[1.375rem] sm:text-2xl font-bold text-foreground flex items-center gap-3 tracking-tight">
              <span aria-hidden className="ao-gradient-primary hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white shadow-sm sm:inline-flex"><Users className="h-5 w-5" /></span>
              تقارير الموزعين
            </h1>
            <p className="text-xs sm:text-sm text-muted-foreground mt-1">
              يُحسب الإصدار بتاريخه والمبيع بتاريخ البيع أو أول استخدام، بتوقيت عدن. تُعرض حصص العمولات بتاريخ الاستحقاق والمخزون المتاح حاليًا.
            </p>
          </div>
          <button
            onClick={() => refetch()}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs bg-card border border-primary/30 rounded-lg hover:bg-primary/10 hover:border-primary/50 transition"
            title="تحديث البيانات"
          >
            <RefreshCw className="w-3.5 h-3.5 text-primary" />
          </button>
        </div>

        {/* Filters */}
        <div className="bg-card rounded-lg border border-border p-4 space-y-3">
          {/* Report Type Tabs */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted-foreground shrink-0">نوع التقرير:</span>
            <div className="flex gap-1">
              {(['daily', 'monthly'] as const).map(mode => (
                <button
                  key={mode}
                  onClick={() => { setExpandedAgent(null); setReportType(mode); }}
                  className={`px-3 py-1 text-xs rounded-md transition-colors font-medium ${
                    reportType === mode
                      ? 'bg-primary text-white '
                      : 'bg-muted text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {mode === 'daily' ? 'يومي' : 'شهري'}
                </button>
              ))}
            </div>
          </div>

          {/* Period Navigator + Agent Filter */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1 border border-border rounded-lg bg-muted/30 px-1 py-1">
              <button
                onClick={() => reportType === 'daily' ? shiftDate(-1) : shiftMonth(-1)}
                className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
               aria-label="السابق">
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
              <span className="text-xs font-medium text-foreground min-w-[145px] text-center">
                {getPeriodLabel()}
              </span>
              <button
                onClick={() => reportType === 'daily' ? shiftDate(1) : shiftMonth(1)}
                className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
               aria-label="التالي">
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
            </div>

            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              الشبكة
              <select
                value={filterRouter}
                onChange={e=>{ setExpandedAgent(null); setFilterAgent(''); setFilterRouter(e.target.value); }}
                className="px-2.5 py-1.5 text-xs border border-border rounded-md bg-card"
              >
                <option value="">جميع الشبكات المصرح بها</option>
                {filterRouter && !networks.has(filterRouter) && <option value={filterRouter}>الشبكة المحددة</option>}
                {[...networks].map(([id,name])=><option key={id} value={id}>{name}</option>)}
              </select>
            </label>
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">الموزع:</span>
              <select
                value={filterAgent}
                onChange={(e) => { setExpandedAgent(null); setFilterAgent(e.target.value); }}
                className="px-2.5 py-1.5 text-xs border border-border rounded-md bg-card"
              >
                <option value="">جميع الموزعين</option>
                {agents.map(a => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {priceNotice && (
          <p role="status" className="rounded-lg border border-warning/40 p-3 text-sm text-foreground">{priceNotice}</p>
        )}

        {/* Summary Cards */}
        {summary && (
          <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
            <div className="bg-card p-3 rounded-lg border border-primary/30 ">
              <div className="text-[11px] text-primary font-bold mb-1 flex items-center gap-1">
                <Users className="w-3 h-3" /> الموزعون
              </div>
              <div className="text-lg font-bold text-primary">{summary.totalAgents}</div>
            </div>
            <div className="bg-card p-3 rounded-lg border border-success/30 ">
              <div className="text-[11px] text-success font-bold mb-1 flex items-center gap-1">
                <Package className="w-3 h-3" /> المخزون الحالي
              </div>
              <div className="text-lg font-bold text-success">{summary.totalStock.toLocaleString()}</div>
            </div>
            <div className="bg-card p-3 rounded-lg border border-warning/30 ">
              <div className="text-[11px] text-warning font-bold mb-1 flex items-center gap-1">
                <Ticket className="w-3 h-3" /> المباع
              </div>
              <div className="text-lg font-bold text-warning">{summary.totalSold.toLocaleString()}</div>
            </div>
            <div className="bg-card p-3 rounded-lg border border-brand-500/30 ">
              <div className="text-[11px] text-brand-500 font-bold mb-1 flex items-center gap-1">
                <Wallet className="w-3 h-3" /> الإيرادات
              </div>
              <div className="text-sm font-bold text-brand-500">{formatCurrency(summary.totalRevenue)}</div>
            </div>
            <div className="bg-card p-3 rounded-lg border border-border ">
              <div className="text-[11px] text-primary font-bold mb-1 flex items-center gap-1">
                <TrendingUp className="w-3 h-3" /> حصص العمولات المستحقة
              </div>
              <div className="text-sm font-bold text-primary">{formatCurrency(summary.totalCommission)}</div>
            </div>
            <div className="bg-card p-3 rounded-lg border border-emerald/30 ">
              <div className="text-[11px] text-emerald-500 font-bold mb-1">حصة الإدارة</div>
              <div className="text-sm font-bold text-emerald-500">{formatCurrency(summary.totalAdminEarnings)}</div>
            </div>
          </div>
        )}

        {/* Agent Report Table */}
        <div className="ao-card overflow-hidden">
          <div className="px-4 py-3 border-b border-border">
            <h2 className="text-sm font-bold text-foreground">
              تفاصيل الموزعين — {periodLabel}
            </h2>
          </div>

          {loadError || (!isLoading && !matchesPeriod) ? (
            <div role="alert" className="p-4 text-sm text-muted-foreground">تعذر التحقق من بيانات الفترة المحددة. <button type="button" onClick={() => void refetch()} className="underline">إعادة المحاولة</button></div>
          ) : isLoading ? (
            <div className="p-4 sm:p-8 text-center text-muted-foreground text-sm">
              <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2" />
              جارٍ تحميل البيانات...
            </div>
          ) : report.length === 0 ? (
            <div className="p-4 sm:p-8 text-center text-muted-foreground text-sm">
              لا توجد بيانات لهذه الفترة
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="ao-table w-full text-xs">
                <thead className="bg-muted/50 border-b border-border">
                  <tr className="text-start text-muted-foreground">
                    <th className="px-3 py-2 font-medium">الموزع</th>
                    <th className="px-3 py-2 font-medium text-center">المنشأ</th>
                    <th className="px-3 py-2 font-medium text-center">المخزون</th>
                    <th className="px-3 py-2 font-medium text-center">المباع</th>
                    <th className="px-3 py-2 font-medium text-end">الإيرادات</th>
                    <th className="px-3 py-2 font-medium text-end">حصة الموزع</th>
                    <th className="px-3 py-2 font-medium text-end">حصة الإدارة</th>
                    <th className="px-3 py-2 font-medium text-center">الرصيد</th>
                    <th className="px-3 py-2 font-medium text-center">التفاصيل</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {report.map((item) => (
                    <Fragment key={item.agentId}>
                      <tr
                        className={`hover:bg-muted/30 transition-colors ${!item.isActive ? 'opacity-50' : ''}`}
                      >
                        <td className="px-3 py-2">
                          <div className="font-medium text-foreground">{item.agentName}</div>
                          <div className="text-[11px] text-muted-foreground flex items-center gap-1">
                            <Phone className="w-2.5 h-2.5" /> {item.agentPhone}
                            {item.router && (
                              <span className="flex items-center gap-0.5 ms-1">
                                <Router className="w-2.5 h-2.5" /> {item.router.name}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-center text-foreground">{item.totalGenerated}</td>
                        <td className="px-3 py-2 text-center">
                          <span className="text-success font-medium">{item.currentStock}</span>
                        </td>
                        <td className="px-3 py-2 text-center">
                          <span className="text-warning font-medium">{item.sold}</span>
                        </td>
                        <td className="px-3 py-2 text-end text-brand-500 font-medium">{formatCurrency(item.totalRevenue)}</td>
                        <td className="px-3 py-2 text-end text-primary font-medium">{formatCurrency(item.totalCommission)}</td>
                        <td className="px-3 py-2 text-end text-emerald-500 font-medium">{formatCurrency(item.adminEarnings)}</td>
                        <td className="px-3 py-2 text-center text-foreground">{formatCurrency(item.balance)}</td>
                        <td className="px-3 py-2 text-center">
                          <button
                            onClick={() => setExpandedAgent(expandedAgent === item.agentId ? null : item.agentId)}
                            className="px-2 py-0.5 text-[11px] bg-primary/10 text-primary rounded hover:bg-primary/20 transition-colors"
                          >
                            {expandedAgent === item.agentId ? 'إغلاق' : 'عرض'}
                          </button>
                        </td>
                      </tr>
                      {expandedAgent === item.agentId && (
                        <tr key={item.agentId + '-detail'} className="bg-muted/20">
                          <td colSpan={9} className="px-4 py-3">
                            <div className="space-y-3">
                              {/* Sales transaction summary */}
                              <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-[11px]">
                                <div className="bg-card rounded p-2 border border-border">
                                  <div className="text-muted-foreground">عمليات البيع</div>
                                  <div className="font-bold text-foreground">{item.salesCount}x</div>
                                </div>
                                <div className="bg-card rounded p-2 border border-border">
                                  <div className="text-muted-foreground">إجمالي المبيعات</div>
                                  <div className="font-bold text-foreground">{formatCurrency(item.totalSalesAmount)}</div>
                                </div>
                                <div className="bg-card rounded p-2 border border-success/30">
                                  <div className="text-success">عمولة مسددة</div>
                                  <div className="font-bold text-success">{item.paidCount}x / {formatCurrency(item.paidAmount)}</div>
                                </div>
                                <div className="bg-card rounded p-2 border border-warning/30">
                                  <div className="text-warning">عمولة غير مسددة</div>
                                  <div className="font-bold text-warning">{item.unpaidCount}x / {formatCurrency(item.unpaidAmount)}</div>
                                </div>
                              </div>

                              <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
                                <span>عمولة المبيعات قبل التقسيم {formatCurrency(item.grossCommission)}</span>
                                <span>حصص محجوزة {formatCurrency(item.reservedAmount)}</span>
                                <span>حصص ملغاة {formatCurrency(item.cancelledAmount)}</span>
                              </div>
                              {/* Profile breakdown */}
                              {item.profileBreakdown.length > 0 && (
                                <div>
                                  <div className="text-[11px] font-bold text-muted-foreground mb-1">التفاصيل حسب الباقة:</div>
                                  <div className="overflow-x-auto">
                                    <table className="ao-table w-full text-[11px] border border-border rounded">
                                      <thead className="bg-muted/50">
                                        <tr className="text-start text-muted-foreground">
                                          <th className="px-2 py-1 font-medium">الباقة</th>
                                          <th className="px-2 py-1 font-medium text-center">المنشأ</th>
                                          <th className="px-2 py-1 font-medium text-center">المخزون</th>
                                          <th className="px-2 py-1 font-medium text-center">المباع</th>
                                          <th className="px-2 py-1 font-medium text-end">سعر البيع</th>
                                          <th className="px-2 py-1 font-medium text-end">عمولة الكروت قبل التقسيم</th>
                                          <th className="px-2 py-1 font-medium text-end">الإيرادات</th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-border">
                                        {item.profileBreakdown.map((pb, idx) => (
                                          <tr key={idx}>
                                            <td className="px-2 py-1 text-foreground font-medium">{pb.profileName}</td>
                                            <td className="px-2 py-1 text-center">{pb.generated}</td>
                                            <td className="px-2 py-1 text-center text-success">{pb.waiting}</td>
                                            <td className="px-2 py-1 text-center text-warning">{pb.sold}</td>
                                            <td className="px-2 py-1 text-end">{unitPriceLabel(pb.sellingPrice, formatCurrency)}</td>
                                            <td className="px-2 py-1 text-end text-primary">{formatCurrency(pb.commission)}</td>
                                            <td className="px-2 py-1 text-end text-brand-500">{formatCurrency(pb.revenue)}</td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                </div>
                              )}

                              {priceGapNotice([item]) && (
                                <p className="text-xs text-foreground">{priceGapNotice([item])}</p>
                              )}
                              {/* Stock value */}
                              <div className="text-[11px] text-muted-foreground">
                                قيمة المخزون الحالي: <span className="font-bold text-success">{formatCurrency(item.stockValue)}</span>
                                {' '}({item.currentStock} متاح، {item.pausedStock} معلّق، {item.cancelledStock} ملغى)
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
