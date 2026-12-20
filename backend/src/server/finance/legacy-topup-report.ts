import type { Prisma } from '@prisma/client';
import { legacyTopup } from './topup-request';
import { approvalPrefix, legacyRequestCategory, postedLedgerWhere } from './posted-ledger';

type Reader = Pick<Prisma.TransactionClient, 'transaction'>;
type Status = 'PENDING' | 'FAILED' | 'SUCCESS';
type Pair = { status?: Status; amount?: number; receipts: number; posted: number };
const prefixes = [approvalPrefix, 'INV-' + approvalPrefix, 'TOPUP-' + approvalPrefix];

/** Compare original request amounts with gross approval entries. No wallet
 * inference from a present-day balance, and no attempts to repair old data.
 * Only keep identifiers and numeric aggregates after reading each page. */
export async function legacyTopupReport(db: Reader) {
  const scope: Prisma.transactionWhereInput = {
    type: 'INCOME', OR: [
      { category: { name: legacyRequestCategory } },
      ...prefixes.map(prefix => ({ reference: { startsWith: prefix + 'txn-' } })),
    ],
  };
  const totals = await db.transaction.aggregate({
    where: { AND: [scope, postedLedgerWhere()] }, _sum: { amount: true },
  });
  const requests = { PENDING: 0, FAILED: 0, SUCCESS: 0 };
  const issues: { id: string; reason: string; expected?: number; posted?: number; receipts?: number }[] = [];
  const pairs = new Map<string, Pair>();
  let cursor: string | undefined;
  let originalIncome = 0;
  let approved = 0;
  for (;;) {
    const rows = await db.transaction.findMany({
      where: scope, orderBy: { id: 'asc' }, take: 500,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: { id: true, reference: true, amount: true, notes: true, type: true, createdBy: true,
        createdAt: true, pppoeUserId: true, category: { select: { name: true, type: true } } },
    });
    for (const row of rows) {
      originalIncome += row.amount;
      const request = legacyTopup(row);
      const prefix = prefixes.find(p => row.reference?.startsWith(p + 'txn-'));
      if (!request && (!prefix || row.id.startsWith('txn-'))) {
        issues.push({ id: row.id, reason: 'UNRECOGNIZED' });
        continue;
      }
      const id = request?.id ?? row.reference!.slice(prefix!.length);
      const pair = pairs.get(id) ?? { receipts: 0, posted: 0 };
      if (request) {
        requests[request.status]++;
        pair.status = request.status;
        pair.amount = row.amount;
        if (pair.status === 'SUCCESS') approved += row.amount;
      } else {
        pair.receipts++;
        pair.posted += row.amount;
      }
      pairs.set(id, pair);
    }
    if (rows.length < 500) break;
    cursor = rows[rows.length - 1].id;
  }
  for (const [id, { status, amount, posted, receipts }] of pairs) {
    const expected = status === 'SUCCESS' ? amount : 0;
    const reason = !status ? 'ORPHAN_RECEIPT'
      : receipts > 1 ? 'DUPLICATE_RECEIPT'
      : status === 'SUCCESS' && !receipts ? 'MISSING_RECEIPT'
      : status !== 'SUCCESS' && receipts ? 'UNEXPECTED_RECEIPT'
      : posted !== expected ? 'AMOUNT_MISMATCH' : null;
    if (reason) issues.push({ id, reason, expected, posted, receipts });
  }
  const postedIncome = totals._sum.amount ?? 0;
  const excludedIncome = originalIncome - postedIncome;
  const difference = postedIncome - approved;
  if (![originalIncome, postedIncome, approved, excludedIncome, difference].every(Number.isSafeInteger)) {
    throw Error('Unsafe total');
  }
  return { requests, originalIncome, postedIncome, excludedIncome, approved, difference, issues };
}
