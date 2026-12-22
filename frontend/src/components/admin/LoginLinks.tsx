'use client';

import { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, KeyRound, QrCode } from 'lucide-react';

import { apiAdmin, ApiError } from '@/lib/api/client';
import { copyLink, localAddress, PORTALS, type PortalKey } from '@/lib/mobile-portal';

export type { PortalKey } from '@/lib/mobile-portal';

function AppPairing({ portal, url }: { portal: PortalKey; url: string }) {
  const [result, setResult] = useState<{ payload: string; qr: string }>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const local = localAddress(url);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    apiAdmin<{ payload: string; qr: string }>('/api/admin/mobile-connection', {
      method: 'POST', signal, body: JSON.stringify({ origin: url, role: portal, local }),
    }).then(data => { if (!signal.aborted) setResult(data); })
      .catch(reason => {
        if (!signal.aborted) setError(reason instanceof ApiError && reason.status === 409
          ? 'جهّز شهادة الربط المحلي على الخادم أولًا. إذا كانت لديك شهادة موثوقة فاختر الربط العادي من الإعدادات.'
          : 'تعذّر إنشاء الرمز. تحقق من العنوان وصلاحية عرض الإعدادات.');
      });
    return () => controller.abort();
  }, [url, portal, local]);

  return (
    <section aria-label={'ربط تطبيق ' + PORTALS[portal].label} className="my-2 space-y-2 rounded-lg border border-border bg-muted p-3 text-sm text-foreground">
      <h3 className="font-semibold">ربط تطبيق {PORTALS[portal].label}</h3>
      {error ? <p role="alert">{error}</p> : !result ? <p role="status">جارٍ تجهيز الرمز…</p> : <>
        <p>امسح الرمز من التطبيق أو انسخ بيانات الربط والصقها في إعداد الخادم.</p>
        {local && <p>اتصل بالشبكة المحلية وأدخل بصمة الربط من شاشة الخادم عند أول اتصال.</p>}
        <img src={result.qr} alt={'رمز ربط ' + PORTALS[portal].label} width={local ? 440 : 300} className="mx-auto h-auto max-w-full rounded bg-white" />
        <button type="button" className="min-h-10 rounded-md border border-border bg-card px-3 font-medium" onClick={async () =>
          setNotice(await copyLink(result.payload) ? 'تم نسخ بيانات الربط' : 'انسخ النص يدويًا من الحقل أدناه.')}>نسخ بيانات الربط</button>
        <p role="status">{notice}</p>
        {notice.includes('يدويًا') && <textarea dir="ltr" readOnly aria-label="بيانات الربط" value={result.payload} onFocus={event => event.target.select()} className="w-full bg-card" />}
      </>}
      <a className="block underline" href="/admin/settings/mobile-apps">طرق الربط ودليل تجهيز الشهادة</a>
    </section>
  );
}

/**
 * Login addresses to hand to new staff, technicians or collectors. Built
 * from the address this panel is open on, since every installation runs
 * on its own domain.
 */
export function LoginLinks({ portals, pairApps = false, title = 'روابط تسجيل الدخول' }: { portals: PortalKey[]; pairApps?: boolean; title?: string }) {
  const [origin, setOrigin] = useState('');
  const [expanded, setExpanded] = useState<PortalKey | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  const copy = async (key: string, url: string) => {
    const ok = await copyLink(url);
    setCopyFailed(!ok);
    if (!ok) { setCopied(null); return; }
    setCopied(key);
    setTimeout(() => setCopied((c) => (c === key ? null : c)), 1500);
  };

  if (!origin) return null;

  return (
    <div className="rounded-lg border border-border bg-card p-3">
      <p className="flex items-center gap-1.5 text-xs font-semibold text-foreground mb-2">
        <KeyRound className="w-3.5 h-3.5 text-primary" /> {title}
      </p>
      {copyFailed && <p role="alert" className="text-xs">تعذّر النسخ. حدّد الرابط وانسخه يدويًا.</p>}
      <div className="divide-y divide-border">
        {portals.map((key) => {
          const { label, path } = PORTALS[key];
          const url = `${origin}${path}`;
          return (
            <div key={key} className="flex flex-wrap items-center gap-2 py-2 min-w-0">
              <div className="min-w-0 basis-full sm:flex-1">
                <p className="text-[11px] text-muted-foreground">{label}</p>
                <p dir="ltr" className="text-right text-xs font-mono text-foreground break-all select-all">{url}</p>
              </div>
              {pairApps && <button type="button" aria-expanded={expanded === key}
                aria-label={'ربط التطبيق — ' + label}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-border bg-muted px-2.5 text-xs font-medium text-foreground"
                onClick={() => setExpanded(expanded === key ? null : key)}>
                <QrCode className="h-4 w-4" />{expanded === key ? 'إغلاق' : 'ربط التطبيق'}
              </button>}
              <button
                type="button"
                onClick={() => copy(key, url)}
                aria-label={`نسخ رابط تسجيل دخول ${label}`}
                className="shrink-0 inline-flex items-center justify-center gap-1 min-h-[36px] px-2.5 rounded-md border border-border text-xs text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                {copied === key ? <Check className="w-3.5 h-3.5 text-success" /> : <Copy className="w-3.5 h-3.5" />}
                <span className="hidden sm:inline">{copied === key ? 'تم النسخ' : 'نسخ'}</span>
              </button>
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`فتح صفحة تسجيل دخول ${label}`}
                className="shrink-0 inline-flex items-center justify-center min-h-[36px] px-2.5 rounded-md border border-border text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
              {pairApps && expanded === key && <div className="min-w-0 basis-full"><AppPairing portal={key} url={url} /></div>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
