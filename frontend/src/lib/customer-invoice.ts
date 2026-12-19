export interface InvoiceActions {
  status: string;
  amount: number;
  manualPaymentStatus: string | null;
  canPayOnline?: boolean;
  canSubmitProof?: boolean;
}

export const isOpenInvoice = (bill: InvoiceActions) =>
  bill.amount > 0 && (bill.status === 'PENDING' || bill.status === 'OVERDUE');

const available = (bill: InvoiceActions) =>
  isOpenInvoice(bill) && bill.manualPaymentStatus?.toLowerCase() !== 'pending';

// Old installations may omit the two hints. A closed bill still fails locally.
export const canPayOnline = (bill: InvoiceActions) => available(bill) && bill.canPayOnline !== false;
export const canSubmitProof = (bill: InvoiceActions) => available(bill) && bill.canSubmitProof !== false;

export function withOldestFirst<T extends InvoiceActions & { id: string }>(rows: T[], oldest?: T | null) {
  return oldest && isOpenInvoice(oldest) ? [oldest, ...rows.filter(row => row.id !== oldest.id)] : rows;
}
