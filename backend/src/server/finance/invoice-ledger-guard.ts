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

export async function deleteManualLedgerRows(db: PrismaClient, where: Prisma.transactionWhereInput, expected?: number) {
  return db.$transaction(async tx => {
    let cursor: string | undefined;
    let checked = 0;
    do {
      const rows: Array<{ id: string; reference: string | null }> = await tx.transaction.findMany({
        where, select: { id: true, reference: true }, orderBy: { id: 'asc' },
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}), take: 500,
      });
      await assertManualReferences(tx, rows.map(row => row.reference));
      checked += rows.length;
      cursor = rows.length === 500 ? rows[rows.length - 1].id : undefined;
    } while (cursor);
    if (expected !== undefined && checked !== expected) throw new LedgerConflict();
    const result = await tx.transaction.deleteMany({ where });
    if (result.count !== checked) throw new LedgerConflict();
    return result;
  }, { isolationLevel: 'Serializable' });
}
