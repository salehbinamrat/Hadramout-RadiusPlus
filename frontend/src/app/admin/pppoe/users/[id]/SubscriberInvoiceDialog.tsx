'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogBody, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog';
import { apiAdmin } from '@/lib/api';
import { formatWIB, nowWIB } from '@/lib/timezone';
import {
  checkedPreview, issuedOneInvoice, subscriberInvoiceBody, validInvoiceMonth,
  type InvoiceSubscriber, type SubscriberInvoicePreview,
} from './subscriber-invoice';

type Reply = {
  success: boolean;
  preview?: SubscriberInvoicePreview;
  generated?: number;
  skipped?: number;
  notDue?: number;
  errors?: unknown[];
};

export function SubscriberInvoiceDialog({ user }: { user: InvoiceSubscriber }) {
  const client = useQueryClient();
  const monthId = useId();
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState('');
  const [preview, setPreview] = useState<SubscriberInvoicePreview | null>(null);
  const [state, setState] = useState<'ready' | 'previewing' | 'issuing' | 'done'>('ready');
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  const issuing = state === 'issuing';
  const busy = issuing || state === 'previewing';
  const done = state === 'done';

  useEffect(() => () => {
    request.current?.abort();
    request.current = null;
  }, []);

  function reset(value: string) {
    request.current?.abort();
    request.current = null;
    setMonth(value);
    setPreview(null);
    setState('ready');
    setError('');
  }

  async function submit() {
    if (!open || done || request.current || !validInvoiceMonth(month)) return;
    const controller = new AbortController();
    request.current = controller;
    const timeout = setTimeout(() => controller.abort(), 30000);
    setState(preview ? 'issuing' : 'previewing');
    setError('');
    try {
      const result = await apiAdmin<Reply>('/api/invoices/generate', {
        method: 'POST', signal: controller.signal,
        body: JSON.stringify(subscriberInvoiceBody(user, month, preview)),
      });
      if (request.current !== controller) return;
      if (preview) {
        if (!issuedOneInvoice(result)) throw new Error('تعذّر تأكيد الإصدار. راجع سجل الفواتير قبل المحاولة مجددًا.');
        setState('done');
      } else {
        setPreview(checkedPreview(user, month, result?.success === true ? result.preview : undefined));
        setState('ready');
      }
    } catch (err) {
      if (request.current !== controller) return;
      setPreview(null);
      setState('ready');
      setError(err instanceof Error && /[\u0600-\u06ff]/.test(err.message)
        ? err.message
        : preview ? 'تعذّر تأكيد الإصدار. راجع سجل الفواتير قبل المحاولة مجددًا.' : 'تعذّرت المعاينة. أعد المحاولة.');
    } finally {
      clearTimeout(timeout);
      if (request.current === controller) request.current = null;
      // The server may have issued the invoice even if the response never arrived.
      if (preview) {
        for (const path of ['/api/pppoe/users', '/api/invoices', '/api/invoices/counts']) {
          void client.invalidateQueries({ queryKey: [path] });
        }
      }
    }
  }

  return (
    <Dialog open={open} onOpenChange={next => {
      if (issuing) return;
      reset(next ? formatWIB(nowWIB(), 'yyyy-MM') : '');
      setOpen(next);
    }}>
      <DialogTrigger asChild>
        <button type="button" className="flex items-center gap-1.5 min-h-11 sm:min-h-8 px-2.5 py-1.5 text-xs font-medium bg-primary/10 border border-primary/30 rounded text-primary hover:bg-primary/20 transition">
          <Plus aria-hidden className="w-3.5 h-3.5" />
          إنشاء فاتورة
        </button>
      </DialogTrigger>
      <DialogContent dir="rtl" showCloseButton={false} className="sm:max-w-md">
        <DialogHeader className="text-start sm:text-start">
          <DialogTitle>إنشاء فاتورة لمشترك واحد</DialogTitle>
          <DialogDescription>تخص الفاتورة هذا الحساب فقط. لن يُرسل إشعار واتساب.</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4 text-sm">
          <div className="rounded-xl bg-muted/50 p-3 break-words">
            <p className="font-semibold"><bdi>{user.name}</bdi></p>
            <bdi className="font-mono text-xs text-muted-foreground">{user.username}</bdi>
          </div>
          {!done && (
            <div>
              <label htmlFor={monthId} className="block mb-1.5 font-medium">شهر الفوترة</label>
              <input id={monthId} type="month" dir="ltr" required min="2000-01" max="2100-12"
                className="w-full min-w-0 min-h-11 rounded-xl border border-border bg-card px-3 text-foreground"
                value={month} disabled={issuing} onChange={event => reset(event.target.value)} />
            </div>
          )}
          <div aria-live="polite" aria-atomic="true">
            {preview && (
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 text-muted-foreground">
                <dt>الباقة</dt><dd className="text-end break-words text-foreground"><bdi>{preview.profileName}</bdi></dd>
                <dt>شهر الفوترة</dt><dd className="text-end text-foreground"><bdi>{preview.targetMonth}</bdi></dd>
                <dt>تاريخ الاستحقاق</dt><dd className="text-end text-foreground">{formatWIB(preview.dueDate, 'd MMMM yyyy')}</dd>
                <dt>مبلغ الفاتورة</dt><dd className="text-end font-bold text-primary">{preview.amount.toLocaleString('en-US')} ر.ي</dd>
              </dl>
            )}
            {done && <p className="mt-4 flex gap-2 items-center text-success" role="status"><CheckCircle2 aria-hidden className="size-4" />تم إصدار الفاتورة لهذا المشترك.</p>}
          </div>
          {error && <p role="alert" className="text-destructive">{error}</p>}
        </DialogBody>
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="outline" className="min-h-11" disabled={issuing}>
              {done ? 'إغلاق' : 'إلغاء'}
            </Button>
          </DialogClose>
          {!done && (
            <Button key={preview ? 'confirm' : 'preview'} type="button" className="min-h-11"
              disabled={busy || !validInvoiceMonth(month)} onClick={submit}>
              {issuing ? 'جارٍ الإصدار…' : busy ? 'جارٍ إعداد المعاينة…' : preview ? 'تأكيد الإصدار' : 'معاينة الفاتورة'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
