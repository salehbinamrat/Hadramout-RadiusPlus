import { NextRequest, NextResponse } from 'next/server';
import { nanoid } from 'nanoid';
import { requirePermission } from '@/server/middleware/api-auth';
import { prisma } from '@/server/db/client';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { monthRange, previousMonth, validMonth } from '@/server/finance/expense-month';
import { postedLedgerWhere } from '@/server/finance/posted-ledger';
import { getAdenMonthKey } from '@/server/finance/aden-period';

async function sumByCategory(type: 'INCOME' | 'EXPENSE', from: Date, to: Date) {
  const rows = await prisma.transaction.groupBy({
    by: ['categoryId'],
    where: { type, date: { gte: from, lte: to } },
    _sum: { amount: true },
    _count: { _all: true },
  });
  return new Map(rows.map((r) => [r.categoryId, { amount: Number(r._sum.amount ?? 0), count: r._count._all }]));
}

/**
 * GET /api/keuangan/expenses?month=YYYY-MM
 *
 * Operating costs for one month set against that month's income: what was
 * spent, on what, versus last month, and what is left as profit.
 */
export async function GET(request: NextRequest) {
  const authCheck = await requirePermission('keuangan.view');
  if (!authCheck.authorized) return authCheck.response;
  if (!(await resolveSessionOperatorScope(authCheck.session)).isGlobal) {
    return NextResponse.json({ success: false, error: 'هذه العملية تخص مصروفات الشركة كاملة.' }, { status: 403 });
  }

  try {
    const params = new URL(request.url).searchParams;
    const month = params.get('month') ?? getAdenMonthKey();
    const after = params.get('after');
    if (!validMonth.test(month) || (after !== null && (!after || after.length > 191))) {
      return NextResponse.json({ success: false, error: 'الشهر أو مؤشر الصفحة غير صالح.' }, { status: 400 });
    }
    const limit = 1000;
    const prev = previousMonth(month);
    const cur = monthRange(month);
    const old = monthRange(prev);

    const [categories, expenseNow, expensePrev, incomeNow, expenses] = await Promise.all([
      prisma.transactionCategory.findMany({ where: { type: 'EXPENSE' }, orderBy: { name: 'asc' } }),
      sumByCategory('EXPENSE', cur.from, cur.to),
      sumByCategory('EXPENSE', old.from, old.to),
      prisma.transaction.aggregate({ where: { ...postedLedgerWhere(), type: 'INCOME', date: { gte: cur.from, lte: cur.to } }, _sum: { amount: true } }),
      prisma.transaction.findMany({
        where: { type: 'EXPENSE', date: { gte: cur.from, lte: cur.to } },
        include: { category: { select: { id: true, name: true } } },
        orderBy: [{ date: 'desc' }, { id: 'desc' }],
        ...(after ? { cursor: { id: after }, skip: 1 } : {}),
        take: limit + 1,
      }),
    ]);

    const totalExpense = [...expenseNow.values()].reduce((s, v) => s + v.amount, 0);
    const totalExpensePrev = [...expensePrev.values()].reduce((s, v) => s + v.amount, 0);
    const totalIncome = Number(incomeNow._sum.amount ?? 0);

    const byCategory = categories
      .map((c) => ({
        id: c.id,
        name: c.name,
        description: c.description,
        isActive: c.isActive,
        amount: expenseNow.get(c.id)?.amount ?? 0,
        count: expenseNow.get(c.id)?.count ?? 0,
        previousAmount: expensePrev.get(c.id)?.amount ?? 0,
      }))
      .sort((a, b) => b.amount - a.amount || b.previousAmount - a.previousAmount || a.name.localeCompare(b.name));

    return NextResponse.json({
      success: true,
      month,
      previousMonth: prev,
      totalIncome,
      totalExpense,
      totalExpensePrev,
      net: totalIncome - totalExpense,
      byCategory,
      totalCount: [...expenseNow.values()].reduce((sum, group) => sum + group.count, 0),
      nextCursor: expenses.length > limit ? expenses[limit - 1].id : null,
      expenses: expenses.slice(0, limit),
    });
  } catch (error) {
    console.error('[Keuangan expenses] GET error:', error);
    return NextResponse.json({ success: false, error: 'تعذر تحميل المصروفات التشغيلية' }, { status: 500 });
  }
}

// The same expense categories prisma/seeds/seed-all.ts installs, for
// installs that were never seeded.
const DEFAULT_EXPENSE_CATEGORIES = [
  { name: 'Bandwidth & Upstream', description: 'تكاليف سعة الإنترنت والربط الرئيسي' },
  { name: 'رواتب الموظفين', description: 'رواتب وأجور الموظفين' },
  { name: 'الأجهزة والمعدات', description: 'شراء أجهزة ومعدات الشبكة' },
  { name: 'Maintenance & Repair', description: 'تكاليف صيانة وإصلاح الأجهزة' },
  { name: 'الكهرباء', description: 'فواتير الكهرباء والتشغيل' },
  { name: 'إيجار الموقع', description: 'إيجار المكتب أو مقر التشغيل' },
  { name: 'عمولة الوكيل', description: 'عمولات وكلاء الكروت' },
  { name: 'التسويق والعروض', description: 'تكاليف التسويق والإعلان والترويج' },
  { name: 'مصروفات تشغيلية أخرى', description: 'مصروفات تشغيلية أخرى' },
];

/** POST /api/keuangan/expenses — installs the default expense categories that are missing. */
export async function POST() {
  const authCheck = await requirePermission('keuangan.categories');
  if (!authCheck.authorized) return authCheck.response;
  if (!(await resolveSessionOperatorScope(authCheck.session)).isGlobal) {
    return NextResponse.json({ success: false, error: 'هذه العملية تخص مصروفات الشركة كاملة.' }, { status: 403 });
  }

  try {
    const existing = new Set((await prisma.transactionCategory.findMany({ select: { name: true } })).map((c) => c.name));
    const missing = DEFAULT_EXPENSE_CATEGORIES.filter((c) => !existing.has(c.name));
    for (const c of missing) {
      await prisma.transactionCategory.create({ data: { id: nanoid(), name: c.name, type: 'EXPENSE', description: c.description, isActive: true } });
    }
    return NextResponse.json({ success: true, created: missing.length });
  } catch (error) {
    console.error('[Keuangan expenses] POST error:', error);
    return NextResponse.json({ success: false, error: 'فشل تثبيت الفئات الافتراضية' }, { status: 500 });
  }
}
