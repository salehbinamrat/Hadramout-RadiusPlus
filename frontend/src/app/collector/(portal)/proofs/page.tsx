'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { Inbox, Search, Eye, X } from 'lucide-react';
import { apiAdmin } from '@/lib/api';
import { createMonitorRequestGate } from '@/lib/monitor-request-gate';
import { validCollectorProofs, proofStatusDisplay } from '@/lib/collector-history-display';
import { formatWIB } from '@/lib/timezone';
import { PageHeader, StatusPill, LoadingState, ErrorState, EmptyState, chipClass, ui, fmtRp } from '@/components/collector/ui';
import { cn } from '@/lib/utils';

interface ProofItem {
  id: string;
  invoice_id: string;
  invoice_number: string;
  amount: number;
  status: string;
  reject_reason: string | null;
  reviewed_at: string | null;
  proof_image: string;
  submitted_at: string;
  fullname: string;
  username: string;
  phone: string;
  customerId: string;
  profileName: string;
  profilePrice: number;
  areaName: string;
  address: string;
  is_my_upload: boolean;
}

const STEP = 50;
const fmtDate = (d: string) => d ? formatWIB(d, 'dd MMM yyyy HH:mm') : '-';

const FILTERS = [
  { key: 'pending', label: 'قيد المراجعة' },
  { key: 'approved', label: 'مقبول' },
  { key: 'rejected', label: 'مرفوض' },
] as const;

export default function CollectorProofsPage() {
  const gate = useRef(createMonitorRequestGate()).current;
  const [result, setResult] = useState<{ filter: string; rows: ProofItem[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<{ filter: string; message: string } | null>(null);
  const [filter, setFilter] = useState<'pending' | 'approved' | 'rejected'>('pending');
  const [search, setSearch] = useState('');
  const [visibleCount, setVisibleCount] = useState(STEP);
  const [viewImage, setViewImage] = useState<string | null>(null);

  const fetchProofs = useCallback(async () => {
    const request = gate.begin();
    if (request === null) return;
    setLoading(true);
    setFailure(null);
    setResult(null);
    setViewImage(null);
    try {
      const data = await apiAdmin<{ proofs: ProofItem[] }>(`/api/collector/proofs?filter=${filter}`, { cache: 'no-store' });
      if (!gate.current(request)) return;
      if (!validCollectorProofs(data.proofs, filter)) throw new Error('Invalid payment proofs');
      setResult({ filter, rows: data.proofs });
    } catch {
      if (!gate.current(request)) return;
      setFailure({ filter, message: 'تعذر تحميل إثباتات التحويل.' });
    } finally {
      if (gate.finish(request)) setLoading(false);
    }
  }, [filter, gate]);

  useEffect(() => { void fetchProofs(); return () => gate.invalidate(); }, [fetchProofs, gate]);

  const proofs = result?.filter === filter ? result.rows : [];
  const error = failure?.filter === filter ? failure.message : null;

  useEffect(() => {
    if (!viewImage) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setViewImage(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [viewImage]);

  const filtered = proofs.filter((p) => {
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return (p.fullname || '').toLowerCase().includes(q) ||
      (p.username || '').toLowerCase().includes(q) ||
      (p.phone || '').includes(q);
  });
  const visible = filtered.slice(0, visibleCount);

  return (
    <div dir="rtl">
      <PageHeader title="إثباتات التحويل" description="إثباتات تحويل المشتركين ضمن نطاق عملك وحالة مراجعتها من الإدارة" />

      <div className="flex flex-col lg:flex-row-reverse lg:items-center lg:justify-end gap-3 mb-4">
      <div className="flex flex-wrap gap-2" role="group" aria-label="تصفية حسب الحالة">
        {FILTERS.map((f) => (
          <button key={f.key} type="button" aria-pressed={filter === f.key} onClick={() => { if (filter !== f.key) { gate.invalidate(); setViewImage(null); setFilter(f.key); setVisibleCount(STEP); } }} className={chipClass(filter === f.key)}>
            {f.label}
          </button>
        ))}
      </div>

      <div className="relative lg:w-96">
        <Search className="absolute start-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
        <input
          type="search"
          value={search}
          onChange={(e) => { setSearch(e.target.value); setVisibleCount(STEP); }}
          className={cn(ui.input, 'ps-9')}
          placeholder="ابحث بالاسم أو اسم المستخدم أو الهاتف"
          aria-label="البحث في إثباتات التحويل"
        />
      </div>
      </div>

      {loading || (!error && result?.filter !== filter) ? (
        <LoadingState label="جارٍ تحميل إثباتات التحويل..." />
      ) : error ? (
        <ErrorState message={error} onRetry={fetchProofs} />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Inbox className="w-5 h-5" />}
          title={search ? 'لا توجد نتائج مطابقة' : filter === 'pending' ? 'لا توجد إثباتات قيد المراجعة' : 'لا توجد إثباتات في هذه الحالة'}
          hint={search ? 'غيّر عبارة البحث.' : undefined}
        />
      ) : (
        <>
          <ul className="grid gap-2 lg:grid-cols-2 2xl:grid-cols-3 lg:gap-3">
            {visible.map((p) => (
              <li key={p.id} className={cn(ui.card, 'p-4 flex flex-col')}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold text-foreground truncate">{p.fullname || p.username}</p>
                    <p className="text-xs text-muted-foreground truncate">
                      {[p.customerId || p.username, p.profileName, p.areaName].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                  <StatusPill tone={proofStatusDisplay(p.status).tone}>{proofStatusDisplay(p.status).label}</StatusPill>
                </div>
                <div className="mt-auto pt-3 flex items-end justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-foreground">{fmtRp(p.amount)}</p>
                    <p className="text-xs text-muted-foreground">#{p.invoice_number} · أرسل في {fmtDate(p.submitted_at)}</p>
                    {p.is_my_upload && <p className="text-xs text-muted-foreground">تم الرفع بواسطتك</p>}
                  </div>
                  <button type="button" onClick={() => setViewImage(p.proof_image)} className={cn(ui.btnSecondary, 'h-[40px] shrink-0')}>
                    <Eye className="w-4 h-4" /> عرض الإثبات
                  </button>
                </div>
                {p.status === 'rejected' && p.reject_reason && (
                  <p className="mt-3 pt-3 border-t border-border text-sm text-red-700 dark:text-red-400">سبب الرفض: {p.reject_reason}</p>
                )}
              </li>
            ))}
          </ul>
          {visibleCount < filtered.length && (
            <button type="button" onClick={() => setVisibleCount((c) => c + STEP)} className={cn(ui.btnSecondary, 'mt-4 w-full')}>
              عرض {Math.min(STEP, filtered.length - visibleCount)} أخرى ({visibleCount} من {filtered.length})
            </button>
          )}
        </>
      )}

      {viewImage && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="إثبات التحويل">
          <button type="button" aria-label="إغلاق" className="absolute inset-0 bg-black/80" onClick={() => setViewImage(null)} />
          <div className="relative w-full max-w-2xl">
            <button type="button" onClick={() => setViewImage(null)} aria-label="إغلاق" className="absolute -top-12 end-0 h-[40px] pointer-coarse:h-[44px] w-[40px] pointer-coarse:w-[44px] flex items-center justify-center rounded-xl text-white hover:bg-white/10">
              <X className="w-6 h-6" />
            </button>
            {/* eslint-disable-next-line @next/next/no-img-element -- proof is a data URL or upload path of any size */}
            <img src={viewImage} alt="إثبات التحويل" className="w-full max-h-[80dvh] object-contain rounded-xl bg-black" />
          </div>
        </div>
      )}
    </div>
  );
}
