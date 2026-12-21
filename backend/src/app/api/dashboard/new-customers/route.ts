import { listWindow } from '@/server/services/billing/list-window';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { buildPppoeScopeWhere } from '@/server/auth/tenant-scope';
import { dashboardPeriodEnd, parseAdenMonthRange } from '@/server/finance/aden-period';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

/**
 * GET /api/dashboard/new-customers?month=YYYY-MM&routerId=...
 * Scoped list of PPPoE customers created within the specified Asia/Aden calendar month.
 */
export async function GET(request: NextRequest) {
  try {
    const authCheck = await requirePermission('dashboard.view');
    if (!authCheck.authorized) return authCheck.response;

    const operatorScope = await resolveSessionOperatorScope(authCheck.session);
    if (operatorScope.isDenied) {
      return NextResponse.json(
        { success: false, error: 'ليس لديك صلاحية عرض المشتركين الجدد.' },
        { status: 403 },
      );
    }

    const { searchParams } = new URL(request.url);
    const requestedRouterId = searchParams.get('routerId');
    const pppoeScope = buildPppoeScopeWhere(operatorScope, requestedRouterId);
    if (!pppoeScope.allowed) {
      return NextResponse.json(
        { success: false, error: 'ليس لديك صلاحية عرض مشتركي هذه الشبكة.' },
        { status: 403 },
      );
    }

    const window = listWindow(searchParams, 20, 10);
    if (!window.ok) return NextResponse.json({ error: window.error }, { status: 400 });
    const { at: now, after, limit } = window;
    const range = parseAdenMonthRange(searchParams.get('month'), now);
    if (!range.valid) {
      return NextResponse.json({ success: false, error: range.error }, { status: 400 });
    }

    const where = {
      ...(pppoeScope.where as Record<string, unknown>),
      createdAt: { gte: range.startUtc, lt: dashboardPeriodEnd(range, now) },
    };
    const anchor = after ? await prisma.pppoeUser.findFirst({
      where: { ...where, id: after }, select: { id: true, createdAt: true },
    }) : null;
    if (after && !anchor) return NextResponse.json({ error: 'أعد تحميل المشتركين.' }, { status: 409 });

    const [count, customers] = await prisma.$transaction([
      prisma.pppoeUser.count({ where }),
      prisma.pppoeUser.findMany({
        where: anchor ? { AND: [where, { OR: [
          { createdAt: { lt: anchor.createdAt } },
          { createdAt: anchor.createdAt, id: { gt: anchor.id } },
        ] }] } : where,
        take: limit + 1,
        select: {
          id: true,
          name: true,
          username: true,
          status: true,
          createdAt: true,
          subscriptionType: true,
          profile: { select: { name: true } },
          area: { select: { name: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      }),
    ]);

    return NextResponse.json({
      success: true,
      month: range.monthKey,
      periodLabel: range.periodLabel,
      count, snapshot: now.toISOString(),
      nextCursor: customers.length > limit ? customers[limit - 1].id : null,
      customers: customers.slice(0, limit),
    });
  } catch (error) {
    console.error('Error fetching new customers:', error);
    return NextResponse.json(
      { success: false, error: 'تعذر تحميل قائمة المشتركين الجدد.' },
      { status: 500 },
    );
  }
}
