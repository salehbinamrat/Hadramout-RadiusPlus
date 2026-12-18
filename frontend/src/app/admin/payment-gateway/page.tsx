'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Building2,
  Wallet,
  ShieldCheck,
  ArrowLeft,
  CheckCircle2,
  Info,
  RefreshCw,
} from 'lucide-react';

interface YemenProvider {
  code: string;
  nameAr: string;
  nameEn: string;
  category: 'bank' | 'ewallet';
  referenceMinLength: number;
  referenceMaxLength: number;
  accountHint: string;
}

export default function PaymentGatewayPage() {
  const [providers, setProviders] = useState<YemenProvider[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadProviders = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/public/payment-gateways');
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'تعذر تحميل وسائل الدفع اليمنية');
      }
      setProviders(Array.isArray(data.yemenProviders) ? data.yemenProviders : []);
    } catch (err: any) {
      setError(err?.message || 'تعذر الاتصال بالخادم');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadProviders();
  }, []);

  const banks = providers.filter((p) => p.category === 'bank');
  const wallets = providers.filter((p) => p.category === 'ewallet');

  return (
    <div className="p-4 sm:p-6 space-y-6 max-w-6xl mx-auto" dir="rtl">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-foreground">وسائل الدفع اليمنية المعتمدة</h1>
          <p className="text-sm text-muted-foreground mt-1">
            التحويل البنكي والمحافظ الإلكترونية اليمنية بالريال اليمني (YER) — تم تعطيل بوابات الدفع الإندونيسية غير المعتمدة تلقائيًا.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={loadProviders}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-border bg-card text-foreground hover:bg-muted text-sm font-medium"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            تحديث
          </button>
          <Link
            href="/admin/payment/bank-accounts"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-primary text-primary-foreground hover:opacity-95 text-sm font-medium"
          >
            إدارة الحسابات البنكية
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <Link
            href="/admin/manual-payments"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-border bg-card text-foreground hover:bg-muted text-sm font-medium"
          >
            مراجعة إثباتات الدفع
          </Link>
        </div>
      </div>

      <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 flex items-start gap-3">
        <ShieldCheck className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
        <div className="text-sm text-foreground space-y-1">
          <p className="font-semibold">سياسة الدفع المعتمدة للسوق اليمني</p>
          <p className="text-muted-foreground">
            يعتمد النظام التحويلات البنكية والمحافظ المحلية الموثقة بإثبات السداد ورقم المرجع (مع توحيد الأرقام العربية/الإنجليزية ومنع تكرار المراجع). لا توجد بوابات دفع إلكترونية خارجية غير مهيأة مفعّلة في واجهات المشتركين أو الوكلاء.
          </p>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive flex items-center gap-2">
          <Info className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 rounded-xl border border-border bg-card animate-pulse" />
          ))}
        </div>
      ) : (
        <div className="space-y-6">
          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <Building2 className="w-5 h-5 text-primary" />
              <h2 className="text-lg font-semibold text-foreground">البنوك اليمنية ({banks.length})</h2>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {banks.map((p) => (
                <div key={p.code} className="rounded-xl border border-border bg-card p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="font-semibold text-foreground">{p.nameAr}</h3>
                      <p className="text-xs text-muted-foreground" dir="ltr">{p.nameEn}</p>
                    </div>
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      معتمد
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">{p.accountHint}</p>
                  <p className="text-xs text-muted-foreground">
                    طول رقم المرجع المقبول: <span dir="ltr" className="font-mono">{p.referenceMinLength}–{p.referenceMaxLength}</span> خانة
                  </p>
                </div>
              ))}
            </div>
          </section>

          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <Wallet className="w-5 h-5 text-primary" />
              <h2 className="text-lg font-semibold text-foreground">المحافظ الإلكترونية اليمنية ({wallets.length})</h2>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {wallets.map((p) => (
                <div key={p.code} className="rounded-xl border border-border bg-card p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="font-semibold text-foreground">{p.nameAr}</h3>
                      <p className="text-xs text-muted-foreground" dir="ltr">{p.nameEn}</p>
                    </div>
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      معتمد
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">{p.accountHint}</p>
                  <p className="text-xs text-muted-foreground">
                    طول رقم المرجع المقبول: <span dir="ltr" className="font-mono">{p.referenceMinLength}–{p.referenceMaxLength}</span> خانة
                  </p>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
