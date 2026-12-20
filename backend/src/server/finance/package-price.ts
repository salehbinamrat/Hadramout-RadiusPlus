// YER and profile percentages are integers in the database. Keep the base
// price for historical subscription snapshots, and round the tax only once.
export function packagePrice(profile: { price: number; ppnActive: boolean; ppnRate: number }) {
  const baseAmount = profile.price;
  const taxRate = profile.ppnActive ? profile.ppnRate : 0;
  if (!Number.isSafeInteger(baseAmount) || baseAmount < 1 || baseAmount > 2147483647 ||
      !Number.isInteger(taxRate) || taxRate < 0 || taxRate > 100) return null;
  const taxAmount = Math.round(baseAmount * taxRate / 100);
  const amount = baseAmount + taxAmount;
  if (amount > 2147483647) return null;
  return { baseAmount, taxRate, taxAmount, amount };
}

// Older editors send the percentage as a string and null when tax is off.
export function profileTaxRate(value: unknown): number | null {
  if (value == null) return 11;
  const rate = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : value;
  return typeof rate === 'number' && Number.isInteger(rate) && rate >= 0 && rate <= 100 ? rate : null;
}
