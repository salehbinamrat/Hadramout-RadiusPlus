'use client';

import { useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';

interface PlaneStatus {
  status: 'online' | 'degraded' | 'offline' | 'unconfigured' | 'unverified';
  labelAr: string;
  detail?: string;
  lastActivityAt?: string | null;
}

interface RouterPlanes {
  routerId: string;
  routerName: string;
  nasname: string;
  ipAddress?: string | null;
  authMode: string;
  planes: {
    mikrotikApi: PlaneStatus;
    radiusAuth: PlaneStatus;
    radiusAccounting: PlaneStatus;
    coaDisconnect: PlaneStatus;
  };
}

const BADGE_STYLE: Record<PlaneStatus['status'], string> = {
  online: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  degraded: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
  offline: 'bg-red-500/15 text-red-700 dark:text-red-300 border-red-500/30',
  unconfigured: 'bg-muted text-muted-foreground border-border',
  unverified: 'bg-slate-500/10 text-slate-700 dark:text-slate-300 border-slate-500/30',
};

const PLANE_LABELS: Array<{ key: keyof RouterPlanes['planes']; title: string }> = [
  { key: 'radiusAuth', title: 'مصادقة RADIUS' },
  { key: 'radiusAccounting', title: 'المحاسبة Accounting' },
  { key: 'coaDisconnect', title: 'الفصل والسياسات CoA' },
  { key: 'mikrotikApi', title: 'إدارة MikroTik API' },
];

export default function RadiusConnectionStatusPanel() {
  const { data, status } = useSession();
  if (status !== 'authenticated' || !data?.user?.id) return null;
  return <ConnectionStatus key={JSON.stringify([data.user.id, data.user.role, data.expires])} />;
}

function ConnectionStatus() {
  const [routers, setRouters] = useState<RouterPlanes[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [checkedAt, setCheckedAt] = useState<string | null>(null);

  async function loadStatus() {
    setLoading(true);
    setError('');
    setRouters([]);
    setCheckedAt(null);
    try {
      const res = await fetch('/api/radius/connection-status', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        setError(data?.error || 'تعذر فحص حالات الاتصال.');
        return;
      }
      setRouters(Array.isArray(data.routers) ? data.routers : []);
      setCheckedAt(data.checkedAt || null);
    } catch {
      setError('تعذر الاتصال بالخادم لفحص مستويات RADIUS.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadStatus();
  }, []);

  return (
    <section dir="rtl" className="ao-card p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-bold text-foreground">حالة اتصالات الراوترات المستقلة (RADIUS / API / CoA)</h2>
          <p className="text-xs text-muted-foreground">
            فصل تام بين مصادقة RADIUS والمحاسبة وCoA واتصال إدارة MikroTik API — انقطاع API لا يعطل قبول الكروت عبر RADIUS.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadStatus()}
          disabled={loading}
          className="rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-50"
        >
          {loading ? 'جاري الفحص...' : 'تحديث الحالة'}
        </button>
      </div>

      {error && <p role="alert" className="text-xs text-red-600">{error}</p>}

      {!loading && routers.length === 0 && !error && (
        <p className="text-xs text-muted-foreground">لا توجد راوترات نشطة مسجلة حاليًا.</p>
      )}

      {routers.length > 0 && (
        <div className="grid gap-3 md:grid-cols-2">
          {routers.map((r) => (
            <div key={r.routerId} className="rounded-lg border border-border bg-background/60 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="font-semibold text-sm text-foreground">{r.routerName}</div>
                <span dir="ltr" className="text-xs font-mono text-muted-foreground">
                  {r.ipAddress || r.nasname} ({r.authMode})
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {PLANE_LABELS.map(({ key, title }) => {
                  const plane = r.planes[key];
                  return (
                    <div key={key} className={`rounded-md border px-2.5 py-1.5 text-xs ${BADGE_STYLE[plane.status]}`}>
                      <div className="flex items-center justify-between gap-1 font-medium">
                        <span>{title}</span>
                        <span>{plane.labelAr}</span>
                      </div>
                      {plane.detail && (
                        <div className="mt-0.5 break-words text-[11px] opacity-80">
                          {plane.detail}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {checkedAt && (
        <div className="text-[11px] text-muted-foreground">
          آخر فحص: <span dir="ltr">{new Date(checkedAt).toLocaleString('en-GB')}</span>
        </div>
      )}
    </section>
  );
}
