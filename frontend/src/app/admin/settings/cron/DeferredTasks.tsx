'use client';

import { useEffect, useRef, useState } from 'react';
import { apiAdmin, ApiError } from '@/lib/api';
import { useAdminPermissions, useGlobalOperator } from '../../admin-context';
import { queueMessage, readTasks, retryBody, type Queue } from './deferred';

function TaskList({ queue }: { queue: Queue }) {
  const grants = useAdminPermissions();
  const global = useGlobalOperator();
  const allowed = global && grants.includes('settings.cron') && grants.includes('settings.view') &&
    grants.includes(queue === 'external' ? 'dashboard.view' : 'customers.view');
  const [rows, setRows] = useState<ReturnType<typeof readTasks> | null>(null);
  const [failure, setFailure] = useState(false);
  const [message, setMessage] = useState('');
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const write = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!allowed) return;
    const read = new AbortController();
    const response = queue === 'external'
      ? apiAdmin('/api/admin/external-tasks/failed?limit=100', { cache: 'no-store', signal: read.signal })
      : apiAdmin('/api/admin/pppoe/radius-sync', { cache: 'no-store', signal: read.signal });
    response.then(value => {
      if (!read.signal.aborted) setRows(readTasks(queue, value));
    }).catch(() => {
      if (!read.signal.aborted) setFailure(true);
    });
    return () => { read.abort(); write.current?.abort(); write.current = null; };
  }, [allowed, revision, queue]);

  const refresh = () => {
    setRows(null);
    setFailure(false);
    setRevision(value => value + 1);
  };

  async function retry(task: ReturnType<typeof readTasks>[number]) {
    const fields = retryBody(queue, task, grants, global);
    if (!fields || !allowed || write.current || !rows?.includes(task)) return;
    if (!window.confirm('إعادة إدراج المهمة المحددة للمحاولة؟ سيتحقق الخادم من حالتها الحالية.')) return;
    const controller = new AbortController();
    write.current = controller;
    setBusy(true);
    setMessage('');
    try {
      const body = JSON.stringify(fields);
      const signal = controller.signal;
      const result = queue === 'external'
        ? await apiAdmin<{ success: boolean; queued: boolean }>('/api/admin/external-tasks/retry', { method: 'POST', body, signal })
        : await apiAdmin<{ success: boolean; queued: boolean }>('/api/admin/pppoe/radius-sync', { method: 'POST', body, signal });
      if (!signal.aborted) setMessage(queueMessage(result));
    } catch (error) {
      if (!controller.signal.aborted) setMessage(error instanceof ApiError && error.status === 409
        ? 'تغيّرت المهمة أو لم تعد مؤهلة. راجع السجل الحالي.'
        : error instanceof ApiError && [401, 403].includes(error.status)
          ? 'تعذّر التحقق من صلاحية تنفيذ المحاولة.' : queueMessage(null));
    } finally {
      if (!controller.signal.aborted) {
        write.current = null;
        setBusy(false);
        refresh();
      }
    }
  }

  if (!allowed) return null;
  return (
    <section className="ao-card min-w-0 p-4 space-y-3 text-sm">
      <div className="flex flex-wrap justify-between gap-2 items-center">
        <h2 className="font-bold">{queue === 'external' ? 'أوامر الأجهزة والخدمات' : 'مزامنة RADIUS'}</h2>
        <button className="ao-focus rounded-lg border px-3 py-2" disabled={busy || (!failure && !rows)} onClick={refresh}>تحديث الحالة</button>
      </div>
      {message && <p role="status">{message}</p>}
      {failure ? <p role="alert">تعذّر التحقق من القائمة. راجع الاتصال والصلاحيات.</p>
        : !rows ? <p role="status">جارٍ التحقق…</p>
        : !rows.length ? <p>لا توجد مهام متعثرة في القائمة.</p>
        : <ul className="divide-y max-h-[60vh] overflow-auto">
          {rows.map(row => (
            <li className="py-3 space-y-2 break-words" key={row.id}>
              <p className="font-medium"><bdi>{row.operation || row.syncType || row.id}</bdi> · <bdi>{row.status}</bdi></p>
              <p>المعرّف <bdi>{row.entityId || row.pppoeUserId || row.id}</bdi> · المحاولات {row.retryCount}</p>
              {row.entityType === 'disconnect_review' ? (
                <p>لم يتأكد فصل الجلسات السابقة على الراوتر <bdi>{row.routerId || 'غير محدد'}</bdi>. راجع سجل الجلسات قبل أي إجراء.</p>
              ) : row.entityType === 'local_cleanup'
                ? <p>راجع الحساب يدويًا على الراوتر الأصلي <bdi>{row.routerId || 'غير محدد'}</bdi>. لا تُعد إرسال الحذف بالاسم.</p>
                : !row.canRetry && <p>تتطلب مراجعة السجل الحالي قبل أي إجراء.</p>}
              {retryBody(queue, row, grants, global) && (
                <button className="ao-focus rounded-lg border px-3 py-2" disabled={busy} onClick={() => void retry(row)}>إعادة الإدراج للمحاولة</button>
              )}
            </li>
          ))}
        </ul>}
    </section>
  );
}

export default function DeferredTasks() {
  return <div className="grid gap-4 lg:grid-cols-2">
    <TaskList queue="external" />
    <TaskList queue="radius" />
  </div>;
}
