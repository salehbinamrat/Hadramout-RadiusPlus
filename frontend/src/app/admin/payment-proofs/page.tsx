'use client';

import { useSession } from 'next-auth/react';
import { UploadImage } from '@/components/UploadImage';
import { useState, useEffect, useCallback, useRef } from 'react';
import { Inbox, Search, Eye, ChevronDown, Loader2, X, Check, AlertCircle } from 'lucide-react';
import { apiAdmin, ApiError } from '@/lib/api';
import { createMonitorRequestGate } from '@/lib/monitor-request-gate';
import { validAdminPaymentProofs } from '@/lib/admin-payment-proof-display';
import { showError, showSuccess } from '@/lib/sweetalert';
import { formatWIB } from '@/lib/timezone';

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
  collector_name: string;
  reviewer: string | null;
  collection_label: string;
  reconciliation_required: boolean;
  collector_username: string;
}

const STEP = 50;

export default function AdminPaymentProofsPage() {
  const { data, status } = useSession();
  if (status !== 'authenticated' || !data?.user?.id) return null;
  const scope = JSON.stringify([data.user.id, data.user.role, data.expires]);
  return <CurrentAccount key={scope} />;
}

function CurrentAccount() {
  const gate = useRef(createMonitorRequestGate()).current;
  const actionLock = useRef(false);
  const [result, setResult] = useState<{ filter: string; proofs: ProofItem[] } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'pending' | 'approved' | 'rejected'>('pending');
  const [search, setSearch] = useState('');
  const [visibleCount, setVisibleCount] = useState(STEP);
  const [viewImage, setViewImage] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [rejectModal, setRejectModal] = useState<ProofItem | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const proofs = result?.filter === filter ? result.proofs : [];
  const error = failure === filter;
  const fetchProofs = useCallback(async (f: string) => {
    const request = gate.begin();
    if (request === null) return;
    setLoading(true);
    setResult(null);
    setFailure(null);
    setViewImage(null);
    try {
      const data = await apiAdmin<{ proofs: ProofItem[] }>(`/api/admin/payment-proofs?filter=${f}`, { cache: 'no-store' });
      if (!gate.current(request)) return;
      if (!validAdminPaymentProofs(data.proofs, f)) throw new Error('Invalid payment proof response');
      setResult({ filter: f, proofs: data.proofs });
    } catch {
      if (gate.current(request)) setFailure(f);
    } finally {
      if (gate.finish(request)) setLoading(false);
    }
  }, [gate]);

  useEffect(() => { void fetchProofs(filter); return () => gate.invalidate(); }, [filter, fetchProofs, gate]);

  const review = async (proof: ProofItem, action: 'approve' | 'reject') => {
    if (actionLock.current || filter !== 'pending' || proof.status !== 'pending' || !proofs.some(p => p.id === proof.id)) return;
    actionLock.current = true;
    setActionLoading(proof.id);
    try {
      const response = await apiAdmin<{ success: boolean; message: string }>(`/api/admin/payment-proofs/${encodeURIComponent(proof.id)}/verify`, {
        method: 'PUT',
        body: JSON.stringify(action === 'reject' ? { action, rejectReason } : { action }),
      });
      if (response?.success !== true) throw new Error('Review outcome unknown');
      showSuccess(response.message);
    } catch (err) {
      showError(err instanceof ApiError && err.status < 500 ? err.message :
        'تعذر تأكيد نتيجة المراجعة. تحقق من الحالة بعد تحديث القائمة قبل إعادة المحاولة.');
    } finally {
      setRejectModal(null);
      setRejectReason('');
      // Reconcile with the server even if the response was lost.
      await fetchProofs(filter);
      actionLock.current = false;
      setActionLoading(null);
    }
  };
  const handleApprove = (proof: ProofItem) => review(proof, 'approve');
  const handleReject = () => { if (rejectModal) void review(rejectModal, 'reject'); };

  const filtered = proofs.filter(p => {
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return (p.fullname || '').toLowerCase().includes(q) ||
      (p.username || '').toLowerCase().includes(q) ||
      (p.phone || '').includes(q) ||
      (p.collector_name || '').toLowerCase().includes(q);
  });
  const visible = filtered.slice(0, visibleCount);

  const fmtRp = (v: number) => `${Number(v || 0).toLocaleString('en-US')} ر.ي`;
  const fmtDate = (d: string) => d ? formatWIB(d, 'dd MMM') : '-';

  return (
    <div dir="rtl" className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-[1.375rem] sm:text-2xl font-bold text-foreground flex items-center gap-3 tracking-tight">
            <span aria-hidden className="ao-gradient-primary hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white shadow-sm sm:inline-flex"><Inbox className="h-5 w-5" /></span> مراجعة إثباتات التحويل
          </h1>
          <p className="text-sm text-muted-foreground mt-1">اعتماد الإيصال يسجّل السداد ويطبّق أثر الفاتورة على الاشتراك. الرفض يحفظ السبب دون تغيير الخدمة.</p>
        </div>
        {filter === 'pending' && proofs.length > 0 && (
          <span className="bg-red-500 text-white rounded-full font-bold px-3 py-1 text-xs">
            {proofs.length} قيد المراجعة
          </span>
        )}
      </div>

      {/* Filter */}
      <div className="flex gap-2 flex-wrap">
        {(['pending', 'approved', 'rejected'] as const).map(s => (
          <button
            key={s}
            disabled={!!actionLoading}
            aria-pressed={filter === s}
            onClick={() => { if (actionLock.current || s === filter) return; gate.invalidate(); setViewImage(null); setRejectModal(null); setFilter(s); setSearch(''); setVisibleCount(STEP); }}
            className={`px-4 py-1.5 text-xs font-medium rounded-lg transition ${
              filter === s
                ? 'bg-primary text-primary-foreground'
                : 'border border-border bg-card text-muted-foreground hover:bg-muted'
            }`}
          >
            {s === 'pending' ? 'قيد المراجعة' : s === 'approved' ? 'مقبول' : 'مرفوض'}
          </button>
        ))}
      </div>

      {/* Search */}
      <div className="relative">
        <Search className="absolute start-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
        <input
          type="text"
          placeholder="بحث بالمشترك أو المحصل..."
          value={search}
          onChange={e => { setSearch(e.target.value); setVisibleCount(STEP); }}
          className="w-full ps-10 pe-10 py-2.5 rounded-lg border border-input bg-background text-foreground text-sm focus:ring-2 focus:ring-emerald-500 focus:border-transparent outline-none"
        />
        {search && (
          <button onClick={() => { setSearch(''); setVisibleCount(STEP); }}
            className="absolute end-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground" aria-label="إغلاق">
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Table */}
      {error ? (
        <div role="alert" className="ao-card p-4 text-sm space-y-2"><p>تعذر تحميل إثباتات التحويل. لا يمكن التأكد من حالة القائمة.</p><button type="button" disabled={!!actionLoading} onClick={() => void fetchProofs(filter)} className="rounded-lg border border-border px-3 py-2">إعادة المحاولة</button></div>
      ) : loading || result?.filter !== filter ? (
        <div className="flex items-center justify-center py-12 text-muted-foreground">
          <Loader2 className="w-6 h-6 animate-spin" />
        </div>
      ) : filtered.length === 0 ? (
        <div className="card p-4 sm:p-8 text-center text-muted-foreground">
          <Inbox className="w-10 h-10 mx-auto mb-3 opacity-20" />
          {search ? `لا توجد نتائج عن "${search}"` : filter === 'pending' ? 'لا توجد إثباتات تحويل قيد المراجعة.' : 'لا توجد إثباتات في هذه الحالة.'}
        </div>
      ) : (
        <>
          <div className="card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="ao-table w-full text-sm">
                <thead>
                  <tr className="border-b border-border bg-muted/50">
                    <th className="text-start p-3 font-semibold text-muted-foreground">المشترك</th>
                    <th className="text-start p-3 font-semibold text-muted-foreground">المحصل</th>
                    <th className="text-start p-3 font-semibold text-muted-foreground">الفاتورة</th>
                    <th className="text-start p-3 font-semibold text-muted-foreground">المبلغ</th>
                    <th className="text-start p-3 font-semibold text-muted-foreground">الحالة</th>
                    <th className="text-start p-3 font-semibold text-muted-foreground">التاريخ</th>
                    <th className="text-center p-3 font-semibold text-muted-foreground">الإجراءات</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map(proof => (
                    <tr key={proof.id} className="border-b border-border last:border-0 hover:bg-muted/30">
                      <td className="p-3">
                        <div className="font-medium text-foreground">{proof.fullname || proof.username}</div>
                        <div className="text-xs text-muted-foreground">{proof.phone || '-'}</div>
                      </td>
                      <td className="p-3">
                        <div className="text-sm text-foreground">{proof.collector_name || '-'}</div>
                        <div className="text-xs text-muted-foreground">@{proof.collector_username}</div>
                      </td>
                      <td className="p-3 text-xs text-muted-foreground">{proof.invoice_number}<div>{proof.collection_label}</div></td>
                      <td className="p-3 font-semibold text-foreground">{fmtRp(proof.amount)}</td>
                      <td className="p-3">
                        {proof.reviewer && <div className="text-xs text-muted-foreground">المراجع · {proof.reviewer}</div>}
                        {proof.reconciliation_required && <div className="text-xs font-medium text-amber-700 dark:text-amber-300">يلزم مطابقة القيد والخدمة يدويًا</div>}
                        {proof.status === 'pending' && (
                          <span className="text-xs px-2 py-0.5 rounded bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400 font-medium">قيد المراجعة</span>
                        )}
                        {proof.status === 'approved' && (
                          <span className="text-xs px-2 py-0.5 rounded bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400 font-medium">مقبول</span>
                        )}
                        {proof.status === 'rejected' && (
                          <div>
                            <span className="text-xs px-2 py-0.5 rounded bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400 font-medium">مرفوض</span>
                            {proof.reject_reason && (
                              <div className="text-xs text-muted-foreground mt-1">{proof.reject_reason}</div>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="p-3 text-xs text-muted-foreground">{fmtDate(proof.submitted_at)}</td>
                      <td className="p-3 text-center">
                        <div className="flex gap-1.5 justify-center">
                          <button
                            disabled={!proof.proof_image}
                            onClick={() => setViewImage(proof.proof_image)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-border rounded-lg hover:bg-muted transition"
                          >
                            <Eye className="w-3.5 h-3.5" /> عرض
                          </button>
                          {proof.status === 'pending' && !proof.reconciliation_required && (
                            <>
                              <button
                                onClick={() => handleApprove(proof)}
                                disabled={!!actionLoading}
                                aria-label="قبول إثبات التحويل"
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs bg-success text-success-foreground hover:bg-success/90 rounded-lg disabled:opacity-50 transition"
                              >
                                {actionLoading === proof.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                              </button>
                              <button
                                onClick={() => { setRejectModal(proof); setRejectReason(''); }}
                                disabled={!!actionLoading}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs bg-red-500 text-white rounded-lg hover:bg-red-600 disabled:opacity-50 transition"
                               aria-label="رفض إثبات التحويل">
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          {visibleCount < filtered.length && (
            <div className="text-center">
              <button
                onClick={() => setVisibleCount(c => c + STEP)}
                className="inline-flex items-center gap-2 px-5 py-2 text-sm border border-border rounded-lg hover:bg-muted transition"
              >
                <ChevronDown className="w-4 h-4" /> عرض {Math.min(STEP, filtered.length - visibleCount)} أخرى
                <span className="text-muted-foreground text-xs">({visibleCount}/{filtered.length})</span>
              </button>
            </div>
          )}
        </>
      )}

      {/* Image Modal */}
      {viewImage && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 dark:bg-black/60 p-4" onClick={() => setViewImage(null)}>
          <div className="relative max-w-[calc(100%-2rem)] sm:max-w-2xl w-full">
            <button onClick={() => setViewImage(null)}
              className="absolute -top-10 end-0 text-white hover:text-gray-300" aria-label="إغلاق">
              <X className="w-6 h-6" />
            </button>
            {/* Receipts may be inline data URLs. Keep them out of the image optimizer. */}
            <UploadImage path={viewImage} alt="إثبات التحويل" className="w-full rounded-lg" />
          </div>
        </div>
      )}

      {/* Reject Modal */}
      {rejectModal && (
        <div className="fixed inset-0 bg-slate-950/45 dark:bg-black/60 z-50 flex items-center justify-center p-4" onClick={() => { if (!actionLock.current) setRejectModal(null); }}>
          <div className="bg-card border border-border rounded-xl p-6 max-w-sm w-full" onClick={e => e.stopPropagation()}>
            <h3 className="text-lg font-bold text-foreground mb-1 flex items-center gap-2">
              <AlertCircle className="w-5 h-5 text-red-500" /> رفض إثبات التحويل
            </h3>
            <p className="text-sm text-muted-foreground mb-4">
              الفاتورة #{rejectModal.invoice_number} - {rejectModal.fullname}
            </p>
            <div className="mb-4">
              <label className="block text-sm font-medium text-foreground mb-2">سبب الرفض</label>
              <textarea
                value={rejectReason}
                maxLength={255}
                required
                onChange={e => setRejectReason(e.target.value)}
                placeholder="مثال: الصورة غير واضحة أو المبلغ غير مطابق..."
                className="w-full px-3 py-2 rounded-lg border border-input bg-background text-foreground text-sm outline-none focus:ring-2 focus:ring-red-500 min-h-[80px]"
              />
            </div>
            <div className="flex gap-2">
              <button
                disabled={!!actionLoading}
                onClick={() => { if (!actionLock.current) setRejectModal(null); }}
                className="flex-1 py-2 rounded-lg border border-border text-sm font-medium hover:bg-muted"
              >
                إلغاء
              </button>
              <button
                onClick={handleReject}
                disabled={!!actionLoading || !rejectReason.trim()}
                className="flex-1 py-2 rounded-lg bg-red-500 text-white text-sm font-medium hover:bg-red-600 disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {actionLoading === rejectModal.id ? <Loader2 className="w-4 h-4 animate-spin" /> : 'رفض الإثبات'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
