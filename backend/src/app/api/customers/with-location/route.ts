import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { buildPppoeScopeWhere } from '@/server/auth/tenant-scope';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { requirePermission } from '@/server/middleware/api-auth';

/**
 * GET /api/customers/with-location
 * Fetch all customers with GPS coordinates for unified map display
 */
export async function GET(request: NextRequest) {
  try {
    const authCheck = await requirePermission('customers.view');
    if (!authCheck.authorized) return authCheck.response;

    const { searchParams } = request.nextUrl;
    const status = searchParams.get('status');
    const scope=buildPppoeScopeWhere(await resolveSessionOperatorScope(authCheck.session),searchParams.get('routerId'));
    if(!scope.allowed) return NextResponse.json({error:'غير مصرح بعرض هذه الشبكة.'},{status:403});
    const limit = Math.min(5000,Math.max(1,Number.parseInt(searchParams.get('limit') || '1000',10)||1000));
    const page = Math.min(100000,Math.max(1,Number.parseInt(searchParams.get('page')||'1',10)||1));

    const where: any = {...scope.where,
      latitude: { not: null },
      longitude: { not: null },
    };

    if (status) {
      where.status = status;
    }

    const customers = await prisma.pppoeUser.findMany({
      where,
      select: {
        id: true,routerId:true,
        username: true,
        name: true,
        latitude: true,
        longitude: true,
        status: true,
        address: true,
        profile: {
          select: {
            name: true,
            downloadSpeed: true,
            uploadSpeed: true,
          },
        },
        odpAssignment: {
          select: {
            odpId: true,
            portNumber: true,
            odp: {
              select: {
                id: true,
                name: true,
                latitude: true,
                longitude: true,
              },
            },
          },
        },
      },
      take: limit+1,skip:(page-1)*limit,
      orderBy: [{ createdAt: 'desc' },{id:'asc'}],
    });

    const data = customers.slice(0,limit).map((c) => ({
      id: c.id,routerId:c.routerId,
      username: c.username,
      name: c.name || c.username,
      latitude: c.latitude,
      longitude: c.longitude,
      address: c.address,
      status: c.status,
      pppoe_profiles: c.profile?.name || 'Unknown',
      speed: c.profile?.downloadSpeed ? `${c.profile.downloadSpeed} Mbps` : 'N/A',
      odpId: c.odpAssignment?.odpId || null,
      odpName: c.odpAssignment?.odp?.name || null,
      odpCoordinates: c.odpAssignment?.odp
        ? { latitude: c.odpAssignment.odp.latitude, longitude: c.odpAssignment.odp.longitude }
        : null,
    }));

    return NextResponse.json({ success: true, data, count: data.length,page,limit,hasMore:customers.length>limit });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: 'تعذر تحميل مواقع المشتركين.' },
      { status: 500 }
    );
  }
}
