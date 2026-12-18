import { Prisma, type PrismaClient } from '@prisma/client';
import { validSettlementCalendarDay } from '@/server/collector-settlement-dates';
import { ADEN_OFFSET_MS, parseAdenMonthRange } from './aden-period';
import { routerPredicate } from './revenue-series';
import { intersectRouterScope, type OperatorScope } from '@/server/auth/tenant-scope';

const DAY = 86400000;
export function recapRange(params: URLSearchParams) {
  const keys = ['date','week','month'].flatMap(k => params.getAll(k).map(value => ({k, value})));
  if (!keys.length) return null;
  if (keys.length !== 1) return false;
  const { k, value } = keys[0];
  if (k === 'month') {
    const month = value && parseAdenMonthRange(value);
    return month && month.valid ? { start: month.startUtc, end: month.endExclusiveUtc } : false;
  }
  if (!validSettlementCalendarDay(value)) return false;
  const start = new Date(Date.parse(value + 'T00:00:00Z') - ADEN_OFFSET_MS);
  return { start, end: new Date(start.getTime() + (k === 'week' ? 7 : 1) * DAY) };
}

type Group = {
  batchCode: string | null; profileId: string; agentId: string | null; routerId: string | null;
  created: Date; soldAt: Date | null; qty: bigint; activeQty: bigint; expiredQty: bigint; waitingQty: bigint;
  soldQty: bigint; revenue: bigint; profit: bigint; earnings: bigint; missing: bigint;
  price: number | null; cost: number | null; fee: number | null;
};
type Daily = { bucket: string; qty: bigint; activeQty: bigint; expiredQty: bigint; revenue: bigint };
const MAX_GROUPS = 10000;
function ids(values: (string | null)[]) {
  return [...new Set(values.filter((v): v is string => v !== null))];
}

/** Same aggregation, scope and numeric columns for the web table and XLSX.
 * Mixed-price batches have no single unit price. Never multiply a sample by the quantity.
 */
export async function readVoucherRecap(db: PrismaClient, operator: OperatorScope, params: URLSearchParams) {
  const scope = intersectRouterScope(operator, params.get('routerId'));
  if (!scope.allowed) return { error: 'ليس لديك صلاحية عرض هذه الشبكة', status: 403 } as const;
  const range = recapRange(params);
  if (range === false) return { error: 'اختر فترة واحدة صحيحة', status: 400 } as const;
  const agentId = params.get('agentId'), profileId = params.get('profileId');
  const conditions = [routerPredicate(scope,Prisma.sql`v.routerId`)];
  if (agentId && agentId !== 'all') conditions.push(Prisma.sql`v.agentId = ${agentId}`);
  if (profileId && profileId !== 'all') conditions.push(Prisma.sql`v.profileId = ${profileId}`);
  if (range) conditions.push(Prisma.sql`v.firstLoginAt >= ${range.start} AND v.firstLoginAt < ${range.end}`);
  else conditions.push(Prisma.sql`v.batchCode IS NOT NULL`);
  const where = Prisma.join(conditions, ' AND ');
  const sold = range ? Prisma.sql`1` : Prisma.sql`v.status IN ('ACTIVE','EXPIRED','SOLD')`;
  const rows = await db.$queryRaw<Group[]>`
    SELECT v.batchCode, v.profileId, v.agentId, v.routerId, MIN(v.createdAt) AS created, MAX(v.firstLoginAt) AS soldAt,
      COUNT(*) AS qty, SUM(v.status='ACTIVE') AS activeQty, SUM(v.status='EXPIRED') AS expiredQty,
      SUM(v.status='WAITING') AS waitingQty, SUM(${sold}) AS soldQty,
      SUM(IF(${sold},v.snapshot_selling_price,NULL)) AS revenue,
      SUM(IF(${sold} AND v.agentId IS NOT NULL,v.snapshot_reseller_fee,NULL)) AS profit,
      SUM(IF(${sold},IF(v.agentId IS NULL,v.snapshot_selling_price,v.snapshot_cost_price),NULL)) AS earnings,
      SUM(v.snapshot_selling_price IS NULL OR v.snapshot_cost_price IS NULL OR v.snapshot_reseller_fee IS NULL) AS missing,
      IF(COUNT(v.snapshot_selling_price)=COUNT(*) AND MIN(v.snapshot_selling_price)=MAX(v.snapshot_selling_price), MIN(v.snapshot_selling_price),NULL) AS price,
      IF(COUNT(v.snapshot_cost_price)=COUNT(*) AND MIN(v.snapshot_cost_price)=MAX(v.snapshot_cost_price), MIN(v.snapshot_cost_price),NULL) AS cost,
      IF(COUNT(v.snapshot_reseller_fee)=COUNT(*) AND MIN(v.snapshot_reseller_fee)=MAX(v.snapshot_reseller_fee), MIN(v.snapshot_reseller_fee),NULL) AS fee
    FROM hotspot_vouchers v WHERE ${where}
    GROUP BY v.batchCode,v.profileId,v.agentId,v.routerId
    ORDER BY ${range ? Prisma.sql`soldAt` : Prisma.sql`created`} DESC, v.batchCode, v.profileId, v.agentId, v.routerId
    LIMIT 10001`;
  if (rows.length > MAX_GROUPS) return { error: 'يتجاوز التقرير 10000 مجموعة. اختر فترة أقصر أو حدّد الوكيل أو الباقة.', status: 413 } as const;
  const [daily, agents, profiles, routers] = await Promise.all([
    range ? db.$queryRaw<Daily[]>`
      SELECT DATE_FORMAT(DATE_ADD(v.firstLoginAt,INTERVAL 3 HOUR),'%Y-%m-%d') AS bucket, COUNT(*) AS qty,
        SUM(v.status='ACTIVE') AS activeQty, SUM(v.status='EXPIRED') AS expiredQty, SUM(v.snapshot_selling_price) AS revenue
      FROM hotspot_vouchers v WHERE ${where} GROUP BY bucket ORDER BY bucket DESC` : [],
    db.agent.findMany({ where: { ...scope.where, id: {in: ids(rows.map(r=>r.agentId))} }, select: {id:true,name:true,phone:true} }),
    db.hotspotProfile.findMany({ where: { id: {in: ids(rows.map(r=>r.profileId))} }, select: {id:true,name:true} }),
    db.router.findMany({ where: { id: {in: ids(rows.map(r=>r.routerId))} }, select: {id:true,name:true} }),
  ]);
  const agentMap = new Map(agents.map(a=>[a.id,a]));
  const profileMap = new Map(profiles.map(p=>[p.id,p.name]));
  const routerMap = new Map(routers.map(r=>[r.id,r]));
  const rekap = rows.map(r => {
    const sellingPrice = r.price == null ? null : Number(r.price);
    const costPrice = r.cost == null ? null : Number(r.cost);
    const resellerFee = r.fee == null ? null : Number(r.fee);
    return {
      batchCode: r.batchCode ?? 'no-batch', createdAt: range ? r.soldAt! : r.created, firstLoginAt: range ? r.soldAt : null,
      agent: r.agentId ? agentMap.get(r.agentId) ?? {id:'',name:'وكيل سابق',phone:'-'} : null,
      profile: { id:r.profileId, name:profileMap.get(r.profileId) ?? 'باقة سابقة', sellingPrice, costPrice, resellerFee },
      router: r.routerId ? routerMap.get(r.routerId) ?? null : null,
      totalQty:Number(r.qty), stock:range ? 0 : Number(r.waitingQty), active:Number(r.activeQty), expired:Number(r.expiredQty),
      sold:Number(r.soldQty), sellingPrice,costPrice,resellerFee, totalRevenue:Number(r.revenue ?? 0),
      adminEarnings:Number(r.earnings ?? 0), agentProfit:Number(r.profit ?? 0), unestablishedCount:Number(r.missing),
    };
  });
  const labels = new Intl.DateTimeFormat('ar-YE-u-nu-latn',{dateStyle:'long',timeZone:'UTC'});
  return {
    rekap, mode: range ? 'period' : 'all',
    totalSold: rekap.reduce((sum,r)=>sum+r.sold,0), totalRevenue: rekap.reduce((sum,r)=>sum+r.totalRevenue,0),
    unestablishedCount: rekap.reduce((sum,r)=>sum+r.unestablishedCount,0),
    dailyBreakdown: daily.map(r=>({date:r.bucket,dateLabel:labels.format(new Date(r.bucket+'T00:00:00Z')),
      sold:Number(r.qty),active:Number(r.activeQty),expired:Number(r.expiredQty),revenue:Number(r.revenue ?? 0)})),
  };
}
