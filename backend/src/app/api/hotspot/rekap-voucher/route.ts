import { readVoucherRecap } from '@/server/finance/voucher-recap';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { intersectRouterScope } from '@/server/auth/tenant-scope';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { requirePermission } from '@/server/middleware/api-auth';


export async function GET(req: NextRequest) {
  try {
    const authCheck = await requirePermission('reports.view');
    if (!authCheck.authorized) return authCheck.response;

    const { searchParams } = new URL(req.url);
    const operatorScope = await resolveSessionOperatorScope(authCheck.session);
    const scope = intersectRouterScope(operatorScope, searchParams.get('routerId'));
    const report = await readVoucherRecap(prisma,operatorScope,searchParams);
    if ('error' in report) return NextResponse.json({ error: report.error }, { status: report.status });
    const [agents, profiles] = await Promise.all([
      prisma.agent.findMany({ where: scope.where, select: { id:true,name:true }, orderBy: { name:'asc' } }),
      prisma.hotspotProfile.findMany({
        where: Object.keys(scope.where).length ? { vouchers: { some: scope.where } } : {},
        select: { id:true,name:true }, orderBy: { name:'asc' },
      }),
    ]);
    return NextResponse.json({ ...report, agents, profiles });
  } catch {
    return NextResponse.json({ error: 'تعذر تحميل ملخص الكروت' }, { status: 500 });
  }
}
