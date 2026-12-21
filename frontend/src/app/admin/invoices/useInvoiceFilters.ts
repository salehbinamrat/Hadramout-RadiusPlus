'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';

type FilterChange = Partial<Record<'due' | 'status' | 'search' | 'month' | 'installerId' | 'limit' | 'page', string>>;

// Next's native history integration updates useSearchParams without fetching an
// RSC payload for each keystroke. Keep explicit changes in the Back stack.
function changeFilters(change: FilterChange, replace = false) {
  const url = new URL(window.location.href);
  const before = url.href;
  const params = url.searchParams;
  if (!change.page) params.delete('page');
  for (const [key, value] of Object.entries(change)) {
    if (value) params.set(key, value);
    else params.delete(key);
  }
  if (url.href === before) return;
  if (replace) window.history.replaceState(null, '', url);
  else window.history.pushState(null, '', url);
}

export function useInvoiceFilters() {
  const params = useSearchParams();
  const query = params.toString();
  const debouncedSearch = params.get('search') ?? '';
  const dueFilter = params.get('due');
  const due = dueFilter === 'next7' || dueFilter === 'past' ? dueFilter : '';
  const status = params.get('status')?.toUpperCase();
  // Older links carry a number alone. Search all tabs in that case, while
  // keeping the original unpaid default for a plain visit to /admin/invoices.
  const invoiceStatus = status === 'PAID' || status === 'CANCELLED' || status === 'OVERDUE' ? status
    : status === 'PENDING' || status === 'UNPAID' ? 'PENDING'
    : status === 'ALL' || debouncedSearch ? 'all' : 'PENDING';
  const activeTab = invoiceStatus === 'PAID' ? 'paid'
    : invoiceStatus === 'PENDING' || invoiceStatus === 'OVERDUE' ? 'unpaid' : 'all';
  const month = params.get('month') || '';
  const invoiceMonth = /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : '';
  const page = Number(params.get('page'));
  const currentPage = Number.isSafeInteger(page) && page > 0 ? page : 1;
  const limit = Number(params.get('limit'));
  const pageSize = [25, 50, 100].includes(limit) ? limit : 50;
  const filterInstaller = params.get('installerId') || '';
  const routerId = params.get('routerId') || '';

  // Only the in-progress text is local. Route changes (even another result
  // on this very page) immediately select the new URL's search and status.
  const [draft, setDraft] = useState<{ query: string; value: string } | null>(null);
  const searchQuery = draft?.query === query ? draft.value : debouncedSearch;
  useEffect(() => {
    if (!draft) return;
    if (draft.query !== query) { setDraft(null); return; }
    const timer = setTimeout(() => {
      if (new URLSearchParams(window.location.search).toString() === query) {
        changeFilters({ search: draft.value, status: invoiceStatus }, true);
      }
      setDraft(null);
    }, 300);
    return () => clearTimeout(timer);
  }, [query, draft, invoiceStatus]);

  const update = (change: FilterChange) => {
    changeFilters({ search: searchQuery, status: invoiceStatus, ...change });
  };
  return {
    query, due, invoiceStatus, activeTab, routerId, invoiceMonth, currentPage, pageSize, filterInstaller,
    searchQuery, debouncedSearch,
    setSearchQuery: (value: string) => setDraft({ query, value }),
    setActiveTab: (tab: string) => update({ due: '', status: tab === 'paid' ? 'PAID' : tab === 'unpaid' ? 'PENDING' : 'all' }),
    setInvoiceMonth: (value: string) => update({ month: value }),
    setFilterInstaller: (value: string) => update({ installerId: value }),
    setCurrentPage: (value: number) => update({ page: value === 1 ? '' : String(value) }),
    setPageSize: (value: number) => update({ limit: String(value) }),
  };
}
