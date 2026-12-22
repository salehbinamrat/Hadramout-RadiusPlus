'use client';

import { useEffect, useRef, useState } from 'react';
import { Download, RefreshCw, Timer } from 'lucide-react';

interface Sample {
  ref: string;
  time: string;
  source: string;
  differentAddress: boolean | null;
  decision: string;
  status:
    | 'active'
    | 'ended'
    | 'stale'
    | 'waiting'
    | 'missing'
    | 'reboot'
    | 'mismatch'
    | 'pending'
    | 'rejected'
    | 'other';
  label: string;
  ack: boolean | null;
  inputBytes: string | null;
  outputBytes: string | null;
  lastReading: string | null;
}
interface Report {
  start: string;
  checkedAt: string;
  truncated: boolean;
  samples: Sample[];
}
const clock = (value: string) => new Date(value).toLocaleString('ar-YE');
const action =
  'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border px-3 font-medium disabled:opacity-60';

function exportReport(report: Report, expected: number | null) {
  // No addresses, account identifiers, secrets or operator notes in the downloaded copy.
  const samples = report.samples.map((row) => ({
    ref: row.ref,
    time: row.time,
    differentAddress: row.differentAddress,
    decision: row.decision,
    status: row.status,
    label: row.label,
    disconnectAck: row.ack,
    inputBytes: row.inputBytes,
    outputBytes: row.outputBytes,
    lastReading: row.lastReading,
  }));
  const body = JSON.stringify(
    {
      start: report.start,
      checkedAt: report.checkedAt,
      truncated: report.truncated,
      manualCount: expected,
      samples,
    },
    null,
    2,
  );
  const url = URL.createObjectURL(new Blob([body], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'radius-check-' + Date.parse(report.start) + '.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function RadiusFieldCheck({ routerId }: { routerId: string }) {
  const [start, setStart] = useState('');
  const [report, setReport] = useState<Report>();
  const [expected, setExpected] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  async function read() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const query = new URLSearchParams({ routerId });
      if (start) query.set('since', String(Date.parse(start)));
      const res = await fetch('/api/radius/field-check?' + query, {
        cache: 'no-store',
        signal: controller.signal,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'تعذرت قراءة التجربة.');
      if (
        !Number.isFinite(Date.parse(data.start)) ||
        (start && data.start !== start) ||
        !Array.isArray(data.samples)
      )
        throw new Error('تعذرت مطابقة وقت التجربة.');
      setStart(data.start);
      if (start) setReport(data);
    } catch (e) {
      setReport(undefined);
      setError(
        controller.signal.aborted
          ? 'انتهت مهلة الفحص.'
          : e instanceof Error && !(e instanceof SyntaxError || e instanceof TypeError)
            ? e.message
            : 'تعذرت قراءة التجربة.',
      );
    } finally {
      clearTimeout(timeout);
      request.current = null;
      setBusy(false);
    }
  }
  const rows = report?.samples ?? [];
  const matched = rows.filter((s) => ['active', 'ended', 'stale'].includes(s.status)).length;
  const count = expected ? Number(expected) : null;
  return (
    <details className="min-w-0 rounded-lg border border-primary/25 p-3 text-xs leading-relaxed">
      <summary className="cursor-pointer font-semibold text-primary">تجربة الربط الميدانية</summary>
      <div className="mt-3 space-y-3">
        <p>
          ابدأ قبل تجربة الكروت على شبكة معزولة. يسجّل الفحص وقت البداية ويقرأ أول 30 محاولة لهذا الراوتر، بما
          فيها محاولات الحسابات الأخرى. لا يرسل طلبات إلى الراوتر.
        </p>
        {start && (
          <div className="space-y-2">
            <p>
              بداية الجولة <time dateTime={start}>{clock(start)}</time> · صالحة 24 ساعة
            </p>
            <label className="flex flex-wrap items-center gap-2">
              عدد المحاولات التي أجريتها
              <select
                value={expected}
                onChange={(e) => setExpected(e.target.value)}
                className="min-h-10 rounded-lg border bg-background px-3"
              >
                <option value="">اختياري</option>
                {Array.from({ length: 30 }, (_, i) => (
                  <option key={i} value={i + 1}>
                    {i + 1}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={action + ' bg-primary text-primary-foreground'}
            disabled={busy}
            onClick={read}
          >
            {start ? <RefreshCw size={15} /> : <Timer size={15} />}
            {busy ? 'جارٍ الفحص…' : start ? 'قراءة نتائج الجولة' : 'بدء جولة'}
          </button>
          {report && (
            <button
              type="button"
              className={action}
              disabled={busy}
              onClick={() => exportReport(report, count)}
            >
              <Download size={15} /> حفظ تقرير دون العناوين
            </button>
          )}
          {start && (
            <button
              type="button"
              disabled={busy}
              className={action}
              onClick={() => {
                setStart('');
                setReport(undefined);
                setError('');
                setExpected('');
              }}
            >
              إنهاء الجولة
            </button>
          )}
        </div>
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        {report && (
          <>
            <div role="status" className="space-y-1 rounded-md bg-muted p-3">
              <p>
                حتى <time dateTime={report.checkedAt}>{clock(report.checkedAt)}</time>
              </p>
              <p className="font-semibold">
                محاولات مرصودة {rows.length} · رفض موثّق {rows.filter((s) => s.status === 'rejected').length}{' '}
                · جلسات كروت مطابقة {matched}
              </p>
              {report.truncated ? (
                <p>تجاوزت الجولة 30 محاولة. اعزل حركة الاختبار وابدأ جولة أقصر.</p>
              ) : (
                count !== null &&
                count !== rows.length && (
                  <p>
                    {count > rows.length
                      ? 'عدد المحاولات المرصودة أقل مما أدخلت. غياب المحاولة عن السجل لا يعني رفضها.'
                      : 'عدد المحاولات المرصودة أكبر مما أدخلت. راجع تكرار الطلبات وحركة الحسابات الأخرى.'}
                  </p>
                )
              )}
              {!rows.length && (
                <p>
                  لم نرصد طلبًا. راجع عدّاد RADIUS في الراوتر واسم HotSpot في Called ID وعنوان المصدر ومسار
                  UDP 1812.
                </p>
              )}
              {rows.some((r) => r.status === 'reboot') && (
                <p>راجع سجل إقلاع الراوتر. إذا عاد المشترك، طابق مرجع الدخول الجديد قبل مقارنة الاستهلاك.</p>
              )}
              {rows.some((r) => r.status === 'missing' || r.status === 'stale') && (
                <p>راجع المحاسبة على UDP 1813 وإرجاع Class والفاصل الزمني للتحديثات.</p>
              )}
            </div>
            <p>
              طابق الوقت والمرجع مع اختبارك. العدادات تراكمية لكل جلسة بالبايت. الشرطة تعني أن القياس غير
              متاح. احفظ التقرير قبل إنهاء الجولة أو مغادرة الصفحة.
            </p>
            <ol className="max-h-96 divide-y overflow-y-auto">
              {rows.map((r, i) => (
                <li key={i} className="space-y-1 py-3">
                  <div className="flex flex-wrap justify-between gap-1 font-medium">
                    <bdi>{r.ref}</bdi>
                    <time dateTime={r.time}>{clock(r.time)}</time>
                  </div>
                  <p>
                    {r.decision}
                    {r.status !== 'rejected' && r.status !== 'pending' && <> · {r.label}</>}
                  </p>
                  <p>
                    المصدر <bdi>{r.source}</bdi>
                    {r.differentAddress && ' · يختلف عن عنوان NAS المعلن'}
                  </p>
                  {r.lastReading && (
                    <>
                      <p>
                        آخر قراءة <time dateTime={r.lastReading}>{clock(r.lastReading)}</time>
                      </p>
                      <p className="break-all">
                        إدخال <bdi>{r.inputBytes ?? '—'}</bdi> · إخراج <bdi>{r.outputBytes ?? '—'}</bdi>
                      </p>
                    </>
                  )}
                  {r.ack !== null && <p>{r.ack ? 'أكّد الراوتر الفصل' : 'لم يتأكد طلب الفصل'}</p>}
                </li>
              ))}
            </ol>
          </>
        )}
      </div>
    </details>
  );
}
