'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

/** Keep both historical links usable. Proof submission goes exclusively
 * through the authenticated customer's invoice flow and ownership check. */
export default function ManualInvoice({ token }: { token?: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!token || !/^[a-zA-Z0-9_-]{1,128}$/.test(token)) return;
    const controller = new AbortController();
    async function resolveInvoice() {
      const res = await fetch(`/api/pay/manual?token=${encodeURIComponent(token!)}`, {
        cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer', signal: controller.signal,
      });
      if (!res.ok) throw new Error();
      const id = (await res.json())?.data?.invoice?.id;
      if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw new Error();
      if (controller.signal.aborted) return;
      const target = localStorage.getItem('customer_token') ? '/customer/invoices?' : '/customer/login?from=invoices&';
      window.location.replace(target + new URLSearchParams({ invoiceId: id }));
    }
    void resolveInvoice().catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [token]);
  const error = failed || !token || !/^[a-zA-Z0-9_-]{1,128}$/.test(token);
  return (
    <main className="mx-auto max-w-md space-y-4 p-6 text-center" dir="rtl">
      <h1 className="font-bold">إرسال إثبات الدفع</h1>
      <p role="status">{error ? 'تعذّر فتح رابط الدفع. راجع الفواتير من حساب المشترك.' : 'جارٍ فتح الفاتورة في حساب المشترك…'}</p>
      <Link className="text-primary underline" href="/customer/invoices" referrerPolicy="no-referrer">عرض فواتيري</Link>
    </main>
  );
}
