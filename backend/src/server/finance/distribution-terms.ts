// Convert the percentage text once. All subsequent maths use integer
// hundredths of a percent and whole Yemeni rials, including in snapshots.
export function profileTerms(sellingPrice: unknown, percent: unknown) {
  if (!['number','string'].includes(typeof sellingPrice) || !/^\d+$/.test(String(sellingPrice)) ||
      Number(sellingPrice) > 2147483647 || !['number','string'].includes(typeof percent) ||
      !/^\d{1,3}(\.\d{1,2})?$/.test(String(percent))) return null;
  const [whole,fraction=''] = String(percent).split('.');
  const commissionBps = Number(whole)*100 + Number(fraction.padEnd(2,'0'));
  if (commissionBps > 10000) return null;
  const price = Number(sellingPrice);
  const resellerFee = share(price, commissionBps);
  return { sellingPrice:price, commissionBps, resellerFee, costPrice:price-resellerFee };
}

function share(base: number, bps: number) {
  if (!Number.isInteger(bps) || bps < 0 || bps > 10000) throw new RangeError('Invalid commission');
  return Math.floor(base * bps / 10000);
}

// A parent passes on a share of its own allocation only. Rounding down at
// each level leaves every residual rial with the payer.
type Beneficiary = { id: string; parentShareBps: number };
type Account = Beneficiary & {
  parentAgent: (Beneficiary & {parentAgent: Beneficiary | null}) | null;
};

export function allocateCommission(account: Account, pool: number) {
  const parent = account.parentAgent;
  const principal = parent?.parentAgent;
  const upstream = parent ? share(pool, account.parentShareBps) : 0;
  const root = principal && parent ? share(upstream, parent.parentShareBps) : 0;
  return { own: pool - upstream, parent: upstream - root, principal: root };
}
