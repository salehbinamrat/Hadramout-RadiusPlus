import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@/server/middleware/api-auth";
import { resolveSessionOperatorScope } from "@/server/auth/resolve-operator-scope";
import { intersectRouterScope } from "@/server/auth/tenant-scope";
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
      select: {
        id: true,
        name: true,
        nasname: true,
        ipAddress: true,
      },
    });

    if (routers.length === 0) {
      return NextResponse.json({
        success: true,
        routers: [],
        message: 'لا توجد راوترات نشطة ضمن نطاق صلاحياتك.',
      });
    }

    const allowedNasIps = Array.from(
      new Set(
        routers
          .flatMap((r) => [r.nasname, r.ipAddress])
          .filter((ip): ip is string => Boolean(ip)),
      ),
    );

    // Aggregate active session bytes per NAS IP from radacct (Central RADIUS — no RouterOS connection)
    const sessionAggs =
      allowedNasIps.length > 0
        ? await prisma.radacct.groupBy({
            by: ['nasipaddress'],
            where: {
              acctstoptime: null,
              nasipaddress: { in: allowedNasIps },
            },
            _sum: {
              acctinputoctets: true,
              acctoutputoctets: true,
            },
            _count: { radacctid: true },
          })
        : [];

    const aggByNas = new Map<string, { rxBytes: number; txBytes: number; sessions: number }>();
    for (const agg of sessionAggs) {
      aggByNas.set(agg.nasipaddress, {
        rxBytes: Number(agg._sum.acctoutputoctets ?? 0), // user download
        txBytes: Number(agg._sum.acctinputoctets ?? 0),  // user upload
        sessions: agg._count.radacctid,
      });
    }

    const routerTraffic = routers.map((router) => {
      const stats =
        aggByNas.get(router.nasname) ||
        aggByNas.get(router.ipAddress) ||
        { rxBytes: 0, txBytes: 0, sessions: 0 };

      return {
        routerId: router.id,
        routerName: router.name,
        interfaces: [
          {
            name: 'active-sessions',
            rxBytes: stats.rxBytes,
            txBytes: stats.txBytes,
            rxRate: 0,
            txRate: 0,
            rxPackets: 0,
            txPackets: 0,
            running: stats.sessions > 0,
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
