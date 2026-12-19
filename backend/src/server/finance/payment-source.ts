/** A payment row exists for every channel, not just online checkouts. */
export function invoicePaymentSource(invoice: {
  status: string; paymentMethod: string | null; paidById: string | null;
  payments: { method: string }[]; manualPayments: { status: string }[];
}) {
  if (invoice.status !== 'PAID') return null;
  const method = invoice.payments[0]?.method.toLowerCase();
  if (method === 'collector_cash' || method === 'collector_transfer') return method;
  if (method === 'manual_transfer') return 'manual';
  if (method === 'wallet' || method === 'balance' || invoice.paymentMethod === 'wallet') return 'wallet';
  if (invoice.paidById && invoice.paymentMethod === 'transfer') return 'collector_transfer';
  if (method === 'cash' || invoice.paymentMethod === 'cash') return invoice.paidById ? 'collector_cash' : 'cash';
  if (invoice.paymentMethod === 'gateway') return 'gateway';
  if (invoice.manualPayments[0]?.status === 'APPROVED') return 'manual';
  return method && method !== 'admin' && method !== 'discount' ? 'gateway' : 'admin';
}
