import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@/server/middleware/api-auth";
import { resolveSessionOperatorScope } from "@/server/auth/resolve-operator-scope";
import { intersectRouterScope } from "@/server/auth/tenant-scope";
import { sessionSource } from '@/server/services/radius/session-page';
import { subscriberRouterEvidence, onlineRouterSelect } from '@/server/services/radius/access-policy';
import { prisma } from "@/server/db/client";

// Disable caching - always fetch fresh data
export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(request: NextRequest) {
  try {
    const authCheck = await requirePermission('dashboard.view');
    if (!authCheck.authorized) return authCheck.response;

    const operatorScope = await resolveSessionOperatorScope(authCheck.session);
    if (operatorScope.isDenied) {
      return NextResponse.json(
        { success: false, error: 'ليس لديك صلاحية عرض حركة البيانات.' },
        { status: 403 },
      );
    }

    const requestedRouterId = new URL(request.url).searchParams.get('routerId');
    const routerScope = intersectRouterScope(operatorScope, requestedRouterId, 'id');
    if (!routerScope.allowed) {
      return NextResponse.json(
        { success: false, error: 'ليس لديك صلاحية عرض حركة بيانات هذه الشبكة.' },
        { status: 403 },
      );
    }

    const routers = await prisma.router.findMany({
      where: {
        isActive: true,
        ...(routerScope.where as Record<string, unknown>),
      },
      select: { ...onlineRouterSelect, name: true },
    });

    if (routers.length === 0) {
      return NextResponse.json({
        success: true,
        routers: [],
        message: 'لا توجد راوترات نشطة ضمن نطاق صلاحياتك.',
      });
    }

    const evidence = await subscriberRouterEvidence(prisma,routers);
    const aliases = new Map<string, string>();
    for (const [id,r] of evidence) for (const ip of r.addresses) aliases.set(ip,id);
    const source = sessionSource(operatorScope, requestedRouterId, [...aliases.keys()], null, null);
    const totals = await prisma.$queryRaw<Array<{ip:string; rx:bigint; tx:bigint; qty:bigint}>>`
      SELECT a.nasipaddress AS ip, SUM(a.acctoutputoctets) AS rx, SUM(a.acctinputoctets) AS tx,
        COUNT(*) AS qty ${source} GROUP BY a.nasipaddress`;
    const byRouter = new Map<string,{ rxBytes: number; txBytes: number; sessions: number }>();
    for (const row of totals) {
      const id = aliases.get(row.ip);
      if (!id) continue;
      const value = byRouter.get(id) ?? { rxBytes: 0, txBytes: 0, sessions: 0 };
      value.rxBytes += Number(row.rx);
      value.txBytes += Number(row.tx);
      value.sessions += Number(row.qty);
      byRouter.set(id,value);
    }
    const routerTraffic = routers.map(router => {
      const stats = byRouter.get(router.id) ?? { rxBytes: 0, txBytes: 0, sessions: 0 };
      const measured = !!evidence.get(router.id)?.addresses.length;
      return {
        routerId: router.id,
        routerName: router.name,
        interfaces: [
          {
            name: 'active-sessions',
            rxBytes: measured ? stats.rxBytes : null,
            txBytes: measured ? stats.txBytes : null,
            rxRate: null,
            txRate: null,
            rxPackets: null,
            txPackets: null,
            running: measured ? stats.sessions > 0 : null,
          },
        ],
      };
    });

    return NextResponse.json({
      success: true,
      routers: routerTraffic,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error("[Traffic] Error:", error);
    return NextResponse.json(
      { success: false, error: "تعذر تحميل بيانات حركة الشبكة." },
      { status: 500 },
    );
  }
}
