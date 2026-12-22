/** IDs referenced by activation and agent settlement, including on existing installs. */
export const voucherCategories = [
  { id: 'cat-income-hotspot', type: 'INCOME', name: 'مدفوعات الهوتسبوت' },
  { id: 'cat-expense-komisi', type: 'EXPENSE', name: 'عمولات الوكلاء' },
] as const;

type Category = { id: string; type: string; name: string; isActive: boolean };
export const voucherCategoryFilter = {
  OR: [{ id: { in: voucherCategories.map(c => c.id) } }, { name: { in: voucherCategories.map(c => c.name) } }],
};
export function categoryHealth(rows: Category[]) {
  return voucherCategories.map(c => {
    const row = rows.find(r => r.id === c.id);
    const state = row ? (row.type === c.type && row.isActive ? 'ready' : 'conflict')
      : rows.some(r => r.name === c.name) ? 'conflict' : 'missing';
    return { ...c, state };
  });
}
