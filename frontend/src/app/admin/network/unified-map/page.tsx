'use client';

import React, { Suspense, useState, useMemo, useEffect, useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import { collectMapPages, createMapPages, MapChanged, needsMapReset } from './map-pages';
import { useTranslation } from '@/hooks/useTranslation';
import { useAdminPermissions } from '@/app/admin/admin-context';
import dynamic from 'next/dynamic';
import { X, SlidersHorizontal, ChevronDown, Loader2, Eye, EyeOff, Navigation } from 'lucide-react';
import { cn } from '@/lib/utils';
import FilterPanel from '@/components/network/FilterPanel';
import NetworkNodePanel from '@/components/network/NetworkNodePanel';
import type { ConnectionLine, BasemapKey, MapEntity } from '@/components/network/UnifiedNetworkMap';
import { apiAdmin } from '@/lib/api';

// Dynamic imports (client-side only) - prevents Lucide icon hydration mismatch
const UnifiedNetworkMap = dynamic(
  () => import('@/components/network/UnifiedNetworkMap'),
  { ssr: false }
);

export default function UnifiedMapPage() {
  return <Suspense fallback={<p role="status">جارٍ فتح الخريطة…</p>}><MapScope /></Suspense>;
}

function MapScope() {
  const permissions = useAdminPermissions();
  const routerId = useSearchParams().get('routerId')?.trim() || '';
  if (!permissions.includes('network.view')) {
    return <p role="status" className="ao-card p-4" dir="rtl">الخريطة تتطلب صلاحية عرض الشبكة في موقعك.</p>;
  }
  const customers = permissions.includes('customers.view');
  return <ScopedMap key={JSON.stringify([routerId, customers])} routerId={routerId} customers={customers} canReadSettings={permissions.includes('settings.view')} />;
}

function ScopedMap({ customers, canReadSettings, routerId }: { routerId: string; customers: boolean; canReadSettings: boolean }) {
  const { t } = useTranslation();

  const [filters, setFilters] = useState({
    types: ['ROUTER', 'OLT', 'OTB', 'JOINT_CLOSURE', 'ODC', 'ODP', 'CUSTOMER'],
    status: ['active', 'inactive', 'maintenance', 'damaged', 'isolated', 'offline'],
    search: '',
  });

  const [entities, setEntities] = useState<MapEntity[]>([]);
  const [selectedEntity, setSelectedEntity] = useState<MapEntity | null>(null);

  // ── Connection lines state ─────────────────────────────────────────────
  const [connections, setConnections] = useState<ConnectionLine[]>([]);
  const [showConnections, setShowConnections] = useState(true);

  // ── Basemap (rendered in the shared top toolbar) ────
  const [mapLayer, setMapLayer] = useState<BasemapKey>('street');

  // Mobile UI state
  const [showPanel, setShowPanel] = useState(false);
  const [showLegend, setShowLegend] = useState(false);

  // My Location state
  const [locatingUser, setLocatingUser] = useState(false);
  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number } | null>(null);

  const detectUserLocation = () => {
    if (!navigator.geolocation) return;
    setLocatingUser(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const loc = { lat: coords.latitude, lng: coords.longitude };
        setUserLocation(loc);
        setLocatingUser(false);
      },
      () => { setLocatingUser(false); },
      { enableHighAccuracy: true, timeout: 30000, maximumAge: 60000 },
    );
  };

  const [state, setState] = useState<'loading' | 'partial' | 'ready' | 'error'>('loading');
  const [lines, setLines] = useState<'hidden' | 'loading' | 'ready' | 'error'>('hidden');
  const [refresh, setRefresh] = useState(0);
  const [loaded, setLoaded] = useState(0);
  const [total, setTotal] = useState<number | null>(null);
  const [message, setMessage] = useState('');
  const checkpoint = useRef(createMapPages(customers));
  useEffect(() => {
    const request = new AbortController();
    const { signal } = request;
    const pages = checkpoint.current;
    async function load() {
      setState('loading');
      setLines('hidden');
      setConnections([]);
      setMessage('');
      try {
        const result = await collectMapPages(pages, routerId, signal, setLoaded);
        if (signal.aborted) return;
        setEntities(result.points);
        setTotal(result.total);
        if (result.failures.length) {
          setMessage('تعذّر تحميل ' + result.failures.join(' • '));
          setState(result.points.length ? 'partial' : 'error');
          return;
        }
        setState('ready');
        if (pages.connections) {
          setLines('loading');
          try {
            const data = await apiAdmin<{ connections: ConnectionLine[]; scopeToken: string }>(
              '/api/network/connections', { signal, cache: 'no-store' },
            );
            if (signal.aborted) return;
            if (data.scopeToken !== pages.scopeToken) throw new MapChanged();
            if (!Array.isArray(data.connections)) throw new Error();
            setConnections(data.connections);
            setLines('ready');
          } catch (error) {
            if (needsMapReset(error)) throw error;
            if (!signal.aborted) setLines('error');
          }
        }
      } catch (error) {
        if (signal.aborted) return;
        request.abort();
        checkpoint.current = createMapPages(customers);
        setEntities([]);
        setSelectedEntity(null);
        setTotal(null);
        setLoaded(0);
        setMessage(error instanceof MapChanged
          ? 'تغيّر نطاق الخريطة أو لم تتطابق الصفحات. أعد تحميل البيانات من البداية.'
          : 'تعذّر التحقق من صلاحيات عرض الخريطة.');
        setState('error');
      }
    }
    void load();
    return () => request.abort();
  }, [customers, routerId, refresh]);

  // ── Statistics ─────────────────────────────────────────────────────────
  const statistics = useMemo(() => {
    const s = { router: 0, olt: 0, otb: 0, jc: 0, odc: 0, odp: 0, customers: 0, active: 0, issues: 0 };
    entities.forEach(e => {
      if (e.type === 'ROUTER') s.router++;
      else if (e.type === 'OLT') s.olt++;
      else if (e.type === 'OTB') s.otb++;
      else if (e.type === 'JOINT_CLOSURE') s.jc++;
      else if (e.type === 'ODC') s.odc++;
      else if (e.type === 'ODP') s.odp++;
      else if (e.type === 'CUSTOMER') s.customers++;
      if (e.status === 'active') s.active++;
      else if (['inactive', 'maintenance', 'damaged', 'isolated', 'offline'].includes(e.status)) s.issues++;
    });
    return s;
  }, [entities]);

  // ── Handlers ───────────────────────────────────────────────────────────
  const handleEntityClick = (entity: MapEntity) => {
    setSelectedEntity(entity);
    setShowPanel(false);
  };

  return (
    <div className="fixed inset-x-0 bottom-0 top-[44px] lg:left-64 flex flex-col bg-card z-10">
      {/* Page Header */}
      <div className="bg-card border-b border-border px-4 py-3 shrink-0 flex items-center gap-3">
        <div className="flex-1 min-w-0">
          <h1 className="salfanet-page-title truncate text-foreground tracking-tight">{t('network.unifiedMap.title')}</h1>
          <p className="text-muted-foreground mt-1 text-xs">الخريطة للعرض فقط. تعديل نقاط الألياف غير مدعوم في هذا الإصدار.
            {!customers && ' عرض المشتركين يتطلب صلاحية إضافية.'}
            {state === 'ready' && lines === 'hidden' && ' خطوط الربط تتطلب صلاحية جميع المواقع.'}
            {lines === 'error' && ' تعذّر تحميل خطوط الربط.'}
          </p>
          <div role={state === 'error' || state === 'partial' ? 'alert' : 'status'}
            className="mt-1 flex flex-wrap items-center gap-2 text-xs" dir="rtl">
            {state === 'loading' && <span>جارٍ تحميل الخريطة… {loaded}</span>}
            {state === 'ready' && <span>اكتمل تحميل {entities.length} من {total} نقطة</span>}
            {state === 'partial' && <span className="font-bold">عرض جزئي · {entities.length}{total !== null && ' من ' + total} نقطة</span>}
            {message && <span>{message}</span>}
            {(state === 'partial' || state === 'error' || lines === 'error') &&
              <button className="rounded border border-border px-3 py-2 underline" onClick={() => setRefresh(n => n + 1)}>
                {lines === 'error' ? 'إعادة تحميل الخطوط' : state === 'partial' ? 'استئناف التحميل' : 'إعادة المحاولة'}
              </button>}
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex flex-1 min-h-0 overflow-hidden relative">

        {/* Mobile backdrop - tap to close panel */}
        {showPanel && (
          <div
            className="lg:hidden absolute inset-0 bg-black/40 z-[540]"
            onClick={() => setShowPanel(false)}
          />
        )}

        {/* Filter Sidebar - desktop always visible, mobile slide-in drawer */}
        <div className={cn(
          'bg-muted border-r border-border overflow-y-auto p-4',
          'lg:w-72 lg:shrink-0 lg:relative lg:z-auto lg:translate-x-0',
          'absolute inset-y-0 left-0 w-72 z-[550] transition-transform duration-300',
          showPanel ? 'translate-x-0 shadow-lg' : '-translate-x-full lg:translate-x-0',
        )}>
          <div className="flex items-center justify-between lg:hidden mb-3 pb-3 border-b border-border">
            <span className="font-semibold text-foreground text-sm">
              {t('network.unifiedMap.statisticsTitle')} & Filter
            </span>
            <button onClick={() => setShowPanel(false)} className="p-1.5 hover:bg-gray-200 dark:hover:bg-gray-700 rounded text-gray-500" aria-label="إغلاق">
              <X className="w-4 h-4" />
            </button>
          </div>
          <FilterPanel filters={filters} onFilterChange={setFilters} statistics={statistics} />
        </div>

        {/* Map area */}
        <div className="flex-1 relative overflow-hidden">
          {state !== 'error' && (state !== 'loading' || entities.length > 0) && <UnifiedNetworkMap
            entities={entities}
            canReadSettings={canReadSettings}
            filters={filters}
            onEntityClick={handleEntityClick}
            connections={connections}
            showConnections={showConnections}
            flyToLocation={userLocation}
            userLocation={userLocation}
            mapLayer={mapLayer}
          />}

          {/* Mobile: Filter panel toggle */}
          <div className="lg:hidden absolute top-2 left-2 z-[600]">
            <button
              onClick={() => setShowPanel(v => !v)}
              className={cn(
                'flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 shadow-lg text-xs font-medium border transition-colors',
                showPanel
                  ? 'bg-blue-600 text-white border-blue-700'
                  : 'bg-card text-muted-foreground border-border',
              )}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              Filter
            </button>
          </div>

          {/* ── Top-right toolbar ───────────────────────────────────────── */}
          <div className="absolute top-2 right-2 sm:top-4 sm:right-4 z-[600] flex items-center gap-2">
            {/* Basemap selector */}
            <select
              value={mapLayer}
              onChange={(e) => setMapLayer(e.target.value as BasemapKey)}
              title="تغيير عرض الخريطة"
              aria-label="تغيير عرض الخريطة"
              className="px-2.5 py-2 rounded-lg text-sm font-medium shadow-lg border bg-card text-muted-foreground border-border"
            >
              <option value="street">Street</option>
              <option value="satellite">Satellite</option>
              <option value="topo">Topo</option>
              <option value="dark">Dark</option>
            </select>
            {/* My Location */}
            <button
              onClick={detectUserLocation}
              disabled={locatingUser}
              title="My Location"
              className="flex items-center gap-1.5 px-2.5 py-2 rounded-lg text-sm font-medium shadow-lg transition border bg-card text-muted-foreground border-border hover:bg-muted disabled:opacity-60"
            >
              {locatingUser ? <Loader2 className="w-4 h-4 animate-spin" /> : <Navigation className="w-4 h-4" />}
            </button>
            {/* Show/Hide connections toggle */}
            {lines === 'ready' && <button
              onClick={() => setShowConnections(v => !v)}
              title={showConnections ? 'إخفاء خطوط الربط' : 'إظهار خطوط الربط'}
              className={cn(
                'flex items-center gap-1.5 px-2.5 py-2 rounded-lg text-sm font-medium shadow-lg transition border',
                showConnections
                  ? 'bg-card text-muted-foreground border-border'
                  : 'bg-gray-200 dark:bg-gray-700 text-muted-foreground/70 border-border',
              )}
            >
              {showConnections ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
            </button>}

          </div>

          {/* Legend - collapsible on mobile, always expanded on desktop */}
          <div className="absolute bottom-4 left-4 bg-white/95 dark:bg-gray-800/90 backdrop-blur rounded-lg shadow-lg text-xs z-[500] min-w-[180px]">
            <button
              onClick={() => setShowLegend(v => !v)}
              className="flex items-center justify-between w-full px-3 py-2 gap-2"
            >
              <span className="text-foreground font-bold">{t('network.unifiedMap.legend')}</span>
              <ChevronDown className={cn(
                'w-3.5 h-3.5 text-gray-400 transition-transform lg:hidden',
                showLegend ? 'rotate-180' : ''
              )} />
            </button>
            <div className={cn(
              'overflow-hidden transition duration-200',
              showLegend ? 'max-h-60' : 'max-h-0 lg:max-h-60',
            )}>
              <div className="px-3 pb-2.5 space-y-1 border-t border-gray-200/60 dark:border-gray-700/60 pt-1.5">
                {[
                  ['⬟', 'text-primary', 'OLT - Optical Line Terminal'],
                  ['◆', 'text-primary', 'JC - Joint Closure'],
                  ['◇', 'text-blue-500', 'OTB - Optical Terminal Box'],
                  ['■', 'text-cyan-500', 'ODC - Optical Distribution Cabinet'],
                  ['▲', 'text-green-500', 'ODP - Optical Distribution Point'],
                  ['●', 'text-green-500', 'Active Customer'],
                  ['●', 'text-red-500', 'Isolated Customer'],
                ].map(([icon, cls, label]) => (
                  <div key={label} className="flex items-center gap-1.5">
                    <span className={cls}>{icon}</span>
                    <span className="text-muted-foreground">{label}</span>
                  </div>
                ))}
                {/* Connection line legend */}
                <div className="border-t border-gray-200/60 dark:border-gray-700/60 mt-1.5 pt-1.5">
                  <span className="text-muted-foreground/70 font-semibold text-[11px]">الربط</span>
                  {[
                    ['#6366f1', 'OLT → OTB/ODC/ODP'],
                    ['#3b82f6', 'OTB → ODC'],
                    ['#a855f7', 'OTB → JC (Feeder)'],
                    ['#8b5cf6', 'JC → JC (Branch)'],
                    ['#06b6d4', 'JC/ODC → ODP'],
                    ['#22c55e', 'ODC → ODP'],
                    ['#84cc16', 'ODP → ODP'],
                  ].map(([color, label]) => (
                    <div key={label} className="flex items-center gap-1.5">
                      <div className="w-4 h-0.5 rounded" style={{ backgroundColor: color as string }} />
                      <span className="text-muted-foreground">{label}</span>
                    </div>
                  ))}
                  {connections.length > 0 && (
                    <p className="text-[11px] text-gray-400 mt-1">{connections.length} اتصال (الخط المتقطع = تلقائي من البيانات)</p>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Node details */}
        {selectedEntity && (
          <NetworkNodePanel
            entity={selectedEntity}
            onClose={() => setSelectedEntity(null)}
          />
        )}

      </div>
    </div>
  );
}


