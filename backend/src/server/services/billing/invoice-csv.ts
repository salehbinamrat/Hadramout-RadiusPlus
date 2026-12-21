import type { Prisma } from '@prisma/client';
import { prisma } from '@/server/db/client';
import { issuedPackageName } from '@/server/finance/invoice-profile';
import { installerLabel } from '@/server/services/installer.service';
import { formatDateExport } from '@/lib/utils/export';

export const invoiceReportFields = {
  id: true, invoiceNumber: true, customerName: true, customerPhone: true, customerUsername: true,
  invoiceType: true, issuedProfileName: true, additionalFees: true,
  status: true, amount: true, dueDate: true, paidAt: true, createdAt: true,
  user: { select: { name: true, phone: true, email: true, username: true, installer: { select: { name: true } } } },
} as const;

export const invoiceState = (state: string) => ({
  PAID: 'مدفوعة', PENDING: 'معلّقة', OVERDUE: 'متأخرة', CANCELLED: 'ملغاة',
}[state] ?? 'غير معروفة');

function cell(value: string | number) {
  if (typeof value === 'number') return String(value);
  const text = /^[\s\u0000-\u001f]*[=+@-]/.test(value) ? "'" + value : value;
  return '"' + text.replaceAll('"', '""') + '"';
}

// Recheck membership and totals in the same read transaction as each part.
// The next request reauthorizes the operator. No files or jobs are persisted.
export async function invoiceCsvPart(where: Prisma.invoiceWhereInput, scope: Prisma.invoiceWhereInput,
  snapshot: Date, after: string | null) {
  return prisma.$transaction(async tx => {
    const anchor = after ? await tx.invoice.findFirst({
      where: { AND: [where, { id: after }] }, select: { id: true, createdAt: true },
    }) : null;
    if (after && (!anchor || await tx.invoice.findFirst({
      where: { AND: [scope, { createdAt: { lte: snapshot }, updatedAt: { gt: snapshot } }] }, select: { id: true },
    }))) return null;
    const totals = await tx.invoice.aggregate({ where, _count: true, _sum: { amount: true } });
    const rows = await tx.invoice.findMany({
      where: anchor ? { AND: [where, { OR: [
        { createdAt: { lt: anchor.createdAt } },
        { createdAt: anchor.createdAt, id: { gt: anchor.id } },
      ] }] } : where,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      select: invoiceReportFields, take: 501,
    });
    const more = rows.length > 500;
    if (more) rows.pop();
    const lines = after ? [] : ['رقم الفاتورة,المشترك,الهاتف,اسم المستخدم,الباقة,فنّي التركيب,المبلغ,الحالة,الاستحقاق,السداد,الإنشاء'];
    let amount = 0;
    for (const row of rows) {
      lines.push([row.invoiceNumber, row.customerName || row.user?.name || 'محذوف',
        row.customerPhone || row.user?.phone || '', row.customerUsername || row.user?.username || '',
        issuedPackageName(row), installerLabel(row.user?.installer), row.amount, invoiceState(row.status),
        formatDateExport(row.dueDate), row.paidAt ? formatDateExport(row.paidAt) : '',
        formatDateExport(row.createdAt)].map(cell).join(','));
      amount += row.amount;
    }
    return {
      snapshot: snapshot.toISOString(), total: totals._count, totalAmount: totals._sum.amount ?? 0,
      count: rows.length, amount, next: more ? rows.at(-1)!.id : null, csv: lines.join('\r\n') + '\r\n',
    };
  }, { isolationLevel: 'RepeatableRead', timeout: 15000 });
}
