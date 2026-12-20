// Integer rials. A parent passes on a share of its own allocation only.
// Rounding down at each level leaves every residual rial with the payer.
type Beneficiary = { id: string; parentShareBps: number };
type Account = Beneficiary & {
  commissionBps: number | null;
  parentAgent: (Beneficiary & {parentAgent: Beneficiary | null}) | null;
};

export function allocateCommission(account: Account, price: number, fixed: number) {
  const parent = account.parentAgent;
  const principal = parent?.parentAgent;
  const share = (base: number, bps: number) => {
    if (!Number.isInteger(bps) || bps < 0 || bps > 10000) throw new RangeError('Invalid commission');
    return Math.floor(base * bps / 10000);
  };
  const pool = account.commissionBps === null ? fixed : share(price, account.commissionBps);
  const upstream = parent ? share(pool, account.parentShareBps) : 0;
  const root = principal && parent ? share(upstream, parent.parentShareBps) : 0;
  return {
    pool,
    own: pool - upstream,
    parent: upstream - root,
    principal: root,
  };
}
