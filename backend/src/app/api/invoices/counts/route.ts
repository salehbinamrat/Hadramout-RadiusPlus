import { NextRequest, NextResponse } from 'next/server';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { buildPppoeScopeWhere } from '@/server/auth/tenant-scope';
import { requirePermission } from '@/server/middleware/api-auth';
import { prisma } from '@/server/db/client';

export async function GET(request: NextRequest) {
  try {
    const authCheck = await requirePermission('invoices.view');
    if (!authCheck.authorized) return authCheck.response;
    const { searchParams } = new URL(request.url);
    const userIds = searchParams.get('userIds')?.split(',').filter(Boolean);

    if (!userIds || userIds.length === 0) {
      return NextResponse.json(
        { error: 'User IDs are required' },
        { status: 400 }
      );
    }

    const scope = buildPppoeScopeWhere(await resolveSessionOperatorScope(authCheck.session));
    if (!scope.allowed) return NextResponse.json({ error: 'غير مصرح.' }, { status: 403 });
    const invoiceCounts = await prisma.invoice.groupBy({
      by: ['userId'],
      where: {
        userId: { in: userIds }, user: scope.where,
        status: { in: ['PENDING', 'OVERDUE'] },
      },
      _count: {
        id: true,
      },
    });

    // Convert to map for easier lookup
    const countsMap: Record<string, number> = {};
    invoiceCounts.forEach(item => {
      if (item.userId) {
        countsMap[item.userId] = item._count.id;
      }
    });

    return NextResponse.json({
      success: true,
      counts: countsMap,
    });
  } catch (error: any) {
    console.error('Get invoice counts error:', error);
    return NextResponse.json(
      { error: 'Failed to get invoice counts' },
      { status: 500 }
    );
  }
}
