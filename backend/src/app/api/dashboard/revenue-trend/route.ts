import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { buildPppoeScopeWhere, intersectRouterScope } from '@/server/auth/tenant-scope';
import { ADEN_TIMEZONE, dashboardPeriodEnd, parseAdenMonthRange, startOfAdenDayUtc } from '@/server/finance/aden-period';
import { readRevenueSeries } from '@/server/finance/revenue-series';
import { formatInTimeZone } from 'date-fns-tz';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const DAY_MS = 86_400_000;

/**
 * GET /api/dashboard/revenue-trend?days=7|30|90&routerId=...&month=YYYY-MM
 *
 * - Global SUPER_ADMIN (no routerId): reads daily income/expense from the company ledger.
 * - Scoped operator or specific routerId: aggregates strictly scoped hotspot voucher sales +
 *   scoped external customer receipts without exposing global company transactions/expenses.
 */
export async function GET(request: NextRequest) {
  const authCheck = await requirePermission('dashboard.view');
  if (!authCheck.authorized) return authCheck.response;

  const operatorScope = await resolveSessionOperatorScope(authCheck.session);
  if (operatorScope.isDenied) {
    return NextResponse.json(
      { success: false, error: 'ليس لديك صلاحية عرض اتجاه الإيرادات.' },
      { status: 403 },
    );
  }

  try {
    const { searchParams } = new URL(request.url);
    const raw = Number(searchParams.get('days') || 30);
    const days = [7, 30, 90].includes(raw) ? raw : 30;
    const requestedRouterId = searchParams.get('routerId');
    const cleanRouterId = requestedRouterId && requestedRouterId !== 'all' ? requestedRouterId.trim() : null;

    const measuredAt = new Date();
    const period = parseAdenMonthRange(searchParams.get('month'), measuredAt);
    if (!period.valid) return NextResponse.json({ success: false, error: period.error }, { status: 400 });
    const end = dashboardPeriodEnd(period, measuredAt);
    const now = new Date(+end - 1);
    const dayKey = (d: Date) => formatInTimeZone(d, ADEN_TIMEZONE, 'yyyy-MM-dd');
    const keys: string[] = [];
    for (let i = days - 1; i >= 0; i--) keys.push(dayKey(new Date(now.getTime() - i * DAY_MS)));

    const from = new Date(startOfAdenDayUtc(now).getTime() - (2 * days - 1) * DAY_MS);
    const routerScope = intersectRouterScope(operatorScope, cleanRouterId, 'routerId');
    const pppoeScope = buildPppoeScopeWhere(operatorScope, cleanRouterId);
    if (!routerScope.allowed && !pppoeScope.allowed) {
      return NextResponse.json({ success: false, error: 'ليس لديك صلاحية عرض الإيرادات.' }, { status: 403 });
    }
    // The monthly dashboard compares equal elapsed windows. Keep the
    // unfiltered legacy feed's previous full days for existing consumers.
    const comparison = period.isCurrentMonth && searchParams.get('month') ? {
      previousEnd: new Date(+end - days * DAY_MS),
      currentStart: new Date(+from + days * DAY_MS),
    } : undefined;
    const groups = await readRevenueSeries(prisma, operatorScope, cleanRouterId, from, end, 'day', comparison);
    const income = new Map<string, number>();
    const expense = new Map<string, number>();
    let historicalSnapshots = 0, unestablishedCount = 0;
    for (const [date, row] of groups) {
      income.set(date, row.income);
      expense.set(date, row.expense);
      if (date >= keys[0]) {
        historicalSnapshots += row.historicalSnapshots;
        unestablishedCount += row.unestablishedCount;
      }
    }

    const series = keys.map((k, i) => {
      const [, mm, dd] = k.split('-').map(Number);
      return {
        date: k,
        label: `${dd} ${MONTHS[mm - 1]}`,
        income: income.get(k) || 0,
        previousIncome: income.get(dayKey(new Date(now.getTime() - (2 * days - 1 - i) * DAY_MS))) || 0,
        expense: expense.get(k) || 0,
      };
    });

    const prevIncome = series.reduce((sum, point) => sum + point.previousIncome, 0);
    const totalIncome = series.reduce((s, d) => s + d.income, 0);
    const totalExpense = series.reduce((s, d) => s + d.expense, 0);

    return NextResponse.json({
      success: true,
      monthKey: period.monthKey,
      days,
      series,
      totals: { income: totalIncome, expense: totalExpense, previousIncome: prevIncome },
      pricingSource: { historicalSnapshots, profileFallbacks: 0, unestablishedCount },
    });
  } catch (error) {
    console.error('[revenue-trend] error:', error);
    return NextResponse.json({ success: false, error: 'تعذر تحميل اتجاه الإيرادات.' }, { status: 500 });
  }
}
