export interface CategoryRow {
  id: string;
  name: string;
  description: string | null;
  isActive: boolean;
  amount: number;
  count: number;
  previousAmount: number;
}

export interface Expense {
  updatedAt: string;
  id: string;
  categoryId: string;
  amount: number;
  description: string;
  date: string;
  reference: string | null;
  notes: string | null;
  createdBy: string | null;
  category: { id: string; name: string };
}

export interface ExpensesResponse {
  totalCount: number;
  nextCursor: string | null;
  success: boolean;
  month: string;
  previousMonth: string;
  totalIncome: number;
  totalExpense: number;
  totalExpensePrev: number;
  net: number;
  byCategory: CategoryRow[];
  expenses: Expense[];
}

/** Never present a partial month as the full set available for copying. */
export async function collectExpenses(month: string, read: (after?: string) => Promise<ExpensesResponse>) {
  const first = await read();
  const expenses: Expense[] = [];
  const seen = new Set<string>();
  const changed = () => new Error('تغيّرت قائمة المصروفات أو لم تكتمل. حدّث الشهر وأعد المحاولة.');
  let page = first;
  while (true) {
    if (!page.success || page.month !== month || page.totalCount !== first.totalCount || page.totalExpense !== first.totalExpense) {
      throw changed();
    }
    for (const row of page.expenses) {
      if (!row.id || seen.has(row.id)) throw changed();
      seen.add(row.id);
      expenses.push(row);
    }
    if (!page.nextCursor) break;
    if (page.nextCursor !== page.expenses.at(-1)?.id || expenses.length >= first.totalCount) throw changed();
    page = await read(page.nextCursor);
  }
  if (expenses.length !== first.totalCount || expenses.reduce((sum, row) => sum + row.amount, 0) !== first.totalExpense) {
    throw changed();
  }
  return { ...first, expenses, nextCursor: null };
}

interface RepeatResult {
  success: boolean;
  batchRef: string;
  created: number;
  skipped: number;
}

export async function repeatExpenses(
  month: string,
  rows: Expense[],
  post: (body: { month: string; items: Pick<Expense, 'id' | 'updatedAt'>[] }) => Promise<RepeatResult>,
) {
  let created = 0;
  let skipped = 0;
  let batchRef: string | undefined;
  for (let start = 0; start < rows.length; start += 500) {
    const items = rows.slice(start, start + 500).map(({ id, updatedAt }) => ({ id, updatedAt }));
    const result = await post({ month, items });
    if (!result.success || !result.batchRef || (batchRef && batchRef !== result.batchRef)
        || result.created + result.skipped !== items.length) {
      throw new Error('تعذّر تأكيد عدد المصروفات المنسوخة.');
    }
    batchRef = result.batchRef;
    created += result.created;
    skipped += result.skipped;
  }
  return { batchRef, created, skipped };
}
