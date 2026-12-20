/** Bind both confirmation and reversal to the exact subset reviewed. */
export function confirmationBody(rows: readonly { id: string; amount: number }[], confirm: boolean) {
  const invoiceIds = rows.map(row => row.id);
  const expectedAmount = rows.reduce((sum, row) => sum + row.amount, 0);
  if (!rows.length || new Set(invoiceIds).size !== rows.length ||
      !Number.isSafeInteger(expectedAmount) || rows.some(row => !row.id || !Number.isSafeInteger(row.amount))) {
    throw new Error('تعذر التحقق من الفواتير المحددة. حدّث القائمة.');
  }
  return { invoiceIds, confirm, expectedCount: rows.length, expectedAmount };
}
