'use client';

import { useState } from 'react';
import { apiAdmin } from '@/lib/api';
import { Button } from '@/components/ui/button';
import type { Invoice } from './types';

export function CashTopupCorrection({ invoice, onComplete }: {
  invoice: Invoice;
  onComplete: (reference: string) => void;
}) {
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const amount = Number(invoice.amount);
  const reverse = async () => {
    if (saving || !confirmed || reason.trim().length < 5) return;
    setSaving(true);
    setError('');
    try {
      const result = await apiAdmin<{ success: boolean; reference: string }>('/api/invoices/reverse-cash-topup', {
        method: 'POST',
        body: JSON.stringify({ invoiceId: invoice.id, invoiceNumber: invoice.invoiceNumber, amount, reason: reason.trim() }),
      });
      if (!result.success || !result.reference) throw new Error('راجع سجل الفاتورة قبل تكرار المحاولة.');
      onComplete(result.reference);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تأكيد العكس. راجع سجل الفاتورة.');
      setConfirmed(false);
    } finally {
      setSaving(false);
    }
  };
  return (
    <details className="border-t pt-3">
      <summary className="cursor-pointer font-bold text-destructive">تصحيح شحن نقدي مسجّل بالخطأ</summary>
      <p className="my-2 leading-5">للمراجع المستقل في يوم القبض وقبل التوريد، بشرط عدم تغيّر حساب المشترك. ستُلغى الفاتورة ويُسجّل قيد عكسي مع حفظ الدفعة الأصلية.</p>
      <label className="block">سبب التصحيح
        <textarea value={reason} maxLength={300} disabled={saving} rows={2}
          onChange={e => { setReason(e.target.value); setConfirmed(false); }}
          className="mt-1 w-full rounded border border-border bg-background p-2" />
      </label>
      <label className="my-2 flex items-start gap-2">
        <input type="checkbox" checked={confirmed} disabled={saving} onChange={e => setConfirmed(e.target.checked)} />
        <span>راجعت الصندوق وأوافق على خصم {amount.toLocaleString('en-US')} ر.ي من رصيد هذا المشترك.</span>
      </label>
      {error && <p role="alert" className="mb-2 text-destructive">{error}</p>}
      <Button size="sm" variant="destructive" disabled={!confirmed || reason.trim().length < 5 || saving} onClick={reverse}>
        {saving ? 'جارٍ التسجيل…' : 'اعتماد القيد العكسي'}
      </Button>
    </details>
  );
}
