import { useQuery } from '@tanstack/react-query';
import { apiAdmin } from '@/lib/api';

interface Invoice {
  id: string;
  invoiceNumber: string;
  amount: number;
  status: string;
  dueDate: string;
  createdAt: string;
  paidAt: string | null;
  paymentLink: string | null;
  paymentToken: string | null;
}

interface SubscriberBilling {
  total: number;
  invoices: Invoice[];
  unpaidCount: number;
  unpaidAmount: number;
  oldestUnpaid: Invoice | null;
}

export async function readSubscriberBilling(userId: string, signal?: AbortSignal) {
  const bill = await apiAdmin<SubscriberBilling>(`/api/pppoe/users/${encodeURIComponent(userId)}/billing`, { signal, cache: 'no-store' });
  if (!Array.isArray(bill.invoices) || !Number.isSafeInteger(bill.total) || bill.total < bill.invoices.length ||
      !Number.isSafeInteger(bill.unpaidCount) || bill.unpaidCount < 0 || bill.unpaidCount > bill.total ||
      !Number.isSafeInteger(bill.unpaidAmount) || (bill.unpaidCount > 0) !== !!bill.oldestUnpaid?.id) {
    throw new Error('تعذّر التحقّق من رصيد المشترك.');
  }
  return bill;
}

export function useSubscriberBilling(userId: string, enabled: boolean, cacheScope?: string) {
  return useQuery({
    queryKey: ['/api/pppoe/users', userId, 'billing', cacheScope],
    queryFn: ({ signal }) => readSubscriberBilling(userId, signal),
    enabled: enabled && !!userId, retry: false, gcTime: 0, staleTime: 0,
  });
}
