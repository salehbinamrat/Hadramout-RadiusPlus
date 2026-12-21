import { createHash } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';

export class LedgerConflict extends Error {
  constructor() {
    super('تتضمن العملية قيدًا محميًا أو تغيّرت السجلات المحددة. لم يُعدّل أو يُحذف أي قيد. راجع الفاتورة الأصلية.');
  }
}

// A receipt, its reversal and historical bare invoice numbers must never become
// ordinary editable journal items, including via filters and mixed selections.
export async function assertManualReferences(tx: Prisma.TransactionClient, references: Array<string | null>) {
  const refs = references.filter((value): value is string => value !== null);
  if (refs.some(value => /^(?:INV|TOPUP|REV|AUTO-RENEW|DEPOSIT)-/i.test(value.trim())) ||
      (refs.length && await tx.invoice.findFirst({
        where: { invoiceNumber: { in: refs } }, select: { id: true },
      }))) {
    throw new LedgerConflict();
  }
}


// Recompute inside the serializable write, including row revisions. A matching
// count alone cannot detect replacement of a manual entry with another.
export async function inspectManualRows(tx: Prisma.TransactionClient, where: Prisma.transactionWhereInput) {
  const digest = createHash('sha256');
  let cursor: string | undefined;
  let count = 0, income = 0, expense = 0;
  do {
    const rows: Array<{ id: string; reference: string | null; updatedAt: Date; amount: number; type: string }> =
      await tx.transaction.findMany({
        where, select: { id: true, reference: true, updatedAt: true, type: true, amount: true },
        orderBy: { id: 'asc' }, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}), take: 500,
      });
    await assertManualReferences(tx, rows.map(row => row.reference));
    for (const row of rows) {
      digest.update(JSON.stringify([row.id, row.updatedAt, row.type, row.amount, row.reference]));
      if (row.type === 'INCOME') income += row.amount;
      else expense += row.amount;
    }
    count += rows.length;
    cursor = rows.length === 500 ? rows[rows.length - 1].id : undefined;
  } while (cursor);
  return { count, income, expense, revision: digest.digest('hex') };
}

export async function deleteManualLedgerRows(db: PrismaClient, where: Prisma.transactionWhereInput, expected?: number, revision?: string) {
  return db.$transaction(async tx => {
    const snapshot = await inspectManualRows(tx, where);
    if ((expected !== undefined && snapshot.count !== expected) ||
        (revision !== undefined && snapshot.revision !== revision)) throw new LedgerConflict();
    const result = await tx.transaction.deleteMany({ where });
    if (result.count !== snapshot.count) throw new LedgerConflict();
    return result;
  }, { isolationLevel: 'Serializable' });
}
