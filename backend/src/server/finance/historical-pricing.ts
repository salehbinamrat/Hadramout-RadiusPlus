import type { Prisma, PrismaClient } from '@prisma/client';

/** Only prices agreed at issuance can be used in financial history.
 * A NULL is unknown, a stored zero is an actual price. Keep known components
 * of partial snapshots and count records requiring reconciliation. */
export type VoucherPriceSource = 'historical_snapshot' | 'unestablished';

export interface ProfilePricingSource {
  costPrice?: number | null;
  sellingPrice?: number | null;
  resellerFee?: number | null;
}

export interface VoucherPriceSnapshot {
  snapshotCostPrice: number;
  snapshotSellingPrice: number;
  snapshotResellerFee: number;
}

export interface VoucherWithPricing {
  snapshotCostPrice?: number | null;
  snapshotSellingPrice?: number | null;
  snapshotResellerFee?: number | null;
  profile?: ProfilePricingSource | null;
}

export interface ResolvedVoucherPricing {
  costPrice: number | null;
  sellingPrice: number | null;
  resellerFee: number | null;
  isHistoricalSnapshot: boolean;
  priceSource: VoucherPriceSource;
  isPriceUnestablished: boolean;
}

export interface VoucherFinancialSummary {
  count: number;
  totalSellingPrice: number;
  totalCostPrice: number;
  totalResellerFee: number;
  historicalSnapshotCount: number;
  legacyFallbackCount: number;
  unestablishedCount: number;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function toSafeInt(value: number | null | undefined, fallback = 0): number {
  if (!isFiniteNumber(value)) return fallback;
  return Math.max(0, Math.round(value));
}

/**
 * Captures an immutable price snapshot from a hotspot profile at creation/sale time.
 */
export function snapshotVoucherPrices(profile: ProfilePricingSource): VoucherPriceSnapshot {
  const costPrice = toSafeInt(profile.costPrice, 0);
  const resellerFee = toSafeInt(profile.resellerFee, 0);
  const sellingPrice = isFiniteNumber(profile.sellingPrice)
    ? Math.max(0, Math.round(profile.sellingPrice))
    : costPrice + resellerFee;

  return {
    snapshotCostPrice: costPrice,
    snapshotSellingPrice: sellingPrice,
    snapshotResellerFee: resellerFee,
  };
}

function recorded(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function resolveVoucherPricing(voucher: VoucherWithPricing): ResolvedVoucherPricing {
  const costPrice = recorded(voucher.snapshotCostPrice);
  const sellingPrice = recorded(voucher.snapshotSellingPrice);
  const resellerFee = recorded(voucher.snapshotResellerFee);
  const complete = costPrice !== null && sellingPrice !== null && resellerFee !== null;
  return {
    costPrice, sellingPrice, resellerFee,
    isHistoricalSnapshot: complete,
    priceSource: complete ? 'historical_snapshot' : 'unestablished',
    isPriceUnestablished: !complete,
  };
}

export function summarizeVoucherFinancials(vouchers: readonly VoucherWithPricing[]): VoucherFinancialSummary {
  const summary: VoucherFinancialSummary = {
    count: vouchers.length, totalSellingPrice: 0, totalCostPrice: 0, totalResellerFee: 0,
    historicalSnapshotCount: 0, legacyFallbackCount: 0, unestablishedCount: 0,
  };
  for (const v of vouchers) {
    const price = resolveVoucherPricing(v);
    if (price.sellingPrice !== null) summary.totalSellingPrice += price.sellingPrice;
    if (price.costPrice !== null) summary.totalCostPrice += price.costPrice;
    if (price.resellerFee !== null) summary.totalResellerFee += price.resellerFee;
    if (price.isPriceUnestablished) summary.unestablishedCount++;
    else summary.historicalSnapshotCount++;
  }
  return summary;
}

export function resolveSubscriptionMonthlyPrice(record: {
  snapshotMonthlyPrice?: number | null;
  profile?: { price?: number | null } | null;
}): number | null {
  return recorded(record.snapshotMonthlyPrice);
}

export const incompleteSnapshot: Prisma.hotspotVoucherWhereInput = {
  OR: [{ snapshotSellingPrice: null }, { snapshotCostPrice: null }, { snapshotResellerFee: null }],
};

function voucherRevenueReads(
  db: Pick<PrismaClient, 'hotspotVoucher'>,
  where: Prisma.hotspotVoucherWhereInput,
) {
  return [
    db.hotspotVoucher.aggregate({
      where,
      _count: { _all: true, snapshotSellingPrice: true, snapshotCostPrice: true, snapshotResellerFee: true },
      _sum: { snapshotSellingPrice: true, snapshotCostPrice: true, snapshotResellerFee: true },
    }),
    db.hotspotVoucher.count({ where: { AND: [where, incompleteSnapshot] } }),
  ] as const;
}

export async function aggregateVoucherRevenueFromDb(
  db: Pick<PrismaClient, 'hotspotVoucher' | '$transaction'>,
  where: Prisma.hotspotVoucherWhereInput,
): Promise<VoucherFinancialSummary> {
  // Both reads must see the same committed set. Concurrent sales and price
  // reconciliation must never make the incomplete count exceed the row count.
  const [totals, unestablishedCount] = await db.$transaction(
    [...voucherRevenueReads(db, where)], { isolationLevel: 'RepeatableRead' },
  );
  return revenueSummary(totals, unestablishedCount);
}

/** Use the caller's RepeatableRead transaction so every period and its
 * voucher details agree. COUNT(column) includes recorded zeroes but skips NULL. */
export async function aggregateVoucherRevenueFromDbWithGaps(
  tx: Prisma.TransactionClient,
  where: Prisma.hotspotVoucherWhereInput,
) {
  const [totals, unestablishedCount] = await Promise.all(voucherRevenueReads(tx, where));
  return {
    summary: revenueSummary(totals, unestablishedCount),
    missingSalePrices: totals._count._all - totals._count.snapshotSellingPrice,
    missingFees: totals._count._all - totals._count.snapshotResellerFee,
    missingCosts: totals._count._all - totals._count.snapshotCostPrice,
  };
}

function revenueSummary(
  totals: Awaited<ReturnType<typeof voucherRevenueReads>[0]>,
  unestablishedCount: number,
): VoucherFinancialSummary {
  return {
    count: totals._count._all,
    totalSellingPrice: totals._sum.snapshotSellingPrice ?? 0,
    totalCostPrice: totals._sum.snapshotCostPrice ?? 0,
    totalResellerFee: totals._sum.snapshotResellerFee ?? 0,
    historicalSnapshotCount: totals._count._all - unestablishedCount,
    legacyFallbackCount: 0,
    unestablishedCount,
  };
}
