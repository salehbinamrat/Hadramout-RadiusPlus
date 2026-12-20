import { registrationScope } from '@/server/auth/registration-scope';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import type { Prisma } from '@prisma/client';
import { checkPermission, requirePermission } from '@/server/middleware/api-auth';

export async function GET(request: NextRequest) {
  try {
    const authCheck = await requirePermission('registrations.view');
    if (!authCheck.authorized) return authCheck.response;
    const scope = await resolveSessionOperatorScope(authCheck.session);
    if (scope.isDenied) return NextResponse.json({ error: 'غير مصرح.' }, { status: 403 });
    const visibility = registrationScope(scope);
    const reviewer = scope.isGlobal || (await checkPermission(authCheck.userId, 'registrations.approve')).authorized;

    const searchParams = request.nextUrl.searchParams;
    const status = searchParams.get('status');
    const search = searchParams.get('search');

    const where: Prisma.registrationRequestWhereInput = { AND: [visibility] };

    if (status && status !== 'all') {
      where.status = status;
    }

    if (search) {
      where.OR = [
        { name: { contains: search } },
        { phone: { contains: search } },
        { email: { contains: search } },
      ];
    }

    const registrations = await prisma.registrationRequest.findMany({
      where,
      omit: { idCardNumber: !reviewer, idCardPhoto: !reviewer },
      include: {
        profile: {
          select: {
            id: true,
            name: true,
            price: true,
            downloadSpeed: true,
            uploadSpeed: true,
          },
        },
        area: {
          select: { id: true, name: true },
        },
        invoice: {
          select: {
            id: true,
            invoiceNumber: true,
            status: true,
            amount: true,
          },
        },
        pppoeUser: {
          select: {
            id: true,
            username: true,
            status: true,
          },
        },
      },
      orderBy: {
        createdAt: 'desc',
      },
    });

    // Count by status
    const statusCounts = await prisma.registrationRequest.groupBy({
      by: ['status'],
      where: visibility,
      _count: true,
    });

    const stats = {
      total: registrations.length,
      pending: statusCounts.find((s) => s.status === 'PENDING')?._count || 0,
      approved: statusCounts.find((s) => s.status === 'APPROVED')?._count || 0,
      installed: statusCounts.find((s) => s.status === 'INSTALLED')?._count || 0,
      active: statusCounts.find((s) => s.status === 'ACTIVE')?._count || 0,
      rejected: statusCounts.find((s) => s.status === 'REJECTED')?._count || 0,
    };

    return NextResponse.json({
      registrations,
      stats,
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    console.error('Get registrations failed');
    return NextResponse.json(
      { error: 'Failed to fetch registrations' },
      { status: 500 }
    );
  }
}
