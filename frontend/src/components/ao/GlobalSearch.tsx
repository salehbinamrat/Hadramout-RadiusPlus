'use client';

/**
 * Header search for the admin panel: menu pages (from the sidebar tree the
 * account can see) plus customers and invoices from
 * /api/admin/search (read-only, permission-checked on the server).
 */
import * as React from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { FileText, LayoutGrid, Loader2, Search, User } from 'lucide-react';
import { apiAdmin } from '@/lib/api';
import { cn } from '@/lib/utils';

export interface MenuEntry {
  label: string;
  trail: string;
  href: string;
}

interface SearchResponse {
  success: boolean;
  customers: { id: string; name: string; username: string; customerId: string | null; status: string }[];
  invoices: { id: string; invoiceNumber: string; customerName: string | null; amount: number; status: string }[];
}

interface Result {
  key: string;
  group: string;
  title: string;
  subtitle?: string;
  href: string;
  icon: React.ReactElement<{ className?: string }>;
  tone: string;
}

const invoiceStatusLabels: Record<string, string> = {
  PAID: 'مسدّدة', PENDING: 'غير مسدّدة', OVERDUE: 'متأخرة', CANCELLED: 'ملغاة',
};

const fmtYER = (n: number) => `${Math.round(Number(n) || 0).toLocaleString('en-US')} ر.ي`;

export const GlobalSearch = React.forwardRef<HTMLInputElement, { menu: MenuEntry[]; className?: string; onNavigate?: () => void }>(function GlobalSearch({ menu, className, onNavigate }, ref) {
  const router = useRouter();
  const routerId = useSearchParams().get('routerId') || '';
  const [q, setQ] = React.useState('');
  const [open, setOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [result, setResult] = React.useState<{ query: string; data: SearchResponse | null } | null>(null);
  const [active, setActive] = React.useState(0);
  const boxRef = React.useRef<HTMLDivElement>(null);
  const listId = React.useId();

  const term = q.trim();
  const params = new URLSearchParams({ q: term });
  if (routerId) params.set('routerId', routerId);
  const query = term.length >= 2 ? params.toString() : '';
  // Hide results immediately on input/scope changes. A late response must
  // never replace the choices the operator is currently navigating.
  const data = query && result?.query === query ? result.data : null;
  React.useEffect(() => {
    if (!query || !open) { setLoading(false); setResult(null); return; }
    let current = true;
    setLoading(true);
    const id = setTimeout(() => {
      apiAdmin<SearchResponse>(`/api/admin/search?${query}`)
        .then(d => { if (current) setResult({ query, data: d.success ? d : null }); })
        .catch(() => { if (current) setResult({ query, data: null }); })
        .finally(() => { if (current) setLoading(false); });
    }, 300);
    return () => { current = false; clearTimeout(id); };
  }, [query, open]);

  React.useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!boxRef.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  const results: Result[] = React.useMemo(() => {
    if (!term) return [];
    const needle = term.toLowerCase();
    const out: Result[] = menu
      .filter((m) => m.label.toLowerCase().includes(needle) || m.trail.toLowerCase().includes(needle))
      .slice(0, 5)
      .map((m) => ({ key: `m-${m.href}`, group: 'القوائم', title: m.label, subtitle: m.trail, href: m.href, icon: <LayoutGrid />, tone: 'ao-tone-blue' }));
    for (const c of data?.customers ?? []) out.push({ key: `c-${c.id}`, group: 'المشتركون', title: c.name, subtitle: [c.customerId, c.username].filter(Boolean).join(' · '), href: `/admin/pppoe/users/${c.id}`, icon: <User />, tone: 'ao-tone-emerald' });
    for (const i of data?.invoices ?? []) {
      const filters = new URLSearchParams({ search: i.invoiceNumber, status: i.status });
      if (routerId) filters.set('routerId', routerId);
      out.push({
        key: `i-${i.id}`, group: 'الفواتير', title: i.invoiceNumber,
        subtitle: [invoiceStatusLabels[i.status], i.customerName, fmtYER(i.amount)].filter(Boolean).join(' · '),
        href: `/admin/invoices?${filters}`, icon: <FileText />, tone: 'ao-tone-violet',
      });
    }
    return out;
  }, [term, menu, data, routerId]);

  React.useEffect(() => { setActive(0); }, [term, data]);

  const go = (r: Result) => {
    setOpen(false);
    setQ('');
    onNavigate?.();
    router.push(r.href);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') { setOpen(false); (e.target as HTMLInputElement).blur(); return; }
    if (!results.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => (a + 1) % results.length); }
    if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => (a - 1 + results.length) % results.length); }
    if (e.key === 'Enter') { e.preventDefault(); go(results[active] ?? results[0]); }
  };

  let lastGroup = '';
  return (
    <div ref={boxRef} className={cn('relative', className)}>
      <label className="relative block">
        <span className="sr-only">بحث عن مشترك أو فاتورة أو قائمة</span>
        <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <input
          ref={ref}
          value={q}
          onChange={(e) => { setQ(e.target.value); setOpen(true); }}
          maxLength={64}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          role="combobox"
          aria-expanded={open && !!term}
          aria-controls={open && term ? listId : undefined}
          aria-activedescendant={open && results[active] ? `${listId}-${active}` : undefined}
          aria-autocomplete="list"
          placeholder="بحث عن مشترك أو فاتورة أو قائمة…"
          className="h-11 max-md:min-h-[44px] w-full rounded-xl border border-border bg-card ps-9 pe-14 text-sm text-foreground shadow-[var(--ao-shadow-sm)] outline-none transition-[border-color,box-shadow] hover:border-primary/40 focus:border-primary focus:ring-4 focus:ring-primary/15"
        />
        <span className="pointer-events-none absolute end-2.5 top-1/2 -translate-y-1/2">
          {loading ? <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /> : <kbd className="hidden rounded-md border border-border px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground md:inline-block">Ctrl K</kbd>}
        </span>
      </label>

      {open && term && (
        <div id={listId} role="listbox" className="absolute left-0 right-0 top-full z-50 mt-2 max-h-[min(70vh,28rem)] overflow-y-auto rounded-2xl border border-border bg-popover p-1.5 text-popover-foreground shadow-lg">
          {results.length === 0 ? (
            <p className="px-3 py-6 text-center text-sm text-muted-foreground">
              {term.length < 2 ? 'اكتب حرفين على الأقل…' : loading || result?.query !== query ? 'جارٍ البحث…'
                : !data ? 'تعذّر البحث. حاول مرة أخرى.' : 'لا توجد نتائج'}
            </p>
          ) : (
            results.map((r, i) => {
              const header = r.group !== lastGroup ? r.group : null;
              lastGroup = r.group;
              return (
                <React.Fragment key={r.key}>
                  {header && <p className="px-2.5 pb-1 pt-2 text-xs font-semibold text-muted-foreground">{header}</p>}
                  <button
                    type="button"
                    role="option"
                    id={`${listId}-${i}`}
                    aria-selected={i === active}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => go(r)}
                    className={cn('flex w-full max-md:min-h-[44px] items-center gap-3 rounded-xl px-2.5 py-2 text-start transition-colors', i === active ? 'bg-primary/10' : 'hover:bg-muted')}
                  >
                    <span className={cn('ao-tone-icon flex h-8 w-8 shrink-0 items-center justify-center rounded-lg', r.tone)}>
                      {React.cloneElement(r.icon, { className: 'h-4 w-4' })}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-foreground">{r.title}</span>
                      {r.subtitle && <span className="block truncate text-xs text-muted-foreground">{r.subtitle}</span>}
                    </span>
                  </button>
                </React.Fragment>
              );
            })
          )}
        </div>
      )}
    </div>
  );
});
