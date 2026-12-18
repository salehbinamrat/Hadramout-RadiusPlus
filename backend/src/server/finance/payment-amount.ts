/** Gateway amounts must be exact whole YER. Reject truncated decimals, coercion and overflow. */
export function parsePaymentAmount(raw: unknown): number | undefined {
  if (typeof raw !== 'string' && typeof raw !== 'number') return undefined;
  if (!/^\d{1,10}(?:\.0{1,2})?$/.test(String(raw))) return undefined;
  const amount = Number(raw);
  return Number.isSafeInteger(amount) && amount > 0 && amount <= 2147483647 ? amount : undefined;
}
