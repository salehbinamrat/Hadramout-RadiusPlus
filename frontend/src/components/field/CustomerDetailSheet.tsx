'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { X, Phone, MessageCircle, Navigation, MapPin, Copy, Check, ExternalLink, Map as MapIcon, LocateFixed, Loader2 } from 'lucide-react';
import { formatWIB } from '@/lib/timezone';
import { StatusPill, customerStatus, ui, fmtRp } from '@/components/collector/ui';
import { mapsLinks } from './CustomerMap';
import { storedCustomerWhatsAppLink } from '@/lib/customer-support-whatsapp';
import { parseCustomerCoordinates, validCustomerCoordinates } from '@/lib/customer-map-coordinates';
import { cn } from '@/lib/utils';

const MapPicker = dynamic(() => import('@/components/MapPicker'), { ssr: false });

export interface DetailCustomer {
  id: string;
  name: string | null;
  username: string;
  customerId?: string | null;
  status: string;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  expiredAt?: string | null;
  installDate?: string | null;
  createdAt?: string | null;
  subscriptionType?: string | null;
  connectionType?: string | null;
  profile?: { name: string; price: number; downloadSpeed?: number; uploadSpeed?: number } | null;
  area?: { name: string } | null;
  router?: { name: string } | null;
}

const fmtDate = (d?: string | null) => (d ? formatWIB(d, 'dd MMM yyyy') : '-');

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-1.5">
      <dt className="text-sm text-muted-foreground shrink-0">{label}</dt>
      <dd className="text-sm text-foreground text-right min-w-0 break-words">{children}</dd>
    </div>
  );
}

/**
 * Everything a collector or technician needs about one customer in the
 * field, with the location on a map and a route to it. `children` adds a
 * portal-specific section (the collector's invoices, for example).
 */
interface CustomerDetailProps {
  customer: DetailCustomer;
  onClose: () => void;
  /** Message typed into WhatsApp; defaults to a greeting with the customer's name. */
  waText?: string;
  /** Extra buttons next to Telepon / WhatsApp (e.g. Tagih). */
  actions?: ReactNode;
  children?: ReactNode;
  /** When given, the location can be changed here (Pilih di Peta / GPS Auto), like the admin's detail. */
  onSaveLocation?: (lat: number, lng: number) => Promise<void>;
}

// Customer identity owns pending edits, GPS requests and clipboard feedback.
export default function CustomerDetailSheet(props: CustomerDetailProps) {
  return <CustomerDetailContent key={props.customer.id} {...props} />;
}

function CustomerDetailContent({ customer, onClose, actions, children, onSaveLocation, waText }: CustomerDetailProps) {
  const [copied, setCopied] = useState<'ok' | 'fail' | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  // A picked point waits here until Simpan, so a mis-tap never overwrites the saved one.
  const [pending, setPending] = useState<{ lat: number; lng: number; accuracy?: number } | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [gpsState, setGpsState] = useState<'idle' | 'reading' | string>('idle');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const gpsGeneration = useRef(0);
  const saveLock = useRef(false);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; ++gpsGeneration.current; };
  }, []);

  const invalidateGps = () => {
    ++gpsGeneration.current;
    setGpsState('idle');
  };

  const st = customerStatus(customer.status);
  // Coordinates can arrive as strings (older API builds, form input); doing
  // arithmetic on a string concatenates, which threw the map off its pin.
  const savedPoint = parseCustomerCoordinates(customer.latitude, customer.longitude);
  const point = pending ? parseCustomerCoordinates(pending.lat, pending.lng) : savedPoint;
  const lat = point?.lat ?? null;
  const lng = point?.lng ?? null;
  const hasPoint = point !== null;
  const whatsappHref = storedCustomerWhatsAppLink(customer.phone, waText ?? `مرحبًا ${(customer.name || '').trim() || customer.username}،\n\n`);
  const coords = hasPoint ? `${lat!.toFixed(6)}, ${lng!.toFixed(6)}` : '';
  const links = hasPoint ? mapsLinks(lat!, lng!) : null;
  // OpenStreetMap embed (as in the admin), framed tightly around the pin so it sits in the middle.
  const osmSrc = hasPoint
    ? `https://www.openstreetmap.org/export/embed.html?bbox=${(lng! - 0.003).toFixed(6)}%2C${(lat! - 0.002).toFixed(6)}%2C${(lng! + 0.003).toFixed(6)}%2C${(lat! + 0.002).toFixed(6)}&layer=mapnik&marker=${lat!.toFixed(6)}%2C${lng!.toFixed(6)}`
    : '';

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !pickerOpen && !saveLock.current) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, pickerOpen]);

  // Phone GPS needs a secure page (HTTPS); say so instead of failing silently.
  const readGps = () => {
    if (!onSaveLocation || saveLock.current || pickerOpen) return;
    const request = ++gpsGeneration.current;
    const isCurrent = () => mounted.current && request === gpsGeneration.current && !saveLock.current;
    setSaveError(null);
    if (!window.isSecureContext || !navigator.geolocation) {
      setGpsState('يتطلب تحديد الموقع اتصال HTTPS. استخدم اختيار الموقع على الخريطة.');
      return;
    }
    setGpsState('reading');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!isCurrent()) return;
        if (!validCustomerCoordinates(pos.coords.latitude, pos.coords.longitude)) {
          setGpsState('إحداثيات GPS غير صالحة.');
          return;
        }
        setPending({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy });
        setGpsState('idle');
      },
      (err) => {
        if (!isCurrent()) return;
        setGpsState(err.code === err.PERMISSION_DENIED ? 'تم رفض إذن الموقع. اسمح بالوصول إلى الموقع ثم حاول مجددًا.'
          : err.code === err.TIMEOUT ? 'انتهت مهلة GPS. حاول في مكان مفتوح.'
          : 'تعذر تحديد الموقع عبر GPS.');
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  };

  const save = async () => {
    if (!pending || !onSaveLocation || saveLock.current) return;
    if (!validCustomerCoordinates(pending.lat, pending.lng)) {
      setSaveError('الإحداثيات غير صالحة.');
      return;
    }
    invalidateGps();
    saveLock.current = true;
    setSaving(true);
    setSaveError(null);
    try {
      await onSaveLocation(pending.lat, pending.lng);
      if (mounted.current) setPending(null);
    } catch (e: unknown) {
      if (mounted.current) setSaveError(e instanceof Error ? e.message : 'تعذر حفظ الموقع');
    } finally {
      saveLock.current = false;
      if (mounted.current) setSaving(false);
    }
  };

  // navigator.clipboard exists only on HTTPS; installs opened over plain
  // http fall back to a hidden textarea and execCommand.
  const copy = async () => {
    let ok = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(coords);
        ok = true;
      } else {
        const ta = document.createElement('textarea');
        ta.value = coords;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        ta.remove();
      }
    } catch {
      ok = false;
    }
    setCopied(ok ? 'ok' : 'fail');
    setTimeout(() => setCopied(null), 2000);
  };

  const speed = customer.profile?.downloadSpeed ? ` · ${customer.profile.downloadSpeed}/${customer.profile.uploadSpeed ?? '-'} Mbps` : '';

  return (
    // Compact: a centred dialog on wide screens, a bottom sheet on phones;
    // never taller than 85% of the screen.
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="customer-detail-title">
      <button type="button" aria-label="إغلاق" className="absolute inset-0 bg-black/50" onClick={onClose} disabled={saving} />
      <div className="relative w-full sm:max-w-[480px] md:max-w-[860px] max-h-[85dvh] sm:max-h-[calc(100dvh-4rem)] overflow-y-auto rounded-t-2xl sm:rounded-2xl border border-border bg-card pb-[env(safe-area-inset-bottom)]">
        <div className="sticky top-0 z-10 bg-card border-b border-border pl-5 pr-2 py-3 flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 min-w-0">
              <h3 id="customer-detail-title" className="text-sm font-bold text-foreground truncate">{customer.name || customer.username}</h3>
              <StatusPill tone={st.tone}>{st.label}</StatusPill>
            </div>
            <p className="text-xs text-muted-foreground truncate">{[customer.customerId, customer.username].filter(Boolean).join(' · ')}</p>
          </div>
          {customer.phone && (
            <>
              {/* Labelled from sm up; on a phone the header has room for icons only. */}
              <a href={`tel:${customer.phone}`} aria-label="اتصال بالمشترك" title={`اتصال ${customer.phone}`} className="h-[40px] pointer-coarse:h-[44px] min-w-[40px] pointer-coarse:min-w-[44px] sm:px-3 shrink-0 inline-flex items-center justify-center gap-1.5 rounded-xl border border-border text-xs font-medium hover:bg-muted text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600">
                <Phone className="w-4 h-4" /><span className="hidden sm:inline">اتصال</span>
              </a>
              {whatsappHref ? <a href={whatsappHref} target="_blank" rel="noopener noreferrer" aria-label="واتساب المشترك" title={`واتساب ${customer.phone}`} className="h-[40px] pointer-coarse:h-[44px] min-w-[40px] pointer-coarse:min-w-[44px] sm:px-3 shrink-0 inline-flex items-center justify-center gap-1.5 rounded-xl border border-border text-xs font-medium hover:bg-muted text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600">
                <MessageCircle className="w-4 h-4 text-emerald-700 dark:text-emerald-400" /><span className="hidden sm:inline">واتساب</span>
              </a> : <span title="يتطلب واتساب رقمًا دوليًا صريحًا (+ أو 00)." className="text-xs text-muted-foreground">رقم واتساب غير مؤكد</span>}
            </>
          )}
          <button ref={closeRef} type="button" onClick={onClose} disabled={saving} aria-label="إغلاق التفاصيل" className="h-[40px] pointer-coarse:h-[44px] w-[40px] pointer-coarse:w-[44px] shrink-0 flex items-center justify-center rounded-xl hover:bg-muted text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Wide screens: map on the left, details on the right, so the dialog
            stays short enough to see whole. Phones: one column. */}
        <div className="px-5 py-4 grid gap-5 md:grid-cols-2 md:gap-6">
          {actions && <div className="flex md:col-span-2">{actions}</div>}

          {/* Same layout as the admin's customer detail: address, latitude and
              longitude, a map with a pin on the customer, then the link out. */}
          <section aria-labelledby="loc-title" className="min-w-0">
            <div className="flex items-center justify-between gap-2 mb-2">
              <h4 id="loc-title" className="text-sm font-semibold text-foreground">الموقع الجغرافي</h4>
              {onSaveLocation && (
                <div className="flex items-center gap-1">
                  <button type="button" onClick={() => { invalidateGps(); setSaveError(null); setPickerOpen(true); }} disabled={saving} className="h-[36px] pointer-coarse:h-[44px] px-2.5 inline-flex items-center gap-1.5 rounded-lg text-xs font-medium text-blue-700 dark:text-blue-400 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600">
                    <MapIcon className="w-4 h-4" /> اختيار على الخريطة
                  </button>
                  <button type="button" onClick={readGps} disabled={saving || pickerOpen || gpsState === 'reading'} className="h-[36px] pointer-coarse:h-[44px] px-2.5 inline-flex items-center gap-1.5 rounded-lg text-xs font-medium text-blue-700 dark:text-blue-400 hover:bg-muted disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600">
                    {gpsState === 'reading' ? <Loader2 className="w-4 h-4 animate-spin" /> : <LocateFixed className="w-4 h-4" />} تحديد GPS
                  </button>
                </div>
              )}
            </div>
            {customer.address && <p className="text-sm text-muted-foreground mb-2 flex items-start gap-2"><MapPin className="w-4 h-4 mt-0.5 shrink-0" />{customer.address}</p>}
            {onSaveLocation && (
              <div className="mb-2 space-y-2">
                {gpsState !== 'idle' && gpsState !== 'reading' && (
                  <p className="text-sm text-amber-700 dark:text-amber-400" role="status">{gpsState}</p>
                )}
                {pending && (
                  <div className="rounded-xl border border-blue-600/40 bg-blue-600/10 p-3" role="status">
                    <p className="text-sm font-semibold text-foreground">الموقع الجديد غير محفوظ</p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      تحقق من النقطة على الخريطة.{pending.accuracy ? ` دقة GPS نحو ${Math.round(pending.accuracy)} m.` : ''}
                      {savedPoint ? ` الموقع السابق: ${savedPoint.lat.toFixed(6)}, ${savedPoint.lng.toFixed(6)}.` : ''}
                    </p>
                    {saveError && <p className="text-sm text-red-700 dark:text-red-400 mt-2" role="alert">{saveError}</p>}
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <button type="button" onClick={() => { invalidateGps(); setPending(null); setSaveError(null); }} disabled={saving} className={ui.btnSecondary}>إلغاء</button>
                      <button type="button" onClick={save} disabled={saving} className={ui.btnPrimary}>
                        {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} حفظ الموقع
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
            {hasPoint && links ? (
              // One card: the admin's OpenStreetMap preview with the pin, then
              // latitude / longitude once, with copy and Google Maps beside them.
              <div className={cn('rounded-xl overflow-hidden border', pending ? 'border-blue-600/60' : 'border-border')}>
                <iframe
                  key={osmSrc}
                  src={osmSrc}
                  className="w-full h-52 border-0 block"
                  title={`خريطة موقع ${customer.name || customer.username}`}
                  loading="lazy"
                  referrerPolicy="no-referrer"
                />
                <div className="flex items-center gap-1 pl-3 pr-1 py-1 border-t border-border bg-muted/40">
                  <dl className="flex-1 min-w-0 grid grid-cols-2 gap-x-3 font-mono text-xs tabular-nums">
                    <div className="min-w-0"><dt className="sr-only">خط العرض</dt><dd aria-label="خط العرض" className="text-foreground truncate"><span className="text-muted-foreground">Lat </span>{lat!.toFixed(6)}</dd></div>
                    <div className="min-w-0"><dt className="sr-only">خط الطول</dt><dd aria-label="خط الطول" className="text-foreground truncate"><span className="text-muted-foreground">Lng </span>{lng!.toFixed(6)}</dd></div>
                  </dl>
                  <button type="button" onClick={copy} aria-label={copied === 'ok' ? 'تم نسخ الإحداثيات' : 'نسخ الإحداثيات'} title="نسخ الإحداثيات" className="h-[40px] w-[40px] pointer-coarse:h-[44px] pointer-coarse:w-[44px] shrink-0 flex items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600">
                    {copied === 'ok' ? <Check className="w-4 h-4 text-emerald-700 dark:text-emerald-400" /> : <Copy className="w-4 h-4" />}
                  </button>
                  <a href={links.view} target="_blank" rel="noopener noreferrer" aria-label="فتح في خرائط Google" title="فتح في خرائط Google" className="h-[40px] w-[40px] pointer-coarse:h-[44px] pointer-coarse:w-[44px] shrink-0 flex items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600">
                    <ExternalLink className="w-4 h-4" />
                  </a>
                </div>
                {copied === 'fail' && <p className="px-3 pb-2 text-xs text-amber-700 dark:text-amber-400" role="status">تعذر النسخ التلقائي. اضغط مطولًا على الإحداثيات لنسخها.</p>}
                <div className="p-2 border-t border-border">
                  <a href={links.directions} target="_blank" rel="noopener noreferrer" className={cn(ui.btnPrimary, 'w-full')}>
                    <Navigation className="w-4 h-4" /> الاتجاهات إلى الموقع
                  </a>
                </div>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground rounded-xl bg-muted p-3">
                {onSaveLocation ? 'لا توجد إحداثيات صالحة. اختر الموقع من الخريطة أو GPS.' : 'لا توجد إحداثيات صالحة. اطلب من المسؤول المخول استكمال بيانات الموقع.'}
              </p>
            )}
          </section>

          {pickerOpen && (
            <MapPicker
              isOpen={pickerOpen}
              onClose={() => setPickerOpen(false)}
              onSelect={(pLat, pLng) => {
                if (saveLock.current) return;
                invalidateGps();
                if (!validCustomerCoordinates(pLat, pLng)) {
                  setGpsState('الإحداثيات غير صالحة.');
                  return;
                }
                setPending({ lat: pLat, lng: pLng });
                setPickerOpen(false);
              }}
              {...(lat != null && lng != null ? { initialLat: lat, initialLng: lng } : {})}
            />
          )}

          <div className="min-w-0 space-y-4">
            <section aria-labelledby="svc-title">
              <h4 id="svc-title" className="text-sm font-semibold text-foreground mb-1">بيانات المشترك</h4>
              <dl className="divide-y divide-border">
                <Row label="الباقة">{customer.profile ? `${customer.profile.name} · ${fmtRp(customer.profile.price)}/شهر${speed}` : '-'}</Row>
                <Row label="الراوتر/NAS">{customer.router?.name || '-'}</Row>
                <Row label="المنطقة">{customer.area?.name || '-'}</Row>
                <Row label="النوع">{customer.subscriptionType === 'POSTPAID' ? 'دفع آجل' : customer.subscriptionType ? 'دفع مسبق' : '-'}{customer.connectionType ? ` · ${customer.connectionType}` : ''}</Row>
                <Row label="صالح حتى">{fmtDate(customer.expiredAt)}</Row>
                {customer.installDate !== undefined && <Row label="تاريخ التركيب">{fmtDate(customer.installDate)}</Row>}
                {customer.phone && <Row label="الهاتف">{customer.phone}</Row>}
                {customer.email && <Row label="البريد الإلكتروني">{customer.email}</Row>}
              </dl>
            </section>
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}
