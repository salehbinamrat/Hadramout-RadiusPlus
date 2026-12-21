import 'server-only';
import { prisma } from '@/server/db/client';
import { hasFlag } from '@/server/services/app-flag.service';
import { invoiceReference, recordInvoiceIncome } from './invoice-income.service';

const DONE = 'collector_ledger_backfill_done';
const PAGE = 500;
const eligible = {
  status: 'PAID' as const,
  paidById: { not: null },
  paymentMethod: { not: 'discount' },
};

type Repaired = { invoiceNumber: string; amount: number };

// Lock in the same order as settlement and reversal. A pre-scan may go stale:
// recheck eligibility and both historical ledger references under this lock.
async function restoreMissingIncome(id: string): Promise<Repaired | null> {
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM invoices WHERE id = ${id} FOR UPDATE`;
    const inv = await tx.invoice.findFirst({
      where: { ...eligible, id },
      select: {
        invoiceNumber: true, userId: true, amount: true, paidAt: true,
        paidById: true, paymentMethod: true, customerName: true, customerUsername: true,
        user: { select: { name: true, profile: { select: { name: true } } } },
      },
    });
    if (!inv || inv.paidById === null) return null;
    const collector = await tx.adminUser.findUnique({
      where: { id: inv.paidById }, select: { name: true },
    });
    const method = !inv.paymentMethod || inv.paymentMethod === 'cash' ? 'نقدًا' : inv.paymentMethod;
    const added = await recordInvoiceIncome(tx, {
      invoiceNumber: inv.invoiceNumber,
      userId: inv.userId,
      amount: inv.amount,
      customerName: inv.user?.name || inv.customerName || inv.customerUsername || 'مشترك',
      profileName: inv.user?.profile?.name,
      notes: `تم السداد (${method}) عبر المحصّل ${collector?.name || inv.paidById} (أُعيد تسجيله بواسطة المطابقة المالية)`,
      date: inv.paidAt ?? undefined,
      createdBy: inv.paidById,
    });
    return added ? { invoiceNumber: inv.invoiceNumber, amount: inv.amount } : null;
  }, { isolationLevel: 'ReadCommitted' });
}

/**
 * One-time catch-up for historical collector receipts only. Current payments
 * write their own income. Preserve existing completion markers and do not
 * recreate entries removed intentionally after a completed reconciliation.
 */
export async function backfillCollectorLedger(onCommit: (row: Repaired) => void): Promise<number> {
  if (await hasFlag(DONE)) return 0;
  let after: string | undefined;
  let count = 0;
  for (;;) {
    const page: {id:string; invoiceNumber:string}[] = await prisma.invoice.findMany({
      where: { ...eligible, ...(after !== undefined && { id: { gt: after } }) },
      select: { id: true, invoiceNumber: true },
      orderBy: { id: 'asc' }, take: PAGE,
    });
    if (!page.length) break;
    const refs = page.flatMap(i => [invoiceReference(i.invoiceNumber), i.invoiceNumber]);
    const existing = await prisma.transaction.findMany({
      where: { reference: { in: refs } }, select: { reference: true },
    });
    const have = new Set(existing.map(t => t.reference));
    for (const row of page) {
      if (have.has(row.invoiceNumber) || have.has(invoiceReference(row.invoiceNumber))) continue;
      const added = await restoreMissingIncome(row.id);
      if (added) {
        count++;
        onCommit(added);
      }
    }
    if (page.length < PAGE) break;
    after = page[page.length - 1].id;
  }

  // Concurrent completions keep the first success. Any failure above leaves
  // the run retryable. Earlier commits are discovered on the next scan.
  await prisma.appFlag.createMany({
    data: [{ key: DONE, value: new Date().toISOString() }], skipDuplicates: true,
  });
  return count;
}
