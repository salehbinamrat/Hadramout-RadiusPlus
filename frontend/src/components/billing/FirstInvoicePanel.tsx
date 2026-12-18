'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { apiAdmin } from '@/lib/api';

interface Preview {
  prorated: boolean;
  unavailableReason: string | null;
  activationDate: string;
  periodEndDate: string;
  expiredAt: string;
  days: number;
  cycleDays: number;
  bundledNextCycle: boolean;
  minDays: number;
  monthlyPrice: number;
  proratedAmount: number;
  serviceAmount: number;
  installationFee: number;
  baseAmount: number;
  taxRate: number | null;
  taxAmount: number;
  totalAmount: number;
  serviceDeferred?: boolean;
}

interface Props {
  profileId: string;
  subscriptionType: 'POSTPAID' | 'PREPAID';
  billingDay: number;
  prorate: boolean;
  onProrateChange: (prorate: boolean) => void;
  discount?: number;
  installationFee?: number;
  /** YYYY-MM-DD, or empty for today. */
  activationDate?: string;
  /** A prepaid expiry typed in by hand: nothing to prorate to. */
  manualExpiry?: boolean;
}

const rupiah = (n: number) => `${n.toLocaleString('en-US')}`;

function longDate(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('ar-u-nu-latn', { day: 'numeric', month: 'long', year: 'numeric' });
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-3 ${strong ? 'border-t border-border pt-2 text-sm font-semibold text-foreground' : 'text-xs text-muted-foreground'}`}>
      <dt>{label}</dt>
      <dd className={`tabular-nums ${strong ? '' : 'text-foreground'}`}>{value}</dd>
    </div>
  );
}

/**
 * The prorata switch for a new customer's first invoice, with the amount the server will bill.
 * The figures come from the server's own calculation, so this panel never disagrees with the invoice.
 */
export default function FirstInvoicePanel({
  profileId,
  subscriptionType,
  billingDay,
  prorate,
  onProrateChange,
  discount = 0,
  installationFee = 0,
  activationDate = '',
  manualExpiry = false,
}: Props) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  const effectiveProrate = prorate && !manualExpiry;

  useEffect(() => {
    if (!profileId) {
      setPreview(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setFailed(false);
    // Typing a discount or fee fires this on every key; wait for a pause.
    const timer = setTimeout(async () => {
      try {
        const data = await apiAdmin<Preview>('/api/billing/first-invoice-preview', {
          method: 'POST',
          body: JSON.stringify({ profileId, subscriptionType, billingDay, prorate: effectiveProrate, discount, installationFee, activationDate }),
        });
        if (!cancelled) setPreview(data);
      } catch {
        if (!cancelled) {
          setPreview(null);
          setFailed(true);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [profileId, subscriptionType, billingDay, effectiveProrate, discount, installationFee, activationDate]);

  // What the server will do, once it has answered; until then what was asked for.
  const switchOn = preview ? preview.prorated : effectiveProrate;
  const blocked = manualExpiry || (preview?.unavailableReason ?? null) !== null;
  const dueDay = preview ? Number(preview.periodEndDate.slice(8, 10)) : billingDay;

  return (
    <section aria-label="الفاتورة الأولى" className="space-y-3 rounded-xl border border-border bg-card p-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground" id="prorate-label">حساب القيمة بالتناسب</p>
          <p className="mt-0.5 text-xs text-muted-foreground" id="prorate-help">
            {subscriptionType === 'POSTPAID'
              ? `تُصدر الفاتورة حتى يوم ${billingDay} فقط، ثم تستحق الفاتورة التالية في يوم ${billingDay} من كل شهر.`
              : `يُدفع حتى يوم ${billingDay} فقط، ثم يكون التجديد التالي في يوم ${billingDay} من كل شهر.`}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={switchOn}
          aria-labelledby="prorate-label"
          aria-describedby="prorate-help"
          disabled={blocked}
          onClick={() => onProrateChange(!prorate)}
          className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-not-allowed disabled:opacity-50 ${switchOn ? 'border-primary bg-primary' : 'border-border bg-muted'}`}
        >
          <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${switchOn ? 'translate-x-6' : 'translate-x-1'}`} />
        </button>
      </div>

      {manualExpiry && (
        <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
          تم إدخال تاريخ الانتهاء يدويًا، لذا ستكون الفاتورة الأولى بقيمة باقة كاملة. اترك تاريخ الانتهاء فارغًا لتفعيل الاحتساب النسبي.
        </p>
      )}
      {!manualExpiry && preview?.unavailableReason && (
        <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">{preview.unavailableReason}</p>
      )}

      {!profileId ? (
        <p className="text-xs text-muted-foreground">اختر الباقة أولًا لمعاينة قيمة الفاتورة الأولى.</p>
      ) : failed ? (
        <p className="text-xs text-destructive">تعذر حساب قيمة الفاتورة الأولى. سيقوم الخادم بحسابها تلقائيًا عند الحفظ.</p>
      ) : (
        <div aria-live="polite" className={loading ? 'opacity-60' : ''}>
          {preview ? (
            <>
              <dl className="space-y-1.5">
                {preview.serviceDeferred ? (
                  <Row label="فاتورة الخدمة" value="تبدأ الشهر القادم" />
                ) : preview.prorated ? (
                  <>
                    <Row label="قيمة الباقة الشهرية" value={rupiah(preview.monthlyPrice)} />
                    <Row label={`احتساب نسبي (${preview.days} من ${preview.cycleDays} يومًا)`} value={rupiah(preview.proratedAmount)} />
                    {preview.bundledNextCycle && <Row label="الشهر الكامل التالي" value={rupiah(preview.monthlyPrice)} />}
                  </>
                ) : (
                  <Row label="الباقة (فترة كاملة)" value={rupiah(preview.serviceAmount)} />
                )}
                {preview.installationFee > 0 && <Row label="رسوم التركيب" value={rupiah(preview.installationFee)} />}
                {preview.taxRate !== null && <Row label={`ضريبة ${preview.taxRate}%`} value={rupiah(preview.taxAmount)} />}
                <Row label={preview.serviceDeferred ? 'إجمالي الفاتورة المبدئية' : 'إجمالي الفاتورة الأولى'} value={rupiah(preview.totalAmount)} strong />
              </dl>
              <p className="mt-3 text-xs text-muted-foreground">
                تاريخ الصلاحية حتى <span className="font-medium text-foreground">{longDate(preview.periodEndDate)}</span>
                {preview.prorated ? `. وتستحق الفاتورة التالية في يوم ${dueDay}.` : '.'}
              </p>
              {preview.serviceDeferred && (
                <p className="mt-1 text-xs text-muted-foreground">
                  {preview.totalAmount > 0
                    ? 'الفاتورة المبدئية تشمل رسوم التركيب فقط وتظهر للإدارة فقط دون إرسال إشعار أو تذكير للمشترك.'
                    : 'بدون رسوم تركيب لا توجد فاتورة مبدئية. سيتم إنشاء أول فاتورة خدمة تلقائيًا في الشهر القادم.'}
                </p>
              )}
              {preview.bundledNextCycle && !preview.serviceDeferred && (
                <p className="mt-1 text-xs text-muted-foreground">
                  الأيام المتبقية قبل يوم {dueDay} أقل من {preview.minDays} أيام، لذا تشمل الفاتورة الأولى الشهر التالي كاملًا لتجنب إصدار فاتورة بمبلغ ضئيل.
                </p>
              )}
            </>
          ) : (
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> Menghitung
            </p>
          )}
        </div>
      )}
    </section>
  );
}
