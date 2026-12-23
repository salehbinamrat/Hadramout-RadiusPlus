'use client';

import { useEffect, useRef, useState } from 'react';
import { Gauge, RefreshCw } from 'lucide-react';
import { apiAdmin } from '@/lib/api';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';

interface Balance {
  checkedAt: string;
  status: string;
  expiresAt: string | null;
  frozenSeconds: number | null;
  sessionCount: number;
  activeSessionCount: number;
  hasArchive: boolean;
  partialBytes: boolean;
  partialTime: boolean;
  uploadBytes: string | null;
  downloadBytes: string | null;
  usedBytes: string | null;
  limitBytes: string | null;
  remainingBytes: string | null;
  usedSeconds: number | null;
  limitSeconds: number | null;
  remainingSeconds: number | null;
}

const statuses: Record<string, string> = {
  WAITING: 'بانتظار الاستخدام', SOLD: 'مباع', ACTIVE: 'فعّال', EXPIRED: 'منتهٍ',
  FROZEN: 'معلّق', STOPPED: 'موقوف', CANCELLED: 'ملغى', DISABLED: 'معطّل',
  BLOCKED: 'محظور', SUSPENDED: 'معلّق',
};
const time = (date: string) => new Date(date).toLocaleString('ar-YE', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Aden',
});
function duration(value: number | null) {
  if (value === null) return '—';
  return [Math.floor(value / 3600), Math.floor(value / 60) % 60, value % 60]
    .map(n => String(n).padStart(2, '0')).join(':');
}

function bytes(raw: string | null) {
  if (raw === null) return '—';
  const n = BigInt(raw);
  if (n < 1024n) return n.toString() + ' بايت';
  const unit = n >= 1073741824n ? 1073741824n : n >= 1048576n ? 1048576n : 1024n;
  const name = unit === 1073741824n ? 'GiB' : unit === 1048576n ? 'MiB' : 'KiB';
  return n / unit + '.' + String((n % unit) * 100n / unit).padStart(2, '0') + ' ' + name;
}

function Reading({ value: b }: { value: Balance }) {
  const used = b.usedBytes !== null && b.limitBytes !== null
    ? Math.min(100, Number(BigInt(b.usedBytes) * 10000n / BigInt(b.limitBytes)) / 100) : null;
  const details = [
    ['الرفع', bytes(b.uploadBytes)], ['التنزيل', bytes(b.downloadBytes)],
    ['وقت الاستخدام', duration(b.usedSeconds)],
    ['وقت الاستخدام المتبقي', b.limitSeconds === null ? 'غير محدود' : duration(b.remainingSeconds)],
    ['الجلسات المفتوحة', b.activeSessionCount],
    ...(b.frozenSeconds !== null ? [['الصلاحية المجمّدة', duration(b.frozenSeconds)]] : []),
    ...(b.expiresAt ? [['انتهاء الصلاحية', time(b.expiresAt)]] : []),
  ];
  return (
    <div className="min-w-0 space-y-3 text-sm">
      <div className="rounded-xl border border-primary/20 bg-primary/5 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span>البيانات المتبقية</span>
          <span className="rounded-full border bg-background px-2 py-1 text-xs">{statuses[b.status] ?? 'راجع الحالة'}</span>
        </div>
        <p className="my-1 text-2xl font-bold text-primary">
          {b.limitBytes === null ? 'غير محدودة' : <bdi>{bytes(b.remainingBytes)}</bdi>}
        </p>
        {used !== null && <div role="progressbar" aria-label="نسبة الاستهلاك المسجّل" aria-valuenow={used}
          aria-valuemin={0} aria-valuemax={100} className="my-2 h-2 overflow-hidden rounded-full bg-muted">
          <div className="h-full bg-primary" style={{ width: used + '%' }} />
        </div>}
        <p>المستهلك <bdi>{bytes(b.usedBytes)}</bdi>
          {b.limitBytes !== null && <> من <bdi>{bytes(b.limitBytes)}</bdi></>}</p>
      </div>
      {!b.sessionCount && !b.hasArchive && <p>لم تُسجّل جلسات لهذا الكرت بعد.</p>}
      {(b.partialBytes || b.partialTime) && <p className="rounded-lg border p-2">
        بعض القياسات لم تصل. المتبقي محسوب من القراءات المسجّلة فقط، والشرطة تعني غياب القياس.
      </p>}
      <dl className="divide-y">
        {details.map(([label, value]) => (
          <div key={label} className="flex flex-wrap justify-between gap-2 py-2">
            <dt className="text-muted-foreground">{label}</dt><dd className="font-semibold"><bdi>{value}</bdi></dd>
          </div>
        ))}
      </dl>
      {b.usedBytes !== null && <details className="rounded-lg border p-3">
        <summary className="cursor-pointer font-medium">القيم الدقيقة بالبايت</summary>
        {([['الرفع', b.uploadBytes], ['التنزيل', b.downloadBytes], ['المجموع', b.usedBytes],
          ['المتبقي', b.remainingBytes]] as const).map(([label, raw]) => raw !== null && (
          <p key={label} className="mt-2 flex flex-wrap justify-between gap-2">{label}<bdi className="break-all font-mono">{raw}</bdi></p>
        ))}
      </details>}
      <p className="text-xs leading-6 text-muted-foreground">
        {b.hasArchive && 'يشمل الرصيد سجل الاستهلاك المؤرشف. '}
        يتجدّد الاستهلاك عند وصول المحاسبة. يخضع الدخول لحالة الكرت وصلاحيته.
        <br />وقت الفحص بتوقيت عدن <time dateTime={b.checkedAt}>{time(b.checkedAt)}</time>
      </p>
    </div>
  );
}

function BalanceContent({ id }: { id: string }) {
  const [reading, setReading] = useState<Balance>();
  const [error, setError] = useState('');
  const [pending, setPending] = useState(true);
  const [revision, refresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    apiAdmin<{ balance: Balance }>('/api/hotspot/voucher/' + encodeURIComponent(id), {
      signal: controller.signal, cache: 'no-store',
    }).then(({ balance }) => {
      if (controller.signal.aborted) return;
      if (!balance) throw Error();
      setReading(balance);
    }).catch((e) => {
      if (!controller.signal.aborted) setError([403, 404].includes(e?.status)
        ? 'الكرت غير متاح ضمن صلاحياتك الحالية.' : 'تعذّر التحقق من الرصيد. حاول مرة أخرى.');
    }).finally(() => { if (!controller.signal.aborted) setPending(false); });
    return () => controller.abort();
  }, [id, revision]);
  return <>
    {pending ? <p role="status">جارٍ التحقق من الاستهلاك…</p> :
      error ? <p role="alert" className="text-destructive">{error}</p> :
      reading && <Reading value={reading} />}
    <DialogFooter><Button type="button" variant="outline" disabled={pending} onClick={() => {
      setError(''); setReading(undefined); setPending(true); refresh(n => n + 1);
    }}><RefreshCw className="size-4" />{error ? 'إعادة المحاولة' : 'تحديث الرصيد'}</Button></DialogFooter>
  </>;
}

export function VoucherBalance({ id, profile }: { id: string; profile: string }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return <>
    <button type="button" ref={trigger} aria-haspopup="dialog" onClick={() => setOpen(true)}
      className="inline-flex min-h-10 items-center gap-1 text-xs font-medium text-primary underline-offset-4 hover:underline">
      <Gauge className="size-4" aria-hidden />رصيد الكرت
    </button>
    {open && <Dialog open onOpenChange={setOpen}>
      <DialogContent dir="rtl" className="max-h-[85dvh] overflow-y-auto sm:max-w-md"
        onCloseAutoFocus={e => { e.preventDefault(); trigger.current?.focus(); }}>
        <DialogHeader>
          <DialogTitle>رصيد الكرت</DialogTitle>
          <DialogDescription className="break-words">باقة {profile} · محاسبة RADIUS</DialogDescription>
        </DialogHeader>
        <BalanceContent key={id} id={id} />
      </DialogContent>
    </Dialog>}
  </>;
}
