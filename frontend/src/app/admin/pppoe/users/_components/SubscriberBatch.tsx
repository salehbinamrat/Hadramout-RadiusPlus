'use client';

import { useRef, useState } from 'react';
import { ApiError, pppoeApi } from '@/lib/api';
import type { NotificationForm } from '@/lib/api/pppoe';
import { showError, showSuccess, showWarning } from '@/lib/sweetalert';
import { formatWIB } from '@/lib/timezone';
import {
  SimpleModal, ModalBody, ModalHeader, ModalFooter, ModalTitle, ModalButton, ModalInput, ModalSelect, ModalTextarea,
} from '@/components/cyberpunk';
import { notificationReview, subscriberCsv, type Subscriber } from '../subscriber-selection';
import type { Router } from '../types';

const titles = {
  active: 'تنشيط المشتركين', isolated: 'عزل المشتركين', blocked: 'حظر المشتركين',
  edit: 'تعديل المشتركين', delete: 'حذف المشتركين نهائيًا', export: 'تصدير المحددين',
  outage: 'إشعار انقطاع الخدمة', invoice: 'تذكير بالفاتورة', payment: 'إيصال الدفع',
};
const channels = { both: 'واتساب والبريد الإلكتروني', whatsapp: 'واتساب', email: 'البريد الإلكتروني' };

export type Batch = { operation: keyof typeof titles; rows: readonly Subscriber[] };
type Review = ReturnType<typeof notificationReview>;
type Props = {
  batch: Batch;
  routers: Router[];
  onClose: () => void;
  onFinish: (completed: string[], refresh: boolean) => void;
};

function downloadCsv(rows: readonly Subscriber[]) {
  const csv = subscriberCsv(rows, date => formatWIB(date));
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `pppoe-users-${formatWIB(new Date(), 'yyyy-MM-dd')}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// This modal is mounted once per action. Its rows never come from a later
// query, page, filter or checkbox state. Only the explicit preview can narrow
// notification recipients, and every exclusion is visible before delivery.
export function SubscriberBatch({ batch: { operation, rows }, routers, onClose, onFinish }: Props) {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [password, setPassword] = useState('');
  const [review, setReview] = useState<Review | null>(null);
  const [retry, setRetry] = useState(false);
  const [channel, setChannel] = useState<NotificationForm['notificationMethod']>('both');
  const [status, setStatus] = useState('in_progress');
  const [edit, setEdit] = useState({ router: '-', day: '', auto: '', mode: '' });
  const isNotice = operation === 'invoice' || operation === 'payment' || operation === 'outage';
  const visible = review?.ready ?? rows;
  const ids = visible.map(row => row.id);

  const send = async (current: Review) => {
    try {
      const result = await pppoeApi.sendNotification(current.request);
      const { details } = result;
      if (!details || details.total !== ids.length ||
          details.success + details.partial + details.failed !== ids.length) {
        throw new Error('نتيجة غير مكتملة');
      }
      const message = result.message || details.errors[0] || 'تأكد من نتيجة الإرسال.';
      if (result.success && details.success === ids.length) showSuccess(message);
      else if (details.partial || details.success) showWarning(message, 'إرسال جزئي');
      else showError(message, 'تعذّر الإرسال');
      onFinish(details.success || details.partial ? ids : [], false);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status >= 400 && cause.status < 500 &&
          ![408, 409, 429].includes(cause.status)) {
        setReview(null);
        setRetry(false);
        throw cause;
      }
      // A lost response does not mean the provider failed. Retrying must use
      // the very same recipient list, invoice mapping and idempotency key.
      setRetry(true);
      setError(cause instanceof ApiError && cause.status === 409 ? cause.message
        : 'لم يتأكد وصول الرد. أعد المحاولة بالطلب نفسه لتجنّب تكرار الإشعار.');
    }
  };

  const remove = async () => {
    const deleted: string[] = [];
    let reason = '';
    // The batch DELETE endpoint is restricted to stopped accounts. Ordinary
    // users require the single-record endpoint and a result for each ID.
    for (const row of rows) {
      try {
        const result = await pppoeApi.deleteUser(row.id, password);
        if (!result.success) throw new Error(result.message || 'تعذّر تأكيد الحذف');
        deleted.push(row.id);
      } catch (cause) {
        reason = cause instanceof Error ? cause.message : 'تعذّر تأكيد الحذف';
        if (!(cause instanceof ApiError) || cause.status !== 409) break;
      }
    }
    if (deleted.length === rows.length) showSuccess(`تم حذف ${deleted.length} مشترك.`);
    else showError(`تأكّد حذف ${deleted.length} من ${rows.length}. بقيت الحالات غير المؤكدة محددة. ${reason}`);
    onFinish(deleted, true);
  };

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current || !ids.length) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      if (isNotice) {
        if (review) return await send(review);
        if (ids.length > 500) throw new Error('حدّد 500 مشترك كحد أقصى لكل إشعار.');
        const data = new FormData(event.currentTarget);
        const read = (name: string) => String(data.get(name) ?? '').trim();
        const form: NotificationForm = {
          userIds: ids, notificationType: operation, notificationMethod: channel,
          ...(operation === 'outage'
            ? { status, description: read('description'), issueType: read('issueType'),
                affectedArea: read('affectedArea'), estimatedTime: read('estimatedTime') }
            : { additionalMessage: read('description') }),
        };
        const preview = await pppoeApi.previewNotification(form);
        if (!preview.success) throw new Error('تعذرت معاينة الإشعار.');
        setReview(notificationReview(rows, form, preview.recipients));
        return;
      }
      if (operation === 'export') {
        downloadCsv(rows);
        onClose();
        return;
      }
      if (operation === 'delete') {
        if (!password.trim()) throw new Error('أدخل كلمة مرور المدير العام.');
        return await remove();
      }
      const fields = {
        ...(edit.router !== '-' && { routerId: edit.router || null }),
        ...(edit.day && { billingDay: Number(edit.day) }),
        ...(edit.auto && { autoIsolationEnabled: edit.auto === 'true' }),
        ...(edit.mode && { postpaidIsolirMode: edit.mode }),
      };
      if (operation === 'edit' && !Object.keys(fields).length) throw new Error('اختر حقلًا واحدًا على الأقل لتعديله.');
      const result = operation === 'edit'
        ? await pppoeApi.bulkUpdate(ids, fields)
        : await pppoeApi.bulkUpdateStatus(ids, operation);
      if (result.success && result.updated === ids.length) {
        showSuccess(`تم تحديث ${ids.length} مشترك.`);
        onFinish(ids, true);
      } else {
        showWarning(`تأكّد تحديث ${result.updated ?? 0} من ${ids.length}. راجع القائمة قبل تكرار الإجراء.`);
        onFinish([], true);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'تعذّر إكمال الإجراء.');
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }

  const close = () => { if (!lock.current) onClose(); };
  return (
    <SimpleModal isOpen onClose={close} showClose={!busy} size="lg">
      <form role="dialog" aria-modal="true" aria-label={titles[operation]} onSubmit={submit} className="flex min-h-0 flex-col">
        <ModalHeader className="pr-12">
          <ModalTitle>{titles[operation]}</ModalTitle>
          <p className="mt-1 text-sm text-muted-foreground">
            {review ? `المستلمون ${ids.length} من ${rows.length} عبر ${channels[review.request.notificationMethod]}`
              : `المشتركون المحددون في كل الصفحات (${rows.length})`}
          </p>
        </ModalHeader>
        <ModalBody className="space-y-3 text-sm">
          <ol aria-label="المجموعة قبل التنفيذ" className="max-h-48 divide-y divide-border overflow-y-auto rounded-xl border border-border">
            {visible.map(row => (
              <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 p-2 break-all">
                <span>{row.name} <bdi className="text-muted-foreground">({row.username})</bdi></span>
                {'invoiceNumber' in row && typeof row.invoiceNumber === 'string' && <bdi>{row.invoiceNumber}</bdi>}
              </li>
            ))}
          </ol>
          {review && review.skipped.length > 0 && (
            <div>
              <p className="font-semibold">لن يُرسل إلى ({review.skipped.length})</p>
              <ul className="max-h-36 overflow-y-auto text-muted-foreground">
                {review.skipped.map(row => <li key={row.id}>{row.name} ({row.username}) · {row.reason}</li>)}
              </ul>
            </div>
          )}
          {operation === 'export' && <p>ملف CSV يضم بيانات المحددين وقت اختيارهم دون كلمات المرور.</p>}
          {operation === 'delete' && (
            <label>كلمة مرور المدير العام لتأكيد الحذف النهائي
              <ModalInput type="password" required autoComplete="current-password" disabled={busy}
                value={password} onChange={event => setPassword(event.target.value)} />
            </label>
          )}
          {operation === 'edit' && (
            <fieldset disabled={busy} className="grid gap-3">
              <label>نقل الشبكة ومزامنة RADIUS
                <ModalSelect value={edit.router} onChange={e => setEdit({ ...edit, router: e.target.value })}>
                  <option value="-">بدون تغيير</option><option value="">عام (بدون راوتر)</option>
                  {routers.map(r => <option key={r.id} value={r.id}>{r.name} ({r.ipAddress})</option>)}
                </ModalSelect>
              </label>
              <label>يوم الفوترة للدفع الآجل
                <ModalSelect value={edit.day} onChange={e => setEdit({ ...edit, day: e.target.value })}>
                  <option value="">بدون تغيير</option>
                  {Array.from({ length: 28 }, (_, i) => <option key={i + 1} value={i + 1}>يوم {i + 1}</option>)}
                </ModalSelect>
              </label>
              <label>العزل التلقائي عند الاستحقاق
                <ModalSelect value={edit.auto} onChange={e => setEdit({ ...edit, auto: e.target.value })}>
                  <option value="">بدون تغيير</option><option value="true">تفعيل</option><option value="false">تعطيل</option>
                </ModalSelect>
              </label>
              <label>تاريخ العزل للدفع الآجل
                <ModalSelect value={edit.mode} onChange={e => setEdit({ ...edit, mode: e.target.value })}>
                  <option value="">بدون تغيير</option><option value="DUE_DATE">حسب الفاتورة</option>
                  <option value="PAYMENT_DATE">حسب تاريخ السداد</option>
                </ModalSelect>
              </label>
            </fieldset>
          )}
          {isNotice && (
            <fieldset disabled={busy || !!review} className="grid gap-3">
              {operation === 'outage' && (
                <>
                  <label>حالة الانقطاع
                    <ModalSelect value={status} onChange={e => setStatus(e.target.value)}>
                      <option value="in_progress">جارٍ الإصلاح</option><option value="resolved">عادت الخدمة</option>
                    </ModalSelect>
                  </label>
                  {status === 'in_progress' && (
                    <>
                      <label>نوع العطل<ModalInput name="issueType" required defaultValue="عطل في الشبكة" /></label>
                      <label>الوقت المتوقع<ModalInput name="estimatedTime" required /></label>
                      <label>المنطقة المتأثرة<ModalInput name="affectedArea" required /></label>
                    </>
                  )}
                </>
              )}
              <label>{operation === 'outage' ? 'وصف الحالة' : 'رسالة إضافية'}
                <ModalTextarea rows={3} name="description" required={operation === 'outage'} />
              </label>
              <label>قناة الإرسال
                <ModalSelect value={channel} onChange={e => setChannel(e.target.value as typeof channel)}>
                  {Object.entries(channels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </ModalSelect>
              </label>
            </fieldset>
          )}
          {error && <p role="alert" className="text-destructive">{error}</p>}
        </ModalBody>
        <ModalFooter className="flex-wrap">
          <ModalButton type="button" variant="secondary" disabled={busy} onClick={close}>إلغاء</ModalButton>
          {review && !retry && (
            <ModalButton type="button" variant="secondary" disabled={busy} onClick={() => setReview(null)}>تعديل</ModalButton>
          )}
          <ModalButton type="submit" disabled={busy || !ids.length} variant={operation === 'delete' ? 'danger' : 'primary'}>
            {busy ? 'جارٍ التنفيذ…' : isNotice ? (review ? retry ? 'إعادة المحاولة' : 'تأكيد الإرسال' : 'معاينة المستلمين')
              : operation === 'export' ? 'تنزيل CSV' : operation === 'delete' ? 'تأكيد الحذف' : 'تأكيد التحديث'}
          </ModalButton>
        </ModalFooter>
      </form>
    </SimpleModal>
  );
}
