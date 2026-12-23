'use client';
import { useState } from 'react';
import { Button } from '@/components/ui/button';

type Report = {
  differences?: { row: number; profile: string; reason: string; canRepair: boolean }[];
  scanned: number;
  healthy: number;
  conflicts: number;
  repairable: number;
  repaired: number;
  checks: number;
  memberships: number;
  replies: number;
  snapshot: string | null;
  next: string | null;
};
type Props = { routers: { id: string; name: string }[]; globalAdmin: boolean };

export function RadiusStockAudit({ routers, globalAdmin }: Props) {
  const [network, setNetwork] = useState('');
  const [after, setAfter] = useState('');
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  async function run(action: 'preview' | 'repair', cursor: string, number: number) {
    if (busy || !network) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/hotspot/voucher/resync', {
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          routerId: network === '*' ? null : network,
          after: cursor,
          snapshot: action === 'repair' ? report?.snapshot : undefined,
        }),
      });
      const data = await response.json();
      if (!response.ok || typeof data.scanned !== 'number')
        throw Error(data.error || 'تعذّر التحقق من النتيجة.');
      setAfter(cursor);
      setPage(number);
      setReport(data);
    } catch (e) {
      setReport(null);
      setError(e instanceof Error ? e.message : 'أعد التحقق من الصفحة.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="ao-card p-3 text-sm">
      <summary className="cursor-pointer font-bold">مطابقة الكروت مع RADIUS</summary>
      <p className="my-3 text-xs leading-6 text-muted-foreground">
        افحص المخزون حسب الراوتر الرئيسي، 100 كرت في الصفحة. يستكمل الإصلاح القواعد الناقصة داخل حضرموت فقط،
        ويحفظ الإيقافات والأرصدة. تُترك التعارضات للمراجعة اليدوية.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="نطاق مطابقة الكروت"
          disabled={busy}
          value={network}
          onChange={(e) => {
            setNetwork(e.target.value);
            setPage(1);
            setAfter('');
            setError('');
            setReport(null);
          }}
          className="min-w-0 max-w-full rounded-lg border bg-card px-3 py-2"
        >
          <option value="">اختر نطاق الفحص</option>
          {globalAdmin && <option value="*">الكروت العامة فقط</option>}
          {routers.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </select>
        <Button variant="outline" disabled={busy || !network} onClick={() => run('preview', after, page)}>
          {busy ? 'جارٍ التحقق…' : 'معاينة الصفحة'}
        </Button>
        {after && (
          <Button variant="outline" disabled={busy} onClick={() => run('preview', '', 1)}>
            البداية
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="mt-3 text-destructive">
          {error}
        </p>
      )}
      {report && (
        <div role="status" className="mt-3 space-y-2">
          <p>
            الصفحة {page} · فُحص {report.scanned} · سليم عند الفحص {report.healthy} · يحتاج مراجعة{' '}
            {report.conflicts}
          </p>
          {report.repaired > 0 ? (
            <p>استُكملت قواعد {report.repaired} كرت. أعد المعاينة للتحقق.</p>
          ) : (
            <p>
              قابل للإصلاح {report.repairable} كرت · قواعد تحقق ناقصة {report.checks} · عضويات{' '}
              {report.memberships} · خصائص باقة {report.replies}
            </p>
          )}
          {!!report.differences?.length && (
            <details>
              <summary className="cursor-pointer">تفاصيل الفروق حسب ترتيب صفحة الفحص</summary>
              <ol className="max-h-64 overflow-y-auto divide-y">
                {report.differences.map((d) => (
                  <li key={d.row} className="py-2 text-xs break-words">
                    {d.row} · <bdi>{d.profile}</bdi> · {d.canRepair ? 'ينقص' : 'مراجعة يدوية'} {d.reason}
                  </li>
                ))}
              </ol>
            </details>
          )}
          <div className="flex flex-wrap gap-2">
            {report.repairable > 0 && report.snapshot && (
              <Button disabled={busy} onClick={() => run('repair', after, page)}>
                تأكيد استكمال قواعد {report.repairable} كرت
              </Button>
            )}
            {report.next && (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => run('preview', report.next!, page + 1)}
              >
                الصفحة التالية
              </Button>
            )}
          </div>
        </div>
      )}
    </details>
  );
}
