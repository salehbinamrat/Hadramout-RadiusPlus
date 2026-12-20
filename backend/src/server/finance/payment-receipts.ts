import { Prisma } from '@prisma/client';

const COMPLETED = ['completed', 'paid', 'success'];
// A top-up is an external receipt. Spending that balance later is not
// a second collection, and discounts do not bring in money.
const INTERNAL = ['wallet', 'balance', 'discount', 'collector_discount'];

// The queries in dashboard-financials and laporan both alias payments as p
// and invoices as i. A legacy settlement can carry its method on either.
export const completedPayment = Prisma.sql`p.status IN (${Prisma.join(COMPLETED)})`;
// Some older wallet settlements were stored as cash on the payment row.
export const settlementMethod = Prisma.sql`CASE
  WHEN p.method IN (${Prisma.join(INTERNAL)}) THEN p.method
  WHEN i.paymentMethod IN (${Prisma.join(INTERNAL)}) THEN i.paymentMethod
  ELSE p.method END`;
export const externalReceipt = Prisma.sql`${completedPayment}
  AND p.method NOT IN (${Prisma.join(INTERNAL)})
  AND (i.paymentMethod IS NULL OR i.paymentMethod NOT IN (${Prisma.join(INTERNAL)}))`;

export function receiptWhere(start: Date, end: Date, user: Prisma.pppoeUserWhereInput): Prisma.paymentWhereInput {
  return {
    paidAt: { gte: start, lt: end }, status: { in: COMPLETED }, method: { notIn: INTERNAL },
    invoice: {
      ...(Object.keys(user).length ? { user } : {}),
      OR: [{ paymentMethod: null }, { paymentMethod: { notIn: INTERNAL } }],
    },
  };
}
