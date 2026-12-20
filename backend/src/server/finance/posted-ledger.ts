import type { Prisma } from '@prisma/client';

export const legacyRequestCategory = 'DEPOSIT_REQUEST';
export const approvalPrefix = 'TOPUP-APPROVED-';

// The old customer route wrote a request as INCOME and the old approval
// wrote a second, genuine receipt in the very same category. Keep the
// receipt, including on installations that still have both records.
export function postedLedgerWhere(): Prisma.transactionWhereInput {
  return {
    OR: [
      { category: { name: { not: legacyRequestCategory } } },
      { reference: { startsWith: approvalPrefix }, NOT: { id: { startsWith: 'txn-' } } },
    ],
  };
}

export function reservedCategory(name: unknown) {
  return typeof name === 'string' && name.trim().toUpperCase() === legacyRequestCategory;
}
