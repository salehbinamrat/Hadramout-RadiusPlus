import type { Prisma } from '@prisma/client';

// No online adapter in this release is approved for customer checkout in
// Yemen. The transfer directory is for matching receipts, not checkout.
// A legacy active DB row or QR setting cannot by itself enable an adapter.
const approvedAdapters: readonly string[] = [];

export function supportsCustomerCheckout(provider: unknown) {
  return typeof provider === 'string' && approvedAdapters.includes(provider);
}

export async function customerGateways(db: Pick<Prisma.TransactionClient, 'paymentGateway'>) {
  if (!approvedAdapters.length) return [];
  const rows = await db.paymentGateway.findMany({
    where: { isActive: true, provider: { in: [...approvedAdapters] } },
    select: { id: true, name: true, provider: true, isActive: true },
    orderBy: { name: 'asc' },
  });
  return rows.filter(g => supportsCustomerCheckout(g.provider));
}
