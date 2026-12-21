/**
 * Links Riwayat Transaksi rows to the customer behind them.
 *
 * `transactions` was written by many flows that only stored a text
 * `reference`. This resolves that reference once and stores the customer in
 * `pppoe_user_id`, so filters and grouping by installer are plain indexed
 * relations instead of string matching on every page load.
 *
 * Reference formats seen in the code (invoice numbers are themselves
 * `INV-YYYYMMDD-XXXXXX` or `TOPUP-<ms>-<n>`):
 *   INV-<invoiceNumber>          gateway, invoice page, collector, admin
 *   <invoiceNumber>              extend, older admin mark-paid
 *   TOPUP-<invoiceNumber>        top-up paid through a gateway
 *   TOPUP-<userId>-<ms>          top-up request
 *   AUTO-RENEW-<userId>-<date>   renewal from balance
 * Anything else (vouchers, agent deposits, referral, manual entries) has no
 * customer and stays null.
 */
import { Prisma } from '@prisma/client';
import { prisma } from '@/server/db/client';

/** Reconcile historical references in bounded batches outside list and export requests. */
export async function linkTransactionCustomers(): Promise<number> {
  let after: string | undefined;
  let changes = 0;
  for (;;) {
    const rows: { id: string }[] = await prisma.transaction.findMany({
      where: { customerLinkedAt: null, ...(after && { id: { gt: after } }) },
      select: { id: true }, orderBy: { id: 'asc' }, take: 250,
    });
    if (!rows.length) return changes;
    changes += await prisma.$executeRaw`
      UPDATE transactions t
      LEFT JOIN invoices i
        ON i.invoiceNumber IN (
          t.reference,
          CASE WHEN t.reference LIKE 'INV-%' THEN SUBSTRING(t.reference, 5) END,
          CASE WHEN t.reference LIKE 'TOPUP-%' THEN SUBSTRING(t.reference, 7) END
        )
      LEFT JOIN pppoe_users u
        ON u.id = COALESCE(
          i.userId,
          CASE
            WHEN t.reference LIKE 'AUTO-RENEW-%' THEN SUBSTRING(t.reference, 12, 36)
            WHEN t.reference LIKE 'TOPUP-%' THEN SUBSTRING(t.reference, 7, 36)
          END
        )
      SET t.pppoe_user_id = COALESCE(t.pppoe_user_id, u.id),
          t.customer_linked_at = UTC_TIMESTAMP(3)
      WHERE t.customer_linked_at IS NULL AND t.id IN (${Prisma.join(rows.map(row => row.id))})
        AND (t.pppoe_user_id IS NOT NULL OR u.id IS NOT NULL OR t.createdAt < UTC_TIMESTAMP(3) - INTERVAL 10 MINUTE)
    `;
    if (rows.length < 250) return changes;
    after = rows[rows.length - 1].id;
  }
}
