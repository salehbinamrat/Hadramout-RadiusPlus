import type { Prisma } from '@prisma/client';

export class InvoiceConflict extends Error {}

/** Distinguish a rollback caused by conflicting financial history from a server outage. */
export function conflictMessage(error: unknown) {
  if (error instanceof InvoiceConflict) return error.message;
  if (error instanceof Error && ['INVOICE_PAYMENT_CONFLICT', 'INVOICE_LEDGER_CONFLICT', 'INVOICE_LEDGER_MISSING'].includes(error.message)) {
    return 'يوجد تعارض بين الفاتورة وسجل السداد. لم تُحفظ التغييرات. راجع الحسابات قبل إعادة المحاولة.';
  }
  return null;
}

export function packageChangeId(fees: unknown): string | null {
  const items = (fees as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) return null;
  for (const item of items) {
    const metadata = item?.metadata;
    if (metadata?.type !== 'package_change' && metadata?.type !== 'package_upgrade') continue;
    if (typeof metadata.newPackageId !== 'string' || !metadata.newPackageId.trim()) {
      throw new InvoiceConflict('لا يمكن تحديد باقة الترقية. راجع بيانات الفاتورة.');
    }
    return metadata.newPackageId;
  }
  return null;
}

/** Call after locking the invoices, before a conflicting cash payment or status change. */
export async function requireNoOpenProof(tx: Prisma.TransactionClient, ids: string[]) {
  const proof = await tx.paymentProof.findFirst({
    where: { invoiceId: { in: ids }, status: 'pending' }, select: { id: true },
  });
  if (proof) throw new InvoiceConflict('يوجد إيصال تحويل قيد المراجعة. راجع الإيصال أولًا.');
}

/** The caller holds a serializable transaction over the selected invoices. */
export async function hasFinancialHistory(tx: Prisma.TransactionClient, rows: {
  id: string; invoiceNumber: string; status: string; paidAt: Date | null;
}[]) {
  if (rows.some(row => row.status === 'PAID' || row.paidAt)) return true;
  const invoiceId = { in: rows.map(row => row.id) };
  const references = rows.flatMap(({ invoiceNumber: n }) => [n, 'INV-' + n]);
  return !!(
    await tx.payment.findFirst({ where: { invoiceId }, select: { id: true } }) ||
    await tx.manualPayment.findFirst({ where: { invoiceId }, select: { id: true } }) ||
    await tx.paymentProof.findFirst({ where: { invoiceId }, select: { id: true } }) ||
    await tx.paymentAttempt.findFirst({ where: { invoiceId }, select: { id: true } }) ||
    await tx.qrisPending.findFirst({ where: { invoiceId }, select: { id: true } }) ||
    await tx.transaction.findFirst({ where: { reference: { in: references } }, select: { id: true } })
  );
}

/** Do not load proof images into the invoice list or expose other collectors. */
export async function pendingTransferIds(db: Pick<Prisma.TransactionClient, 'paymentProof'>, bills: { id: string; status: string }[]) {
  const ids = bills.filter(row => row.status === 'PENDING' || row.status === 'OVERDUE').map(row => row.id);
  const result = new Set<string>();
  for (let start = 0; start < ids.length; start += 1000) {
    const rows = await db.paymentProof.findMany({
      where: { invoiceId: { in: ids.slice(start, start + 1000) }, status: 'pending' },
      select: { invoiceId: true },
    });
    for (const row of rows) result.add(row.invoiceId);
  }
  return result;
}
