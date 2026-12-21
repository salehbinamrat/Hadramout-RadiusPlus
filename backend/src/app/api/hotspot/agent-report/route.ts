import { Prisma } from '@prisma/client';
import { routerPredicate } from '@/server/finance/revenue-series';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { intersectRouterScope } from '@/server/auth/tenant-scope';
import { validSettlementCalendarDay } from '@/server/collector-settlement-dates';
import { refreshTimezoneFromDB } from '@/lib/timezone';
import { ADEN_OFFSET_MS } from '@/server/finance/aden-period';
import { voucherSaleWhere } from '@/server/finance/dashboard-financials';
import { distributionAccess, parentSelection, tree } from '@/server/auth/agent-distribution';
import { agentStock } from '@/server/services/agent-stock';

export const dynamic = 'force-dynamic';

/**
 * GET /api/hotspot/agent-report
 *
 * Query params:
 *   - type: "daily" | "monthly" (required)
 *   - date: YYYY-MM-DD (for daily)
 *   - month: YYYY-MM (for monthly)
 *   - agentId: specific agent (optional, "all" or empty = all agents)
 *
 * Returns per-agent breakdown with:
 *   - Current available stock, independent of date filters
 *   - Issuance by creation date, sales by the actual accounting date
 *   - Revenue, commission, admin earnings
 *   - Sales transaction data from agentSale table
 */
export async function GET(req: NextRequest) {
  try {
    const authCheck = await requirePermission('reports.view');
    if (!authCheck.authorized) return authCheck.response;

    const { searchParams } = new URL(req.url);
    const type = searchParams.get('type') || 'daily';
    const dateParam = searchParams.get('date');
    const monthParam = searchParams.get('month');
    const agentId = searchParams.get('agentId');
    const operatorScope = await resolveSessionOperatorScope(authCheck.session);
    const requestedRouterId = searchParams.get('routerId');
    const scope = intersectRouterScope(operatorScope, requestedRouterId);
    if (!scope.allowed) {
      return NextResponse.json({ error: 'ليس لديك صلاحية عرض تقارير هذه الشبكة.' }, { status: 403 });
    }

    if (type !== 'daily' && type !== 'monthly') return NextResponse.json({ error: 'نوع التقرير غير صالح' }, { status: 400 });
    await refreshTimezoneFromDB();
    // Financial reports use Aden calendar days even when a browser uses another zone.
    const now = new Date();
    const adenDate = new Date(+now + ADEN_OFFSET_MS).toISOString().slice(0, 10);
    const midnight = (day: string) => new Date(day + 'T00:00:00+03:00');
    let dateStart: Date;
    let dateEnd: Date;
    let periodKey: string;
    let periodLabel: string;

    if (type === 'monthly') {
      const monthStr = monthParam ?? adenDate.slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(monthStr) || !validSettlementCalendarDay(monthStr + '-01')) return NextResponse.json({ error: 'الشهر غير صالح' }, { status: 400 });
      const [y, m] = monthStr.split('-').map(Number);
      const last = new Date(0);
      last.setUTCFullYear(y, m, 0);
      const lastDay = String(last.getUTCDate()).padStart(2, '0');
      dateStart = midnight(monthStr + '-01');
      dateEnd = new Date(+midnight(monthStr + '-' + lastDay) + 86400000 - 1);
      periodKey = monthStr;
      periodLabel = new Intl.DateTimeFormat('ar-YE-u-nu-latn-ca-gregory', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(monthStr + '-01T00:00:00Z'));
    } else {
      const dateStr = dateParam ?? adenDate;
      if (!validSettlementCalendarDay(dateStr)) return NextResponse.json({ error: 'تاريخ التقرير غير صالح' }, { status: 400 });
      dateStart = midnight(dateStr);
      dateEnd = new Date(+dateStart + 86400000 - 1);
      periodKey = dateStr;
      // Calendar labels are not UTC instants derived from a local midnight.
      periodLabel = new Intl.DateTimeFormat('ar-YE-u-nu-latn-ca-gregory', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(dateStr + 'T00:00:00Z'));
    }

    const allAgents = await prisma.agent.findMany({
      where: scope.where, select: {id:true,name:true,router:{select:{id:true,name:true}}}, orderBy: [{name:'asc'},{id:'asc'}], take: 5001,
    });
    const selected = agentId && agentId !== 'all' ? agentId : null;
    if (!selected && allAgents.length > 5000) return NextResponse.json({ error:'حدّد شبكة أو وكيلاً للتقرير' }, { status:413 });
    const agents = await prisma.agent.findMany({
      where: { ...scope.where, ...(selected ? { id: selected } : {}) },
      select: { ...parentSelection, ...tree, phone:true,balance:true,router:{select:{id:true,name:true}} },
      orderBy: [{name:'asc'},{id:'asc'}], take:5001,
    });
    const ids = agents.map(a=>a.id);
    const base = { ...scope.where, agentId:{in:ids} };
    const access = new Map(agents.map(a => [a.id, distributionAccess(a)]));
    const end = new Date(+dateEnd + 1);
    // Each group has a different time axis. Never sum the commission rows as sales.
    const [generated, groups, stock, sales] = await Promise.all([
      prisma.hotspotVoucher.groupBy({
        by:['agentId','profileId'], where:{...base, createdAt:{gte:dateStart,lt:end}}, _count:{_all:true},
      }),
      prisma.hotspotVoucher.groupBy({
        by:['agentId','profileId','status'], where:{ ...base, ...voucherSaleWhere(dateStart,end) },
        _count: { _all:true, snapshotSellingPrice:true, snapshotCostPrice:true, snapshotResellerFee:true },
        _sum: { snapshotSellingPrice:true,snapshotResellerFee:true,snapshotCostPrice:true },
        _min: { snapshotSellingPrice:true,snapshotResellerFee:true,snapshotCostPrice:true },
        _max: { snapshotSellingPrice:true,snapshotResellerFee:true,snapshotCostPrice:true },
      }),
      agentStock(prisma,scope,access,now),
      ids.length ? prisma.$queryRaw<Array<{agentId:string;paymentStatus:string;qty:bigint;total:bigint}>>`
        SELECT s.agentId,s.paymentStatus,COUNT(*) AS qty,SUM(s.amount) AS total
        FROM agent_sales s JOIN hotspot_vouchers v ON v.code=s.voucherCode
        WHERE s.agentId IN (${Prisma.join(ids)}) AND ${routerPredicate(scope,Prisma.sql`v.routerId`)}
          AND COALESCE(v.settledAt,s.createdAt) >= ${dateStart} AND COALESCE(v.settledAt,s.createdAt) < ${end}
        GROUP BY s.agentId,s.paymentStatus` : [],
    ]);
    const profileIds = new Set([...groups, ...generated].map(g=>g.profileId));
    for (const item of stock.values()) for (const id of item.profiles.keys()) profileIds.add(id);
    const profiles = await prisma.hotspotProfile.findMany({
      where:{id:{in:[...profileIds]}},select:{id:true,name:true},
    });
    const names = new Map(profiles.map(p=>[p.id,p.name]));
    const issued = new Map<string, typeof generated>();
    for (const group of generated) {
      if (!group.agentId) continue;
      const list = issued.get(group.agentId) ?? [];
      list.push(group);
      issued.set(group.agentId, list);
    }
    const byAgent = new Map<string,typeof groups>();
    for (const g of groups) {
      if (!g.agentId) continue;
      const list = byAgent.get(g.agentId) ?? [];
      list.push(g); byAgent.set(g.agentId,list);
    }
    const payments = new Map<string,typeof sales>();
    for (const sale of sales) {
      const list = payments.get(sale.agentId) ?? [];
      list.push(sale); payments.set(sale.agentId,list);
    }
    const reportData = agents.map(agent => {
      let totalGenerated=0, active=0, expired=0, sold=0;
      let totalRevenue=0, grossCommission=0, adminEarnings=0;
      let missingSalePrices=0, missingFees=0, missingCosts=0;
      const breakdown = new Map<string,{
        profileName:string;generated:number;waiting:number;active:number;expired:number;sold:number;
        sellingPrice:number|null;costPrice:number|null;resellerFee:number|null;revenue:number;commission:number;
      }>();
      for (const g of byAgent.get(agent.id) ?? []) {
        const n=g._count._all;
        const p=breakdown.get(g.profileId) ?? {
          profileName:names.get(g.profileId) ?? 'باقة سابقة',generated:0,waiting:0,active:0,expired:0,sold:0,
          sellingPrice:g._min.snapshotSellingPrice,costPrice:g._min.snapshotCostPrice,resellerFee:g._min.snapshotResellerFee,
          revenue:0,commission:0,
        };
        for (const [key,snap] of [['sellingPrice','snapshotSellingPrice'],['costPrice','snapshotCostPrice'],['resellerFee','snapshotResellerFee']] as const) {
          if (g._count[snap] !== n || g._min[snap] !== g._max[snap] || p[key] !== g._min[snap]) p[key]=null;
        }
        if(g.status==='ACTIVE'){active+=n;p.active+=n;}
        if(g.status==='EXPIRED'){expired+=n;p.expired+=n;}
        sold+=n;p.sold+=n;
        p.revenue+=g._sum.snapshotSellingPrice ?? 0;
        p.commission+=g._sum.snapshotResellerFee ?? 0;
        totalRevenue+=g._sum.snapshotSellingPrice ?? 0;
        grossCommission+=g._sum.snapshotResellerFee ?? 0;
        adminEarnings+=g._sum.snapshotCostPrice ?? 0;
        missingSalePrices+=n-g._count.snapshotSellingPrice;
        missingFees+=n-g._count.snapshotResellerFee;
        missingCosts+=n-g._count.snapshotCostPrice;
        breakdown.set(g.profileId,p);
      }
      const transactions=payments.get(agent.id) ?? [];
      const paid=transactions.find(s=>s.paymentStatus==='PAID');
      const unpaid=transactions.find(s=>s.paymentStatus==='UNPAID');
      const reserved=transactions.find(s=>s.paymentStatus==='RESERVED');
      const cancelled=transactions.find(s=>s.paymentStatus==='CANCELLED');
      const inventory=stock.get(agent.id);
      const details=(id:string)=>{
        const item = breakdown.get(id) ?? {
          profileName:names.get(id) ?? 'باقة سابقة',generated:0,waiting:0,active:0,expired:0,sold:0,
          sellingPrice:null,costPrice:null,resellerFee:null,revenue:0,commission:0,
        };
        breakdown.set(id,item);
        return item;
      };
      for (const row of issued.get(agent.id) ?? []) {
        totalGenerated+=row._count._all;
        details(row.profileId).generated=row._count._all;
      }
      for (const [profileId,qty] of inventory?.profiles ?? []) details(profileId).waiting=qty;
      const waiting=inventory?.available ?? 0;
      const totalCommission=Number(paid?.total ?? 0)+Number(unpaid?.total ?? 0);
      return {
        agentId:agent.id,agentName:agent.name,agentPhone:agent.phone,isActive:agent.isActive,balance:agent.balance,router:agent.router,
        totalGenerated,waiting,active,expired,sold,totalRevenue,totalCommission,adminEarnings,
        missingSalePrices,missingFees,missingCosts,
        salesCount:sold, totalSalesAmount:totalRevenue, grossCommission,
        reservedAmount:Number(reserved?.total ?? 0),cancelledAmount:Number(cancelled?.total ?? 0),
        paidCount:Number(paid?.qty ?? 0),paidAmount:Number(paid?.total ?? 0),
        unpaidCount:Number(unpaid?.qty ?? 0),unpaidAmount:Number(unpaid?.total ?? 0),
        currentStock:waiting, stockValue:inventory?.value ?? 0, missingStockCosts:inventory?.missing ?? 0,
        pausedStock:inventory?.paused ?? 0, cancelledStock:inventory?.cancelled ?? 0,
        profileBreakdown:[...breakdown.values()],
      };
    });

    // Sort by totalRevenue desc
    reportData.sort((a, b) => b.totalRevenue - a.totalRevenue);

    // Summary totals
    const summary = {
      totalAgents: reportData.length,
      totalGenerated: reportData.reduce((s, r) => s + r.totalGenerated, 0),
      totalSold: reportData.reduce((s, r) => s + r.sold, 0),
      totalRevenue: reportData.reduce((s, r) => s + r.totalRevenue, 0),
      totalCommission: reportData.reduce((s, r) => s + r.totalCommission, 0),
      totalReservedAmount: reportData.reduce((s,r)=>s+r.reservedAmount,0),
      totalCancelledAmount: reportData.reduce((s,r)=>s+r.cancelledAmount,0),
      totalGrossCommission: reportData.reduce((s,r)=>s+r.grossCommission,0),
      totalAdminEarnings: reportData.reduce((s, r) => s + r.adminEarnings, 0),
      totalStock: reportData.reduce((s, r) => s + r.currentStock, 0),
      totalStockValue: reportData.reduce((s, r) => s + r.stockValue, 0),
      totalSalesAmount: reportData.reduce((s, r) => s + r.totalSalesAmount, 0),
      totalPaidAmount: reportData.reduce((s, r) => s + r.paidAmount, 0),
      totalUnpaidAmount: reportData.reduce((s, r) => s + r.unpaidAmount, 0),
    };

    return NextResponse.json({
      type,
      periodLabel,
      periodKey,
      dateStart: dateStart.toISOString(),
      dateEnd: dateEnd.toISOString(),
      report: reportData,
      summary,
      agentId:selected,
      routerId:requestedRouterId || null,
      agents: allAgents,
    }, {headers:{'Cache-Control':'private, no-store'}});
  } catch (error) {
    console.error('Agent report error:', error);
    return NextResponse.json(
      { error: 'تعذر تحميل تقرير الوكلاء' },
      { status: 500 },
    );
  }
}
