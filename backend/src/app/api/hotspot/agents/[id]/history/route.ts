import { agentOperations } from '@/server/services/agent-operations';
import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { prisma } from '@/server/db/client';
import { Prisma } from '@prisma/client';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { intersectRouterScope } from '@/server/auth/tenant-scope';
import { routerPredicate } from '@/server/finance/revenue-series';
import { parseAdenMonthRange } from '@/server/finance/aden-period';

// GET - Get agent sales history grouped by month
// Gets data from used vouchers (ACTIVE/EXPIRED) with agentId
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const authCheck = await requirePermission('hotspot.view');
    if (!authCheck.authorized) return authCheck.response;

    const { id } = await params;
    const { searchParams } = new URL(request.url);
    const year = searchParams.get('year');
    const month = searchParams.get('month');

    const scope = intersectRouterScope(await resolveSessionOperatorScope(authCheck.session), searchParams.get('routerId'));
    if (!scope.allowed || !await prisma.agent.findFirst({where:{id,...scope.where},select:{id:true}})) {
      return NextResponse.json({error:'الوكيل غير متاح'}, {status:404});
    }
    if (searchParams.get('view') === 'operations') {
      const page = Number(searchParams.get('page') ?? '1');
      if (!Number.isInteger(page) || page < 1 || page > 100000) {
        return NextResponse.json({error:'صفحة غير صالحة'}, {status:400});
      }
      return NextResponse.json(await agentOperations(id, scope, page), {
        headers: { 'Cache-Control': 'private, no-store' },
      });
    }
    if (month !== null || year !== null) {
      // Preserve the zero-based month contract of the existing agent history page.
      const m=Number(month);
      const period=parseAdenMonthRange(year+'-'+String(m+1).padStart(2,'0'));
      if (!month || !/^\d{1,2}$/.test(month) || !period.valid) return NextResponse.json({error:'الشهر غير صالح'},{status:400});
      const limit=Math.min(500,Math.max(1,Number.parseInt(searchParams.get('limit')||'500',10)||500));
      const page=Math.min(100000,Math.max(1,Number.parseInt(searchParams.get('page')||'1',10)||1));
      const where={...scope.where,agentId:id,status:{not:'WAITING' as const},OR:[{soldAt:{gte:period.startUtc,lt:period.endExclusiveUtc}},{soldAt:null,firstLoginAt:{gte:period.startUtc,lt:period.endExclusiveUtc}}]};
      const [rows, stats]=await Promise.all([
        prisma.hotspotVoucher.findMany({where,take:limit,skip:(page-1)*limit,orderBy:[{firstLoginAt:'desc'},{id:'desc'}],
          select:{id:true,code:true,soldAt:true,firstLoginAt:true,snapshotResellerFee:true,profile:{select:{name:true}}}}),
        prisma.hotspotVoucher.aggregate({where,_sum:{snapshotResellerFee:true},_count:{_all:true,snapshotResellerFee:true}}),
      ]);
      return NextResponse.json({ month:m,year:Number(year),total:stats._sum.snapshotResellerFee ?? 0,count:stats._count._all,
        page,limit,unestablishedCount:stats._count._all-stats._count.snapshotResellerFee,
        sales:rows.map(v=>({id:v.id,voucherCode:v.code,profileName:v.profile.name,amount:v.snapshotResellerFee,createdAt:v.soldAt ?? v.firstLoginAt})) });
    }
    const rows=await prisma.$queryRaw<Array<{bucket:string;qty:bigint;total:bigint;missing:bigint}>>`
      SELECT DATE_FORMAT(DATE_ADD(COALESCE(v.soldAt,v.firstLoginAt),INTERVAL 3 HOUR),'%Y-%m') AS bucket,
        COUNT(*) AS qty,SUM(v.snapshot_reseller_fee) AS total, COUNT(*)-COUNT(v.snapshot_reseller_fee) AS missing
      FROM hotspot_vouchers v WHERE v.agentId=${id} AND ${routerPredicate(scope,Prisma.sql`v.routerId`)}
        AND v.status <> 'WAITING' AND COALESCE(v.soldAt,v.firstLoginAt) IS NOT NULL GROUP BY bucket ORDER BY bucket DESC`;
    const fmt=new Intl.DateTimeFormat('ar-YE-u-nu-latn',{timeZone:'UTC',month:'long',year:'numeric'});
    return NextResponse.json({history:rows.map(r=>({
      year:Number(r.bucket.slice(0,4)),month:Number(r.bucket.slice(5))-1,
      monthName:fmt.format(new Date(r.bucket+'-01T00:00:00Z')),total:Number(r.total??0),count:Number(r.qty),unestablishedCount:Number(r.missing),
    }))});
  } catch (error) {
    console.error('Get agent history error:', error);
    return NextResponse.json({ error: 'تعذر تحميل سجل الوكيل' }, { status: 500 });
  }
}
