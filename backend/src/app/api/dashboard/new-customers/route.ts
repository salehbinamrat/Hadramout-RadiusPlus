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

    const now = new Date();
    const range = parseAdenMonthRange(searchParams.get('month'), now);
    if (!range.valid) {
      return NextResponse.json({ success: false, error: range.error }, { status: 400 });
    }

    const customers = await prisma.pppoeUser.findMany({
      where: {
        ...(pppoeScope.where as Record<string, unknown>),
        createdAt: { gte: range.startUtc, lt: dashboardPeriodEnd(range, now) },
      },
      select: {
        id: true,
        name: true,
        username: true,
        phone: true,
        status: true,
        createdAt: true,
        subscriptionType: true,
        profile: { select: { name: true } },
        area: { select: { name: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    return NextResponse.json({
      success: true,
      month: range.monthKey,
      periodLabel: range.periodLabel,
      count: customers.length,
      customers,
    });
  } catch (error) {
    console.error('Error fetching new customers:', error);
    return NextResponse.json(
      { success: false, error: 'تعذر تحميل قائمة المشتركين الجدد.' },
      { status: 500 },
    );
  }
}
