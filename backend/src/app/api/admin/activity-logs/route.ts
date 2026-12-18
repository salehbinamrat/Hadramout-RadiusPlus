import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';

export const dynamic = 'force-dynamic';

function extractScope(rawMetadata: string | null): {
  ownerId: string | null;
  routerId: string | null;
  branchId: string | null;
} {
  if (!rawMetadata) return { ownerId: null, routerId: null, branchId: null };
  try {
    const parsed = JSON.parse(rawMetadata);
    const sc = parsed?.scope || parsed || {};
    return {
      ownerId: typeof sc.ownerId === 'string' ? sc.ownerId : null,
      routerId: typeof sc.routerId === 'string' ? sc.routerId : null,
      branchId: typeof sc.branchId === 'string' ? sc.branchId : typeof sc.areaId === 'string' ? sc.areaId : null,
    };
  } catch {
    return { ownerId: null, routerId: null, branchId: null };
  }
}

export async function GET(request: NextRequest) {
  try {
    const authCheck = await requirePermission('users.view');
    if (!authCheck.authorized) return authCheck.response;
    const operatorScope = await resolveSessionOperatorScope(authCheck.session);

    const { searchParams } = new URL(request.url);
    const moduleName = searchParams.get('module') || 'all';
    const statusFilter = searchParams.get('status') || 'all';
    const userIdFilter = searchParams.get('userId') || '';
    const ownerIdFilter = searchParams.get('ownerId') || '';
    const routerIdFilter = searchParams.get('routerId') || '';
    const branchIdFilter = searchParams.get('branchId') || '';
    const fromParam = searchParams.get('from') || '';
    const toParam = searchParams.get('to') || '';
    const limit = Math.min(parseInt(searchParams.get('limit') || '20', 10) || 20, 100);
    const offset = Math.max(0, parseInt(searchParams.get('offset') || '0', 10) || 0);
    const search = searchParams.get('search') || '';

    const andConditions: any[] = [
      { NOT: { action: { in: ['health_check', 'auto_restart', 'auto_restart_failed'] } } },
    ];

    if (moduleName !== 'all') andConditions.push({ module: moduleName });
    if (statusFilter !== 'all') andConditions.push({ status: statusFilter });
    if (userIdFilter) andConditions.push({ userId: userIdFilter });

    // Enforce tenant/network-owner isolation for non-global operators
    if (!operatorScope.isGlobal) {
      const scopeOr: any[] = [{ userId: operatorScope.userId }];
      if (operatorScope.allowedAreaId) {
        scopeOr.push({ metadata: { contains: `"branchId":"${operatorScope.allowedAreaId}"` } });
      }
      for (const rid of operatorScope.allowedRouterIds ?? []) {
        scopeOr.push({ metadata: { contains: `"routerId":"${rid}"` } });
      }
      andConditions.push({ OR: scopeOr });
    }

    if (ownerIdFilter) {
      andConditions.push({ metadata: { contains: `"ownerId":"${ownerIdFilter}"` } });
    }
    if (routerIdFilter) {
      andConditions.push({ metadata: { contains: `"routerId":"${routerIdFilter}"` } });
    }
    if (branchIdFilter) {
      andConditions.push({ metadata: { contains: `"branchId":"${branchIdFilter}"` } });
    }

    if (fromParam || toParam) {
      const createdAt: any = {};
      if (fromParam && !Number.isNaN(Date.parse(fromParam))) createdAt.gte = new Date(fromParam);
      if (toParam && !Number.isNaN(Date.parse(toParam))) createdAt.lte = new Date(toParam);
      if (Object.keys(createdAt).length > 0) andConditions.push({ createdAt });
    }

    if (search) {
      andConditions.push({
        OR: [
          { username: { contains: search } },
          { description: { contains: search } },
          { action: { contains: search } },
          { ipAddress: { contains: search } },
        ],
      });
    }

    const where = { AND: andConditions };

    const [activities, total] = await Promise.all([
      prisma.activityLog.findMany({
        where,
        take: limit,
        skip: offset,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          userId: true,
          username: true,
          userRole: true,
          action: true,
          description: true,
          module: true,
          status: true,
          ipAddress: true,
          metadata: true,
          createdAt: true,
        },
      }),
      prisma.activityLog.count({ where }),
    ]);

    return NextResponse.json({
      success: true,
      activities: activities.map((a) => ({
        id: a.id,
        userId: a.userId,
        username: a.username,
        userRole: a.userRole,
        action: a.action,
        description: a.description,
        module: a.module,
        status: a.status,
        ipAddress: a.ipAddress,
        scope: extractScope(a.metadata),
        createdAt: a.createdAt.toISOString(),
      })),
      total,
      hasMore: offset + limit < total,
    });
  } catch (error: any) {
    console.error('[Activity Logs API Error]', error);
    return NextResponse.json({ success: false, error: 'حدث خطأ داخلي في الخادم' }, { status: 500 });
  }
}
