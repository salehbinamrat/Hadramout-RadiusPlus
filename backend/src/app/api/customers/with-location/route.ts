import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { buildPppoeScopeWhere, intersectRouterScope } from '@/server/auth/tenant-scope';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { requirePermission } from '@/server/middleware/api-auth';
import { located, mapPagination, mapScopeToken } from '@/server/services/map-scope';

export async function GET(request: NextRequest) {
  try {
    const authCheck = await requirePermission('customers.view');
    if (!authCheck.authorized) return authCheck.response;

    const { searchParams } = request.nextUrl;
    const status = searchParams.get('status');
    const routerId = searchParams.get('routerId');
    const operator = await resolveSessionOperatorScope(authCheck.session);
    const scope = buildPppoeScopeWhere(operator, routerId);
    if (!scope.allowed) return NextResponse.json({ error: 'غير مصرح بعرض هذه الشبكة.' }, { status: 403 });
    const limit = Math.min(5000, Math.max(1, Number.parseInt(searchParams.get('limit') || '', 10) || 1000));
    const page = Math.min(100000, Math.max(1, Number.parseInt(searchParams.get('page') || '', 10) || 1));
    const where = { ...scope.where, ...located, ...(status ? { status } : {}) };
    const [total, customers] = await prisma.$transaction([
      prisma.pppoeUser.count({ where }),
      prisma.pppoeUser.findMany({
        where,
        select: {
          id: true, routerId: true, username: true, name: true, latitude: true,
          longitude: true, status: true, address: true,
          profile: { select: { name: true, downloadSpeed: true } },
          odpAssignment: { select: { odpId: true } },
        },
        take: limit, skip: (page - 1) * limit,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      }),
    ], { isolationLevel: 'RepeatableRead' });

    // Recheck assigned infrastructure separately. A permitted customer can
    // be linked to an ODP that belongs to a different operator.
    const odpIds = [...new Set(customers.flatMap(c => c.odpAssignment ? [c.odpAssignment.odpId] : []))];
    const routers = intersectRouterScope(operator, routerId, 'id');
    const olt = { routers: { some: { isActive: true, router: routers.where } } };
    const allSites = operator.isGlobal && !Object.keys(routers.where).length;
    const odps = odpIds.length && routers.allowed && (await requirePermission('network.view')).authorized
      ? await prisma.networkODP.findMany({
        where: { id: { in: odpIds }, ...located, ...(allSites ? {} : { OR: [{ olt }, { odc: { olt } }] }) },
        select: { id: true, name: true, latitude: true, longitude: true },
      }) : [];
    const byId = new Map(odps.map(odp => [odp.id, odp]));
    const data = customers.map(c => {
      const odp = c.odpAssignment && byId.get(c.odpAssignment.odpId);
      return {
        id: c.id, type: 'CUSTOMER', routerId: c.routerId,
        username: c.username, name: c.name || c.username,
        latitude: c.latitude, longitude: c.longitude, address: c.address, status: c.status,
        package_name: c.profile?.name ?? null,
        pppoe_profiles: c.profile?.name || 'Unknown',
        speed: c.profile?.downloadSpeed ? `${c.profile.downloadSpeed} Mbps` : 'N/A',
        odpId: odp?.id ?? null, odpName: odp?.name ?? null,
        odpCoordinates: odp ? { latitude: odp.latitude, longitude: odp.longitude } : null,
      };
    });

    const pagination = mapPagination(page, limit, total);
    return NextResponse.json({
      success: true, data, scopeToken: mapScopeToken(operator, routerId), pagination,
      count: data.length, page, limit, hasMore: pagination.hasMore,
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ success: false, error: 'تعذر تحميل مواقع المشتركين.' }, { status: 500 });
  }
}
