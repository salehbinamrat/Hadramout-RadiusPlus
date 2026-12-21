import { listWindow } from '@/server/services/billing/list-window';
import { isExpenseCopyId } from '@/server/finance/expense-month';
import { reservedCategory } from '@/server/finance/posted-ledger';
import { NextRequest, NextResponse } from "next/server";
import { nanoid } from "nanoid";
import { logActivity } from "@/server/services/activity-log.service";
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { buildPppoeScopeWhere, type OperatorScope } from '@/server/auth/tenant-scope';
import { assertManualReferences, inspectManualRows, deleteManualLedgerRows, LedgerConflict } from '@/server/finance/invoice-ledger-guard';
import { prisma } from '@/server/db/client';
import { z, parseBody } from '@/lib/parse-body';
import type { Prisma } from '@prisma/client';
import { buildTransactionFilters } from '@/server/services/billing/transaction-filter.service';
import { ledgerSummary, legacyIncomeLabels } from '@/server/finance/ledger-summary';
import { pageAcrossGroups, summarizeTransactionsByInstaller, transactionGroupWhere } from '@/server/services/installer.service';

const createTransactionSchema = z.object({
  categoryId: z.string().min(1, 'Category is required'),
  type: z.enum(['INCOME', 'EXPENSE']),
  // The web form sends the amount as text ("150000"); accept both.
  amount: z.coerce.number().int().positive('Amount must be positive'),
  description: z.string().min(1, 'Description is required').max(500),
  date: z.string().optional(),
  reference: z.string().max(100).optional(),
  notes: z.string().max(500).optional(),
});

// A selected router narrows even global access. Apply the same constraint
// to edits and every deletion mode, including selections made by ID.
function ledgerScope(scope: OperatorScope, params: URLSearchParams): Prisma.transactionWhereInput | null {
  const restriction = buildPppoeScopeWhere(scope, params.get('routerId'));
  if (!restriction.allowed) return null;
  return Object.keys(restriction.where).length ? { pppoeUser: restriction.where } : {};
}

function deniedNetwork() {
  return NextResponse.json({ success: false, error: 'لا توجد صلاحية لهذه الشبكة' }, { status: 403 });
}

// GET - List transactions with filters & stats
export async function GET(request: NextRequest) {
  const authCheck = await requirePermission('keuangan.view');
  if (!authCheck.authorized) return authCheck.response;
  try {
    const { searchParams } = new URL(request.url);
    const window = listWindow(searchParams);
    if (!window.ok) return NextResponse.json({ error: window.error }, { status: 400 });
    const { page, limit, skip } = window;
    // groupBy=installer: list group by group (Belum ditentukan, installers
    // A–Z, then non-customer rows) with per-group totals.
    const groupByInstaller = searchParams.get("groupBy") === "installer";

    const scopeFilter = ledgerScope(await resolveSessionOperatorScope(authCheck.session), searchParams);
    if (!scopeFilter) return deniedNetwork();
    const { list: rawWhere, stats: rawStatsWhere } = buildTransactionFilters(searchParams);
    const where: Prisma.transactionWhereInput = { AND: [rawWhere, scopeFilter] };
    if (searchParams.get('previewDelete') === 'true') {
      const permission = await requirePermission('keuangan.delete');
      if (!permission.authorized) return permission.response;
      const preview = await prisma.$transaction(tx => inspectManualRows(tx, where), { isolationLevel: 'RepeatableRead' });
      return NextResponse.json(preview, { headers: { 'Cache-Control': 'private, no-store' } });
    }
    const statsWhere: Prisma.transactionWhereInput = { AND: [rawStatsWhere, scopeFilter] };
    const include = {
      category: true,
      pppoeUser: { select: { id: true, name: true, username: true, installer: { select: { id: true, name: true } } } },
    } as const;

    const [total, installerSummary] = await Promise.all([
      prisma.transaction.count({ where }),
      groupByInstaller ? summarizeTransactionsByInstaller(where) : Promise.resolve(undefined),
    ]);

    const transactions = installerSummary
      ? await pageAcrossGroups(installerSummary, skip, limit, (g, gSkip, take) =>
          prisma.transaction.findMany({
            where: { AND: [where, transactionGroupWhere(g)] },
            include,
            orderBy: [{ date: "desc" }, { id: "desc" }],
            skip: gSkip,
            take,
          }),
        )
      : await prisma.transaction.findMany({
          where,
          include,
          orderBy: [{ date: "desc" }, { id: "desc" }],
          skip,
          take: limit,
        });

    // Keep the period summary for existing clients and expose the exact filtered
    // result separately. Reduce each scope to one grouped read, not seven totals.
    const totals = (filter: Prisma.transactionWhereInput) => prisma.transaction.groupBy({
      by: ['type', 'categoryId'], where: filter, _sum: { amount: true }, _count: { _all: true },
    }).then(groups => groups.map(g => ({
      categoryId: g.categoryId, type: g.type, amount: g._sum.amount ?? 0, count: g._count._all,
    })));
    const [labels, period, filtered] = await Promise.all([
      prisma.transactionCategory.findMany({
        where: { type: 'INCOME', name: { in: legacyIncomeLabels } }, select: { id: true, name: true },
      }),
      totals(statsWhere),
      searchParams.get('search') || searchParams.get('categoryId') || searchParams.get('type') ? totals(where) : null,
    ]);
    const names = new Map(labels.map(row => [row.id, row.name]));
    const stats = ledgerSummary(period, names);
    return NextResponse.json({
      success: true,
      transactions,
      total,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
      ...(installerSummary ? { installerSummary } : {}),
      stats,
      resultStats: filtered ? ledgerSummary(filtered, names) : stats,
    });
  } catch (error) {
    if (error instanceof LedgerConflict) return NextResponse.json({ error: error.message }, { status: 409 });
    console.error('Get transactions error');
    return NextResponse.json(
      { success: false, error: "Failed to fetch transactions" },
      { status: 500 },
    );
  }
}

// POST - Create new transaction
export async function POST(request: NextRequest) {
  const authCheck = await requirePermission('keuangan.create');
  if (!authCheck.authorized) return authCheck.response;
  try {
    const { data, error } = await parseBody(request, createTransactionSchema);
    if (error) return error;
    const { categoryId, type, amount, description, date, reference, notes } = data;

    await assertManualReferences(prisma, [reference ?? null]);
    // Verify category exists
    const category = await prisma.transactionCategory.findUnique({
      where: { id: categoryId },
    });

    if (!category) {
      return NextResponse.json(
        { success: false, error: "Category not found" },
        { status: 404 },
      );
    }
    if (reservedCategory(category.name)) throw new LedgerConflict();
    if (category.type !== type) {
      return NextResponse.json(
        { success: false, error: `الفئة "${category.name}" ليست ضمن فئات ${type === 'EXPENSE' ? 'المصروفات' : 'الإيرادات'}` },
        { status: 400 },
      );
    }
    const actor = authCheck.session?.user as { username?: string; name?: string } | undefined;

    const transaction = await prisma.transaction.create({
      data: {
        id: nanoid(),
        categoryId,
        type,
        amount,
        description,
        date: date ? new Date(date) : new Date(),
        reference: reference || null,
        notes: notes || null,
        createdBy: actor?.username || actor?.name || null,
      },
      include: {
        category: true,
      },
    });

    // Log activity
    try {
      const session = authCheck.session;
      await logActivity({
        userId: (session?.user as any)?.id,
        username: (session?.user as any)?.username || 'Admin',
        userRole: (session?.user as any)?.role,
        action: type === 'INCOME' ? 'ADD_INCOME' : 'ADD_EXPENSE',
        description: `${type}: ${description} - ${amount.toLocaleString('en-US')}`,
        module: 'transaction',
        status: 'success',
        request,
        metadata: {
          transactionId: transaction.id,
          type,
          amount,
          categoryId,
          categoryName: category.name,
        },
      });
    } catch (logError) {
      console.error('Activity log error:', logError);
    }

    return NextResponse.json({
      success: true,
      message: "Transaction created successfully",
      transaction,
    });
  } catch (error) {
    if (error instanceof LedgerConflict) return NextResponse.json({ success: false, error: error.message }, { status: 409 });
    console.error("Create transaction error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to create transaction" },
      { status: 500 },
    );
  }
}

// PUT - Update transaction
export async function PUT(request: NextRequest) {
  const authCheck = await requirePermission('keuangan.edit');
  if (!authCheck.authorized) return authCheck.response;
  try {
    const body = await request.json();
    const {
      id,
      categoryId,
      type,
      amount,
      description,
      date,
      reference,
      notes,
    } = body;

    if (!id || typeof id !== 'string' || (reference != null && typeof reference !== 'string')) {
      return NextResponse.json(
        { success: false, error: "Transaction ID required" },
        { status: 400 },
      );
    }

    const scope = ledgerScope(await resolveSessionOperatorScope(authCheck.session), new URL(request.url).searchParams);
    if (!scope) return deniedNetwork();
    const current = await prisma.transaction.findFirst({
      where: { id, ...scope }, select: { type: true, categoryId: true, reference: true, updatedAt: true },
    });
    if (!current) return NextResponse.json({ success: false, error: 'القيد غير موجود ضمن نطاقك.' }, { status: 404 });
    if (isExpenseCopyId(id) && reference !== undefined && reference !== current.reference) {
      return NextResponse.json({ success: false, error: 'مرجع نسخ المصروف ثابت.' }, { status: 409 });
    }
    await assertManualReferences(prisma, [current.reference, reference ?? null]);
    const parsedAmount = amount !== undefined && amount !== null && amount !== '' ? parseInt(String(amount), 10) : undefined;
    if (parsedAmount !== undefined && (!Number.isFinite(parsedAmount) || parsedAmount <= 0)) {
      return NextResponse.json({ success: false, error: "يجب أن يكون المبلغ أكبر من 0" }, { status: 400 });
    }
    if (categoryId || type) {
      const category = await prisma.transactionCategory.findUnique({ where: { id: categoryId || current.categoryId } });
      if (reservedCategory(category?.name)) throw new LedgerConflict();
      if (!category || category.type !== (type || current.type)) {
        return NextResponse.json({ success: false, error: "الفئة لا تتطابق مع نوع المعاملة" }, { status: 400 });
      }
    }

    const transaction = await prisma.transaction.update({
      where: { ...scope, id, updatedAt: current.updatedAt, reference: current.reference },
      data: {
        ...(categoryId && { categoryId }),
        ...(type && { type }),
        ...(parsedAmount !== undefined && { amount: parsedAmount }),
        ...(description && { description }),
        ...(date && { date: new Date(date) }),
        ...(reference !== undefined && { reference }),
        ...(notes !== undefined && { notes }),
      },
      include: {
        category: true,
      },
    });

    return NextResponse.json({
      success: true,
      message: "Transaction updated successfully",
      transaction,
    });
  } catch (error) {
    if (error instanceof LedgerConflict) return NextResponse.json({ success: false, error: error.message }, { status: 409 });
    console.error("Update transaction error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to update transaction" },
      { status: 500 },
    );
  }
}

// DELETE - Delete transaction(s)
// Supports:
//   ?id=xxx            — single delete (existing)
//   ?ids=x,y,z         — bulk delete by IDs
//   ?filterDelete=true — delete all matching current filter (?type=&categoryId=&startDate=&endDate=)
export async function DELETE(request: NextRequest) {
  const authCheck = await requirePermission('keuangan.delete');
  if (!authCheck.authorized) return authCheck.response;
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    const idsParam = searchParams.get("ids");
    const filterDelete = searchParams.get("filterDelete") === "true";

    const scope = ledgerScope(await resolveSessionOperatorScope(authCheck.session), searchParams);
    if (!scope) return deniedNetwork();
    // ── Bulk delete by IDs ────────────────────────────────────────────────
    if (idsParam) {
      const ids = [...new Set(idsParam.split(",").map(s => s.trim()).filter(Boolean))];
      if (ids.length === 0) {
        return NextResponse.json({ success: false, error: "No IDs provided" }, { status: 400 });
      }
      const result = await deleteManualLedgerRows(prisma, { AND: [scope, { id: { in: ids } }] }, ids.length);
      return NextResponse.json({ success: true, message: `تم حذف ${result.count} معاملة`, count: result.count });
    }

    // ── Delete by filter ─────────────────────────────────────────────────
    if (filterDelete) {
      const window = listWindow(searchParams);
      if (!window.ok) return NextResponse.json({ error: window.error }, { status: 400 });

      const expected = searchParams.get('expectedCount');
      if (expected !== null && (!/^\d+$/.test(expected) || !Number.isSafeInteger(Number(expected)) || Number(expected) < 1)) {
        return NextResponse.json({ error: 'عدد الحركات غير صالح' }, { status: 400 });
      }
      const revision = request.headers?.get('X-Ledger-Revision');
      if (!revision || !/^[a-f0-9]{64}$/.test(revision) || !expected) {
        return NextResponse.json({ error: 'أعد معاينة الحركات قبل تأكيد الحذف.' }, { status: 409 });
      }
      const { list: where } = buildTransactionFilters(searchParams);
      const result = await deleteManualLedgerRows(prisma, { AND: [scope, where] },
        Number(expected), revision);
      return NextResponse.json({ success: true, message: `تم حذف ${result.count} معاملة`, count: result.count });
    }

    // ── Single delete ─────────────────────────────────────────────────────
    if (!id) {
      return NextResponse.json(
        { success: false, error: "Transaction ID required" },
        { status: 400 },
      );
    }

    const transaction = await prisma.transaction.findFirst({
      where: { id, ...scope },
      include: { category: true },
    });

    if (!transaction) {
      return NextResponse.json(
        { success: false, error: "Transaction not found" },
        { status: 404 },
      );
    }

    await deleteManualLedgerRows(prisma, { AND: [scope, { id, updatedAt: transaction.updatedAt }] }, 1);

    // Log activity
    try {
      const session = authCheck.session;
      await logActivity({
        userId: (session?.user as any)?.id,
        username: (session?.user as any)?.username || 'Admin',
        userRole: (session?.user as any)?.role,
        action: 'DELETE_TRANSACTION',
        description: `Deleted ${transaction.type}: ${transaction.description}`,
        module: 'transaction',
        status: 'success',
        request,
        metadata: {
          transactionId: id,
          type: transaction.type,
          amount: transaction.amount,
        },
      });
    } catch (logError) {
      console.error('Activity log error:', logError);
    }

    return NextResponse.json({
      success: true,
      message: "Transaction deleted successfully",
    });
  } catch (error) {
    if (error instanceof LedgerConflict) return NextResponse.json({ success: false, error: error.message }, { status: 409 });
    console.error("Delete transaction error:", error);
    return NextResponse.json(
      { success: false, error: "Failed to delete transaction" },
      { status: 500 },
    );
  }
}
