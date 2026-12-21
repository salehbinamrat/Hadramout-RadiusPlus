import { Prisma } from '@prisma/client';
import { prisma } from '@/server/db/client';
import { customerPredicate } from '@/server/finance/revenue-series';
import { INSTALLER_UNSET_LABEL, sortGroups, summarizeInvoicesByInstaller } from '../installer.service';

// Translate only the plain list and exact status filters. Composite filters
// keep the original Prisma predicate, including future scope constraints.
export async function installerTotals(scope: Parameters<typeof customerPredicate>[0],
  base: Prisma.invoiceWhereInput, where: Prisma.invoiceWhereInput, at: Date) {
  if (!scope.allowed || Object.keys(scope.where).some(k => !['routerId','areaId'].includes(k)) ||
      Object.keys(base).some(k => k !== 'status') ||
      (base.status !== undefined && typeof base.status !== 'string')) {
    return summarizeInvoicesByInstaller(where);
  }
  const status = base.status ? Prisma.sql`AND i.status = ${base.status}` : Prisma.empty;
  const rows = await prisma.$queryRaw<Array<{
    installerId: string | null; name: string | null; qty: bigint; amount: bigint;
  }>>`
    SELECT u.installer_id AS installerId, t.name, COUNT(*) AS qty, SUM(i.amount) AS amount
    FROM invoices i
    LEFT JOIN pppoe_users u ON u.id = i.userId
    LEFT JOIN installers t ON t.id = u.installer_id
    WHERE i.createdAt <= ${at} AND ${customerPredicate(scope)} ${status}
    GROUP BY u.installer_id, t.name`;
  return sortGroups(rows.map(row => ({
    installerId: row.installerId, name: row.name ?? INSTALLER_UNSET_LABEL,
    count: Number(row.qty), amount: Number(row.amount),
  })));
}
