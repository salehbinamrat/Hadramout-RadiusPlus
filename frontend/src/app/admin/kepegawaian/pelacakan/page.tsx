'use client';

import { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { LocateFixed, RefreshCw, Loader2, BatteryLow } from 'lucide-react';
import { LoadError } from '@/components/kepegawaian/LoadError';
import { useApiQuery } from '@/lib/api/hooks';
import { PageHeader, Panel, StatusPill, StatStrip, EmptyState, btnIcon, inputCls } from '@/components/kepegawaian/ui';
import {
  EMPLOYEE_TYPE_LABEL,
  type EmployeeListResponse,
  type LivePerson,
  type TrailResponse,
} from '@/types/api/kepegawaian';

const TrackingMap = dynamic(() => import('@/components/kepegawaian/TrackingMap'), {
  ssr: false,
  loading: () => <div className="h-full min-h-[360px] flex items-center justify-center"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>,
});

import type { MyLocation } from '@/components/kepegawaian/TrackingMap';

const ADEN_MS = 3 * 3600000;
const todayWib = () => new Date(Date.now() + ADEN_MS).toISOString().slice(0, 10);
const hhmm = (iso: string) => new Date(new Date(iso).getTime() + ADEN_MS).toISOString().slice(11, 16);

const STATUS_UI = {
  ONLINE: { label: 'متصل', tone: 'good' },
  OFFLINE: { label: 'لا توجد إشارة', tone: 'neutral' },
  BREAK: { label: 'استراحة', tone: 'warn' },
} as const;

export default function PelacakanPage() {
  const { data, isLoading: loading, error: loadError, refetch, isFetching } = useApiQuery<{ people: LivePerson[]; staleMinutes: number }>(
    '/api/admin/tracking/live',
    { refetchInterval: 30000, staleTime: 10000 },
  );
  const { data: empData } = useApiQuery<EmployeeListResponse>('/api/admin/employees', { staleTime: 60000 });
  const people = data?.people || [];

  // Posisi admin sendiri, dari GPS/peramban perangkat yang membuka halaman ini.
  // Hanya ditampilkan di layar ini; tidak dikirim atau disimpan ke server.
  const [me, setMe] = useState<MyLocation | null>(null);
  const [meError, setMeError] = useState('');
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) { setMeError('المتصفح لا يدعم تحديد الموقع'); return; }
    if (!window.isSecureContext) { setMeError('تحديد الموقع يحتاج اتصال HTTPS موثوقًا أو localhost'); return; }
    const id = navigator.geolocation.watchPosition(
      (pos) => { setMeError(''); setMe({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy ?? null }); },
      (err) => { setMe(null); setMeError(err.code === 1 ? 'تم رفض إذن الموقع في المتصفح' : 'موقعي غير متاح الآن'); },
      { enableHighAccuracy: true, maximumAge: 15000, timeout: 20000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, []);

  const [selected, setSelected] = useState<string | null>(null);
  const [histEmployee, setHistEmployee] = useState('');
  const [histDate, setHistDate] = useState(todayWib());

  const livePerson = people.find((p) => p.employeeId === selected) || null;
  const trailPath = histEmployee
    ? `/api/admin/tracking/trail?employeeId=${histEmployee}&date=${histDate}`
    : livePerson
      ? `/api/admin/tracking/trail?attendanceId=${livePerson.attendanceId}`
      : '';
  const { data: trail, isLoading: trailLoading } = useApiQuery<TrailResponse>(trailPath || '/api/admin/tracking/trail?none=1', {
    enabled: !!trailPath,
    refetchInterval: histEmployee ? undefined : 30000,
    staleTime: 10000,
  });
  const trailPoints = trailPath ? trail?.points || [] : [];

  const trackable = useMemo(() => (empData?.employees || []).filter((e) => e.trackingEnabled), [empData]);
  const counts = useMemo(() => ({
    online: people.filter((p) => p.status === 'ONLINE').length,
    brk: people.filter((p) => p.status === 'BREAK').length,
    off: people.filter((p) => p.status === 'OFFLINE').length,
  }), [people]);

  const pickPerson = (id: string) => {
    setHistEmployee('');
    setSelected((cur) => (cur === id ? null : id));
  };

  return (
    <div dir="rtl" className="space-y-5">
      <PageHeader
        title="تتبع الموظفين"
        description="مواقع الفنيين والمحصلين أثناء الدوام فقط، بموافقتهم، ويتوقف التتبع أثناء الاستراحة."
        actions={
          <button onClick={() => refetch()} aria-label="إعادة التحميل" className={btnIcon}>
            <RefreshCw className={`h-4 w-4 ${isFetching ? 'animate-spin' : ''}`} />
          </button>
        }
      />
      <LoadError error={loadError} onRetry={() => refetch()} />

      <StatStrip
        items={[
          { label: 'متصل', value: counts.online, tone: 'good' },
          { label: 'استراحة', value: counts.brk, tone: 'warn' },
          { label: 'لا توجد إشارة', value: counts.off, tone: 'neutral' },
          { label: 'موقعي', value: <span className="flex items-center gap-1.5 text-sm font-medium"><LocateFixed className="h-4 w-4 text-muted-foreground" />{me ? 'متاح' : meError || 'جارٍ تحديد الموقع...'}</span> },
        ]}
      />

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-end">
        <select value={histEmployee} onChange={(e) => { setHistEmployee(e.target.value); setSelected(null); }} aria-label="سجل مسار الموظف" className={`${inputCls} sm:w-60`}>
          <option value="">عرض سجل المسار</option>
          {trackable.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
        </select>
        {histEmployee && <input type="date" value={histDate} max={todayWib()} onChange={(e) => setHistDate(e.target.value)} aria-label="تاريخ المسار" className={`${inputCls} sm:w-44`} />}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <Panel className="h-[380px] overflow-hidden lg:h-[580px]">
          <TrackingMap me={me} people={people} selectedId={selected} trail={trailPoints} onSelect={pickPerson} />
        </Panel>

        <Panel title={`على رأس العمل (${people.length})`} className="flex max-h-[580px] flex-col overflow-hidden">
          <div className="min-h-0 flex-1 overflow-y-auto">
            {loading ? (
              <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
            ) : people.length === 0 ? (
              <EmptyState title="لا يوجد موظفون على رأس العمل" hint="يظهر الموظفون هنا بعد تسجيل الحضور وتفعيل التتبع." />
            ) : (
              <ul className="divide-y divide-border">
                {people.map((p) => {
                  const ui = STATUS_UI[p.status];
                  const lowBattery = p.position?.battery !== null && p.position?.battery !== undefined && p.position.battery <= 15;
                  return (
                    <li key={p.employeeId}>
                      <button
                        onClick={() => pickPerson(p.employeeId)}
                        aria-pressed={selected === p.employeeId}
                        className={`w-full px-4 py-3 text-start transition-colors ${selected === p.employeeId ? 'bg-primary/5' : 'hover:bg-muted/50'}`}
                      >
                        <div className="flex items-center justify-between gap-3">
                          <span className="truncate text-sm font-medium text-foreground">{p.name}</span>
                          <StatusPill tone={ui.tone}>{ui.label}</StatusPill>
                        </div>
                        <div className="mt-0.5 text-xs text-muted-foreground">
                          {({ TECHNICIAN: 'فني', COLLECTOR: 'محصل', OFFICE: 'موظف مكتب' } as const)[p.employeeType] || EMPLOYEE_TYPE_LABEL[p.employeeType]}{p.shiftName ? ` · ${p.shiftName}` : ''}{p.checkInAt ? ` · الحضور ${hhmm(p.checkInAt)}` : ''}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                          <span>{p.lastSeenMinutes === null ? 'لا توجد نقطة موقع بعد' : `آخر تحديث قبل ${p.lastSeenMinutes} دقيقة`}</span>
                          {lowBattery && <span className="flex items-center gap-1 text-red-700 dark:text-red-400"><BatteryLow className="h-3.5 w-3.5" />البطارية {p.position!.battery}%</span>}
                          {p.position?.flag && <span className="text-violet-700 dark:text-violet-400">{p.position.flag === 'MOCK' ? 'موقع مشتبه في تزويره' : 'قفزة موقع'}</span>}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          {trailPath && (
            <p className="border-t border-border px-4 py-2.5 text-xs text-muted-foreground">
              {trailLoading ? 'جارٍ تحميل المسار...' : trailPoints.length === 0 ? 'لا توجد نقاط مسار خلال هذه الوردية.' : `${trailPoints.length} نقطة مسار. النقاط البنفسجية تحتاج إلى مراجعة.`}
            </p>
          )}
        </Panel>
      </div>
    </div>
  );
}
