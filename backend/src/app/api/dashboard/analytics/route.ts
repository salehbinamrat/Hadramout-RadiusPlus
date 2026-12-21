import { subscriberRouterEvidence, onlineRouterSelect } from '@/server/services/radius/access-policy';
import { postedLedgerWhere } from '@/server/finance/posted-ledger';
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/server/db/client";
import { requirePermission } from "@/server/middleware/api-auth";
import { resolveSessionOperatorScope } from "@/server/auth/resolve-operator-scope";
import { buildPppoeScopeWhere, intersectRouterScope } from "@/server/auth/tenant-scope";
import { ADEN_OFFSET_MS, dashboardPeriodEnd, getAdenMonthKey, parseAdenMonthRange } from "@/server/finance/aden-period";
import { readRevenueSeries, emptyRevenue, customerPredicate } from '@/server/finance/revenue-series';
import { voucherSaleWhere } from '@/server/finance/dashboard-financials';
import { Prisma } from '@prisma/client';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const MONTH_NAMES = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

function adenMonthBounds(year: number, monthZeroBased: number) {
  const startUtc = new Date(Date.UTC(year, monthZeroBased, 1, 0, 0, 0, 0) - ADEN_OFFSET_MS);
  const endExclusiveUtc = new Date(Date.UTC(year, monthZeroBased + 1, 1, 0, 0, 0, 0) - ADEN_OFFSET_MS);
  const labelDate = new Date(Date.UTC(year, monthZeroBased, 1));
  return {
    startUtc,
    endExclusiveUtc,
    monthIndex: labelDate.getUTCMonth(),
    yearNum: labelDate.getUTCFullYear(),
  };
}

export async function GET(request: NextRequest) {
  try {
    const authCheck = await requirePermission('dashboard.view');
    if (!authCheck.authorized) return authCheck.response;

    const operatorScope = await resolveSessionOperatorScope(authCheck.session);
    if (operatorScope.isDenied) {
      return NextResponse.json(
        { success: false, error: 'ليس لديك صلاحية عرض التحليلات.' },
        { status: 403 },
      );
    }

    const { searchParams } = new URL(request.url);
    const type = searchParams.get('type') || 'all';
    const requestedRouterId = searchParams.get('routerId');
    const cleanRouterId = requestedRouterId && requestedRouterId !== 'all' ? requestedRouterId.trim() : null;

    const routerScope = intersectRouterScope(operatorScope, cleanRouterId, 'routerId');
    const routerIdScope = intersectRouterScope(operatorScope, cleanRouterId, 'id');
    const pppoeScope = buildPppoeScopeWhere(operatorScope, cleanRouterId);

    if (!routerScope.allowed && !pppoeScope.allowed) {
      return NextResponse.json(
        { success: false, error: 'ليس لديك صلاحية عرض تحليلات هذه الشبكة.' },
        { status: 403 },
      );
    }

    const useGlobalLedger = operatorScope.isGlobal && !cleanRouterId;
    const measuredAt = new Date();
    const period = parseAdenMonthRange(searchParams.get('month'), measuredAt);
    if (!period.valid) return NextResponse.json({ success: false, error: period.error }, { status: 400 });
    const currentYear = period.year, currentMonth = period.month - 1;
    const end = dashboardPeriodEnd(period, measuredAt);
    const now = new Date(+end - 1);

    const result: Record<string, unknown> = {};

    const months = Array.from({ length: 12 }, (_, index) => {
      const bounds = adenMonthBounds(currentYear, currentMonth - 11 + index);
      return { ...bounds, key: getAdenMonthKey(bounds.startUtc) };
    });
    const grouped = ['all','financial','revenue'].includes(type)
      ? await readRevenueSeries(prisma, operatorScope, cleanRouterId, months[0].startUtc, end, 'month')
      : new Map<string, ReturnType<typeof emptyRevenue>>();
    const currentRevenue = grouped.get(months[11].key) ?? emptyRevenue();

    if (type === 'all' || type === 'revenue') {
      const monthlyRevenue = months.map(m => ({
        month: MONTH_NAMES[m.monthIndex] + ' ' + String(m.yearNum).slice(-2),
        revenue: grouped.get(m.key)?.income ?? 0,
        unestablishedCount: grouped.get(m.key)?.unestablishedCount ?? 0,
      }));
      let revenueByCategory: Array<{ category: string; amount: number }> = [];

      if (useGlobalLedger) {
        const categoryRevenue = await prisma.transaction.groupBy({
          by: ['categoryId'],
          where: {
            ...postedLedgerWhere(),
            type: 'INCOME',
            date: { gte: period.startUtc, lt: end },
          },
          _sum: { amount: true },
        });
        const categories = await prisma.transactionCategory.findMany({
          where: { id: { in: categoryRevenue.map((c) => c.categoryId).filter(Boolean) as string[] } },
        });
        const categoryMap = new Map(categories.map((c) => [c.id, c.name]));
        revenueByCategory = categoryRevenue
          .filter((c) => c.categoryId)
          .map((c) => ({
            category: categoryMap.get(c.categoryId!) || 'أخرى',
            amount: Number(c._sum.amount) || 0,
          }))
          .sort((a, b) => b.amount - a.amount)
          .slice(0, 6);
      } else {
        const { hotspot: hotspotTotal, broadband: broadbandTotal } = currentRevenue;
        revenueByCategory = [
          { category: 'مبيعات الهوتسبوت', amount: hotspotTotal },
          { category: 'فواتير البرودباند', amount: broadbandTotal },
        ].filter((item) => item.amount > 0);
      }

      result.revenue = {
        monthly: monthlyRevenue,
        byCategory: revenueByCategory,
      };
    }

    // ==================== USER STATISTICS ====================
    if (type === 'all' || type === 'users') {
      const userBaseWhere = pppoeScope.allowed ? (pppoeScope.where as Record<string, unknown>) : { id: '__DENIED__' };

      const usersByStatus = await prisma.pppoeUser.groupBy({
        by: ['status'],
        where: userBaseWhere as any,
        _count: { id: true },
      });

      const statusMap: Record<string, string> = {
        active: 'نشط',
        expired: 'منتهي',
        suspended: 'موقوف',
        disabled: 'معطل',
      };

      const userStatusData = usersByStatus.map((u) => ({
        name: statusMap[u.status] || u.status,
        value: u._count.id,
      }));

      const growth = await prisma.$queryRaw<Array<{ bucket: string; qty: bigint }>>`
        SELECT CASE WHEN u.createdAt < ${months[0].startUtc} THEN 'earlier'
          ELSE DATE_FORMAT(DATE_ADD(u.createdAt, INTERVAL 3 HOUR), '%Y-%m') END AS bucket,
          COUNT(*) AS qty FROM pppoe_users u
        WHERE ${customerPredicate(pppoeScope)} AND u.createdAt < ${end}
        GROUP BY bucket`;
      const counts = new Map(growth.map(r => [r.bucket, Number(r.qty)]));
      let cumulativeTotal = counts.get('earlier') ?? 0;
      const userGrowth = months.map(m => {
        const newUsers = counts.get(m.key) ?? 0;
        cumulativeTotal += newUsers;
        return { month: MONTH_NAMES[m.monthIndex] + ' ' + String(m.yearNum).slice(-2), newUsers, totalUsers: cumulativeTotal };
      });

      result.users = {
        byStatus: userStatusData,
        growth: userGrowth,
      };
    }

    // ==================== HOTSPOT ANALYTICS ====================
    if (type === 'all' || type === 'hotspot') {
      const voucherBaseWhere = routerScope.allowed
        ? (routerScope.where as Record<string, unknown>)
        : { id: '__DENIED__' };

      const vouchersByProfile = await prisma.hotspotVoucher.groupBy({
        by: ['profileId'],
        where: {
          ...(voucherBaseWhere as any),
          ...voucherSaleWhere(period.startUtc, end),
        },
        _count: true,
      });

      const profiles = await prisma.hotspotProfile.findMany({
        where: { id: { in: vouchersByProfile.map((v) => v.profileId) } },
      });

      const profileMap = new Map(profiles.map((p) => [p.id, p.name]));
      const voucherSalesData = vouchersByProfile
        .map((v) => ({
          profile: profileMap.get(v.profileId) || 'غير معروف',
          sold: v._count || 0,
        }))
        .sort((a, b) => b.sold - a.sold)
        .slice(0, 8);

      const vouchersByStatus = await prisma.hotspotVoucher.groupBy({
        by: ['status'],
        where: voucherBaseWhere as any,
        _count: true,
      });

      const voucherStatusData = vouchersByStatus.map((v) => ({
        name: v.status,
        value: v._count || 0,
      }));

      result.hotspot = {
        salesByProfile: voucherSalesData,
        byStatus: voucherStatusData,
      };
    }

    // ==================== SESSION MONITORING ====================
    if (type === 'all' || type === 'sessions') {
      const routers = routerIdScope.allowed ? await prisma.router.findMany({
        where: { ...routerIdScope.where, authMode: 'radius' }, select: onlineRouterSelect,
      }) : [];
      const evidence = await subscriberRouterEvidence(prisma, routers);
      const ips = [...new Set([...evidence.values()].flatMap(r => r.addresses))];
      const allowedNas = useGlobalLedger ? Prisma.sql`1=1` : ips.length
        ? Prisma.sql`nasipaddress IN (${Prisma.join(ips)})` : Prisma.sql`0=1`;
      // A branch restriction must apply to the history query as well as
      // the live PPPoE counts. Exclude synthetic synchronization sessions.
      const area = operatorScope.allowedAreaId ? Prisma.sql`AND EXISTS (
        SELECT 1 FROM pppoe_users u WHERE u.username = radacct.username AND ${customerPredicate(pppoeScope)}
      )` : Prisma.empty;
      const nas = Prisma.sql`${allowedNas} AND acctsessionid NOT LIKE 'mt-sync-%'
        AND acctsessionid NOT LIKE 'hs-sync-%' ${area}`;
      const hour = 3600000, day = 24 * hour;
      const firstHour = now.getTime() - day;
      const lastDay = Math.floor((now.getTime() + ADEN_OFFSET_MS) / day) * day - ADEN_OFFSET_MS;
      // Count interval overlap by start/end buckets, not 48 independent scans.
      const [spans, traffic] = await Promise.all([
        prisma.$queryRaw<Array<{ firstSlot: number; lastSlot: number; kind: number; qty: bigint }>>`
          SELECT GREATEST(0,FLOOR(TIMESTAMPDIFF(MICROSECOND, ${new Date(firstHour)},acctstarttime)/3600000000)) AS firstSlot,
            IF(acctstoptime IS NULL,23,LEAST(23,FLOOR(TIMESTAMPDIFF(MICROSECOND,${new Date(firstHour)},acctstoptime)/3600000000))) AS lastSlot,
            (groupname = 'hotspot' OR groupname LIKE 'hotspot-%') AS kind, COUNT(*) AS qty
          FROM radacct WHERE ${nas} AND acctstarttime <= ${now}
            AND (acctstoptime IS NULL OR acctstoptime >= ${new Date(firstHour)})
          GROUP BY firstSlot,lastSlot,kind`,
        prisma.$queryRaw<Array<{ bucket: string; up: bigint; down: bigint }>>`
          SELECT DATE_FORMAT(DATE_ADD(acctstarttime, INTERVAL 3 HOUR),'%Y-%m-%d') AS bucket,
            SUM(acctinputoctets) AS up, SUM(acctoutputoctets) AS down FROM radacct
          WHERE ${nas} AND acctstarttime >= ${new Date(lastDay - 6 * day)} AND acctstarttime < ${end}
          GROUP BY bucket`,
      ]);
      const sessionsData = Array.from({ length: 24 }, (_, i) => ({
        time: String(new Date(firstHour + (i+1)*hour + ADEN_OFFSET_MS).getUTCHours()).padStart(2,'0') + ':00',
        pppoe: 0, hotspot: 0,
      }));
      for (const span of spans) {
        for (let j = Number(span.firstSlot); j <= Number(span.lastSlot); j++) {
          sessionsData[j][Number(span.kind) ? 'hotspot' : 'pppoe'] += Number(span.qty);
        }
      }
      const bandwidthData = Array.from({ length: 7 }, (_, i) => {
        const label = new Date(lastDay + (i - 6)*day + ADEN_OFFSET_MS);
        const row = traffic.find(t => t.bucket === label.toISOString().slice(0,10));
        return { time: label.getUTCDate() + '/' + (label.getUTCMonth()+1),
          upload: Math.round(Number(row?.up ?? 0)/1048576), download: Math.round(Number(row?.down ?? 0)/1048576) };
      });

      // The legacy series groups lifetime counters by session start. Daily
      // usage only contains actually observed deltas, never those totals.
      const days = bandwidthData.map((_,i) =>
        new Date(lastDay + (i - 6)*day + ADEN_OFFSET_MS).toISOString().slice(0,10));
      const dailyUsage = operatorScope.allowedAreaId ? null :
        await import('@/server/services/radius/usage-sampler')
          .then(m => m.usageSeries(routers.map(r => r.id), days)).catch(() => null);
      result.sessions = {
        dailyUsage, bandwidthBasis: 'session-start', bandwidthLabel: 'إجمالي عدادات الجلسات حسب يوم بدئها',
        hourly: sessionsData,
        bandwidth: bandwidthData,
      };
    }

    // ==================== FINANCIAL OVERVIEW ====================
    if (type === 'all' || type === 'financial') {
      const incomeExpenseData = months.slice(-6).map((m, i) => ({
        month: MONTH_NAMES[m.monthIndex],
        income: grouped.get(m.key)?.income ?? 0,
        previousIncome: grouped.get(months[i].key)?.income ?? 0,
        expense: grouped.get(m.key)?.expense ?? 0,
        unestablishedCount: grouped.get(m.key)?.unestablishedCount ?? 0,
      }));

      let topRevenueData: Array<{ source: string; amount: number }> = [];

      if (useGlobalLedger) {
        const topSources = await prisma.transaction.groupBy({
          by: ['description'],
          where: {
            ...postedLedgerWhere(),
            type: 'INCOME',
            date: { gte: period.startUtc, lt: end },
          },
          _sum: { amount: true },
          orderBy: { _sum: { amount: 'desc' } },
          take: 5,
        });
        topRevenueData = topSources.map((s) => ({
          source: s.description?.substring(0, 30) || 'أخرى',
          amount: Number(s._sum.amount) || 0,
        }));
      } else {
        const { hotspot: hotspotSum, broadband: broadbandSum } = currentRevenue;
        topRevenueData = [
          { source: 'مبيعات كروت الهوتسبوت', amount: hotspotSum },
          { source: 'فواتير البرودباند', amount: broadbandSum },
        ].filter((item) => item.amount > 0);
      }

      result.financial = {
        incomeExpense: incomeExpenseData,
        topSources: topRevenueData,
      };
    }

    return NextResponse.json({
      success: true,
      monthKey: period.monthKey,
      data: result,
    });
  } catch (error) {
    console.error("Analytics error:", error);
    return NextResponse.json(
      { success: false, error: 'تعذر تحميل بيانات التحليلات.' },
      { status: 500 },
    );
  }
}
