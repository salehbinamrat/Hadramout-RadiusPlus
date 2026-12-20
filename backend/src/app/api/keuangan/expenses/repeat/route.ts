import { NextRequest, NextResponse } from 'next/server';
import { parseBody, z } from '@/lib/parse-body';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { prisma } from '@/server/db/client';
import { expenseCopyDate, expenseCopyId, monthRange, previousMonth, validMonth } from '@/server/finance/expense-month';
import { assertManualReferences, LedgerConflict } from '@/server/finance/invoice-ledger-guard';
import { requirePermission } from '@/server/middleware/api-auth';
import { logActivity } from '@/server/services/activity-log.service';

const repeatSchema = z.object({
  month: z.string().regex(validMonth),
  items: z.array(z.object({
    id: z.string().min(1).max(191),
    updatedAt: z.string().datetime(),
  }).strict()).min(1).max(500),
}).strict();

class ExpenseConflict extends Error {}

/** One copy per source row and destination month, across selections, users and clients. */
export async function POST(request: NextRequest) {
  const auth = await requirePermission('keuangan.create');
  if (!auth.authorized) return auth.response;
  const scope = await resolveSessionOperatorScope(auth.session);
  if (!scope.isGlobal) {
    return NextResponse.json({ success: false, error: 'يتطلب النسخ صلاحية على مستوى الشركة.' }, { status: 403 });
  }

  const { data, error } = await parseBody(request, repeatSchema);
  if (error) return error;
  const { month, items } = data;
  const versions = new Map(items.map(row => [row.id, Date.parse(row.updatedAt)]));
  if (versions.size !== items.length) {
    return NextResponse.json({ success: false, error: 'تكرّر معرّف مصروف في الطلب.' }, { status: 400 });
  }

  const fromMonth = previousMonth(month);
  const source = monthRange(fromMonth);
  const target = monthRange(month);
  const batchRef = `EXP-${fromMonth}-${month}`;
  const key = (id: string) => expenseCopyId(batchRef, id);
  const ids = items.map(row => key(row.id));
  const targetWhere = {
    id: { in: ids }, type: 'EXPENSE' as const, date: { gte: target.from, lte: target.to },
  };

  try {
    const created = await prisma.$transaction(async tx => {
      const existing = new Set((await tx.transaction.findMany({
        where: targetWhere, select: { id: true },
      })).map(row => row.id));
      const pending = items.filter(row => !existing.has(key(row.id)));
      if (!pending.length) return 0;

      // Only use the server's version of the selected rows. A stale selection
      // cannot silently copy a different amount or an income transaction.
      const rows = await tx.transaction.findMany({
        where: {
          id: { in: pending.map(row => row.id) }, type: 'EXPENSE',
          date: { gte: source.from, lte: source.to }, category: { type: 'EXPENSE', isActive: true },
        },
        select: { id: true, categoryId: true, amount: true, date: true, description: true, notes: true, updatedAt: true },
        orderBy: { id: 'asc' },
      });
      if (rows.length !== pending.length || rows.some(row => row.updatedAt.getTime() !== versions.get(row.id) || row.amount <= 0)) {
        throw new ExpenseConflict();
      }
      const copies = rows.map(row => {
        const id = key(row.id);
        return {
          id, reference: id, type: 'EXPENSE' as const, categoryId: row.categoryId,
          amount: row.amount, description: row.description, createdBy: scope.username,
          notes: row.notes?.trimStart().startsWith('{') ? null : row.notes,
          date: expenseCopyDate(row.date, target),
        };
      });
      await assertManualReferences(tx, copies.map(row => row.reference));
      const result = await tx.transaction.createMany({ data: copies, skipDuplicates: true });
      // Read committed sees competing inserts after their unique-key locks
      // are released. Reject any key already moved out of this expense month.
      if (await tx.transaction.count({ where: targetWhere }) !== items.length) throw new ExpenseConflict();
      return result.count;
    }, { isolationLevel: 'ReadCommitted', timeout: 15000 });

    const summary = { batchRef, created, skipped: items.length - created };
    if (created) await logActivity({
      userId: scope.userId, username: scope.username, userRole: scope.role, module: 'transaction',
      action: 'REPEAT_EXPENSES', description: `نسخ ${created} مصروف من ${fromMonth} إلى ${month}`,
      request, metadata: summary,
    });
    return NextResponse.json({ success: true, ...summary });
  } catch (err) {
    if (err instanceof ExpenseConflict || err instanceof LedgerConflict) {
      return NextResponse.json({ success: false, error: 'تغيّرت المصروفات أو فئاتها. حدّث القائمة وراجع البنود قبل استئناف النسخ.' }, { status: 409 });
    }
    console.error('[Keuangan expenses] repeat error:', err);
    return NextResponse.json({ success: false, error: 'تعذّر تأكيد النسخ. أعد المحاولة لاستئناف البنود المتبقية.' }, { status: 500 });
  }
}
