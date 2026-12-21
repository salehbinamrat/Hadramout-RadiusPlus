'use client';

import { useEffect, useRef, useState } from 'react';
import { apiAdmin } from '@/lib/api';

type Part = {
  total: number; totalAmount: number; snapshot: string; next: string | null;
  count: number; amount: number; csv: string;
};

const empty = () => ({ chunks: [] as Blob[], count: 0, amount: 0, previous: undefined as Part | undefined });

/** Mount with a key derived from every filter. No customer data in browser storage. */
export function InvoiceCsvDownload({ query }: { query: string }) {
  const progress = useRef(empty());
  const active = useRef<AbortController | null>(null);
  const [resume, setResume] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => () => { active.current?.abort(); progress.current = empty(); }, []);

  function cancel() {
    active.current?.abort();
    active.current = null;
    progress.current = empty();
    setResume(false);
    setBusy(false);
    setMessage('');
  }

  async function start() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    const state = progress.current;
    setResume(false);
    setBusy(true);
    setMessage('جارٍ إعداد التقرير');
    try {
      for (;;) {
        const params = new URLSearchParams(query);
        const previous = state.previous;
        if (previous?.next) {
          params.set('after', previous.next);
          params.set('snapshot', previous.snapshot);
        }
        const part: Part = await apiAdmin<Part>('/api/invoices/export?' + params,
          { signal: controller.signal, cache: 'no-store' });
        controller.signal.throwIfAborted();
        const count = state.count + part.count;
        const amount = state.amount + part.amount;
        if ((previous && (previous.total !== part.total || previous.totalAmount !== part.totalAmount ||
            previous.snapshot !== part.snapshot || part.next === previous.next)) ||
            (part.next ? count >= part.total || part.count < 1 : count !== part.total || amount !== part.totalAmount)) {
          progress.current = empty();
          setMessage('تغيّرت بيانات التقرير. ابدأ من جديد.');
          return;
        }
        state.chunks.push(new Blob([part.csv]));
        state.previous = part;
        state.count = count;
        state.amount = amount;
        setMessage(`تم تجهيز ${count} من ${part.total}`);
        if (!part.next) break;
      }
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob(['\ufeff', ...state.chunks], { type: 'text/csv;charset=utf-8' }));
      link.download = 'فواتير-' + state.previous!.snapshot.slice(0, 10) + '.csv';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      progress.current = empty();
    } catch (error) {
      if (controller.signal.aborted) return;
      const status = (error as { status?: number })?.status;
      if ((status && status >= 400 && status < 500 && status !== 429) || !state.previous?.next) {
        progress.current = empty();
        setMessage('تعذّر إكمال التقرير. راجع الصلاحية والمرشحات ثم أعد المحاولة.');
      } else {
        setResume(true);
        setMessage(`توقف بعد ${state.count} فاتورة. يمكنك الاستئناف من هنا.`);
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  }

  return <div className="flex flex-wrap items-center gap-2 text-sm">
    <button type="button" className="min-h-[44px] rounded-lg border px-3" onClick={start} disabled={busy}>
      {resume ? 'استئناف CSV' : 'تصدير CSV مجزّأ'}
    </button>
    {(busy || resume) && <button type="button" className="min-h-[44px] px-2" onClick={cancel}>إلغاء</button>}
    <span role="status">{message}</span>
    <small>حتى 10,000 فاتورة في Excel وPDF</small>
  </div>;
}
