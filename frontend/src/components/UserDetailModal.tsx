'use client';

import { UploadImage, useUploadPreviews } from '@/components/UploadImage';
import { useState, useEffect, useCallback } from 'react';
import { useSession } from 'next-auth/react';
import { useQuery } from '@tanstack/react-query';
import { useSubscriberBilling } from '@/hooks/useSubscriberBilling';
import { createPortal } from 'react-dom';
import { X, Loader2, CheckCircle2, XCircle, Clock, Eye, EyeOff, MapPin, Map, Camera, ImageIcon, ZoomIn, IdCard, Wrench, Puzzle, CalendarClock, FileX, Plus } from 'lucide-react';
import { formatWIB, formatLocalDate, todayWIBStr, nowWIB, isExpiredWIB } from '@/lib/timezone';
import { useTranslation } from '@/hooks/useTranslation';
import { showSuccess, showError, showWarning, showConfirm } from '@/lib/sweetalert';
import { apiAdmin } from '@/lib/api';
import { CameraPhotoInput } from '@/components/CameraPhotoInput';
import { CameraViewfinder } from '@/components/CameraViewfinder';
import type { PppoeProfile, PppoeArea, Router } from '@/types/api/pppoe';
import { NumberInput } from '@/components/ui/number-input';
import { InstallerOptions } from '@/components/InstallerFilter';

interface User {
  id: string;
  username: string;
  syncedToRadius?: boolean;
  name: string;
  phone: string;
  email: string | null;
  address: string | null;
  status: string;
  profile: { id: string; name: string } | null;
  router?: { id: string; name: string } | null;
  area?: { id: string; name: string } | null;
  ipAddress: string | null;
  expiredAt: string | null;
  latitude: number | null;
  longitude: number | null;
  subscriptionType?: 'PREPAID' | 'POSTPAID';
  billingDay?: number | null;
  postpaidIsolirMode?: 'DUE_DATE' | 'PAYMENT_DATE';
  balance?: number;
  autoRenewal?: boolean;
  autoIsolationEnabled?: boolean;
  macAddress?: string | null;
  comment?: string | null;
  createdAt?: string | null;
  discount?: number | null;
  discountNote?: string | null;
  connectionType?: 'PPPOE' | 'STATIC_IP' | 'HOTSPOT' | null;
  registeredByTechnicianId?: string | null;
  registeredByTechnician?: { id: string; name: string } | null;
  installerId?: string | null;
  installer?: { id: string; name: string; isActive: boolean } | null;
}

interface Session {
  id: string;
  sessionId: string;
  startTime: Date;
  stopTime: Date | null;
  durationFormatted: string;
  download: string;
  upload: string;
  total: string;
  nasIp: string;
  terminateCause: string;
  macAddress?: string;
  isOnline: boolean;
}

interface AuthLog {
  id: number;
  username: string;
  reply: string;
  authdate: Date;
  success: boolean;
}

interface SubscriberDocuments {
  idCardNumber: string;
  idCardPhoto: string;
  installationPhotos: string[];
}

interface UserDetailModalProps {
  canReadDocuments?: boolean;
  cacheScope?: string;
  isOpen: boolean;
  onClose: () => void;
  user: User | null;
  onSave: (data: Record<string, unknown>) => Promise<void>;
  profiles: Pick<PppoeProfile, 'id' | 'name'>[];
  routers: (Pick<Router, 'id' | 'name'> & Partial<Pick<Router, 'authMode' | 'isActive'>>)[];
  areas?: Pick<PppoeArea, 'id' | 'name'>[];
  currentLatLng?: { lat: string; lng: string };
  onLatLngChange?: (lat: string, lng: string) => void;
}

export default function UserDetailModal({
  canReadDocuments = false,
  cacheScope,
  isOpen,
  onClose,
  user,
  onSave,
  profiles,
  areas = [],
  routers,
  currentLatLng,
  onLatLngChange,
}: UserDetailModalProps) {
  const { t } = useTranslation();
  const [activeTab, setActiveTab] = useState('info');
  const { data: session, status } = useSession();
  const operatorId = status === 'authenticated' ? session?.user?.id : undefined;
  const role = session?.user?.role;
  const subject = cacheScope ?? JSON.stringify([operatorId, role, session?.expires]);
  const globalHistory = !!operatorId && role === 'SUPER_ADMIN';
  const readDocuments = isOpen && !!user && !!operatorId && canReadDocuments;
  const documents = useQuery({
    queryKey: ['/api/pppoe/users', user?.id, 'documents', subject],
    enabled: readDocuments,
    queryFn: async ({ signal }): Promise<SubscriberDocuments> => {
      const id = user!.id;
      const { user: detail } = await apiAdmin<{ user: { id: string; idCardNumber?: unknown;
        idCardPhoto?: unknown; installationPhotos?: unknown } }>(
        `/api/pppoe/users/${encodeURIComponent(id)}?includeDocuments=1`, { signal, cache: 'no-store' });
      const { idCardNumber, idCardPhoto, installationPhotos } = detail;
      // An omitted field means access was withheld. Never interpret that as an empty record.
      if (detail.id !== id || (idCardNumber !== null && typeof idCardNumber !== 'string') ||
          (idCardPhoto !== null && typeof idCardPhoto !== 'string') ||
          (installationPhotos !== null && (!Array.isArray(installationPhotos) ||
            !installationPhotos.every(value => typeof value === 'string')))) throw new Error('Documents unavailable');
      return { idCardNumber: idCardNumber ?? '', idCardPhoto: idCardPhoto ?? '', installationPhotos: installationPhotos ?? [] };
    },
    retry: false, gcTime: 0, refetchOnWindowFocus: false,
  });
  const [documentEdits, setDocumentEdits] = useState<Partial<SubscriberDocuments>>({});
  const docs = readDocuments && !documents.isError && documents.data
    ? { ...documents.data, ...documentEdits } : null;
  const previews = useUploadPreviews(docs ? [docs.idCardPhoto, ...docs.installationPhotos] : []);
  const appendPhoto = (url: string, file: File) => {
    if (!docs) return;
    previews.remember(url, file);
    setDocumentEdits(prev => ({ ...prev, installationPhotos: [...(prev.installationPhotos ?? docs.installationPhotos), url] }));
  };
  const billing = useSubscriberBilling(user?.id ?? '', isOpen && !!operatorId && activeTab === 'invoices', subject);
  const invoices = billing.data?.invoices ?? [];
  const activity = useQuery({
    queryKey: ['/api/pppoe/users', user?.id, 'activity', activeTab, subject],
    enabled: isOpen && !!user && !!operatorId && (activeTab === 'sessions' || (activeTab === 'auth' && globalHistory)),
    queryFn: ({ signal }) => apiAdmin<{ data: Session[] | AuthLog[]; unavailableReason?: 'AUTH_NAS_UNVERIFIABLE' }>(
      `/api/pppoe/users/${encodeURIComponent(user!.id)}/activity?type=${activeTab}`, { signal, cache: 'no-store' }),
    retry: false, gcTime: 0, staleTime: 0,
  });
  const sessions = (activity.data?.data ?? []) as Session[];
  const authLogs = (activity.data?.data ?? []) as AuthLog[];
  const current = activeTab === 'invoices' ? billing : activity;
  const loading = !operatorId || current.isPending || (activeTab !== 'invoices' && activity.isFetching);
  const failed = current.isError ? (
    <p role="alert" className="p-4 text-sm text-destructive">تعذّر تحميل هذا القسم.
      <button type="button" className="mx-2 text-primary" onClick={() => current.refetch()}>إعادة المحاولة</button>
    </p>
  ) : null;
  const [showPassword, setShowPassword] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  const [uploadingIdCard, setUploadingIdCard] = useState(false);
  const [uploadingInstallation, setUploadingInstallation] = useState(false);
  const [installCameraOpen, setInstallCameraOpen] = useState(false);

  const [formData, setFormData] = useState({
    username: '',
    password: '',
    profileId: '',
    areaId: '',
    installerId: '',
    routerId: '',
    name: '',
    phone: '',
    email: '',
    address: '',
    ipAddress: '',
    expiredAt: '',
    billingDay: 1,
    postpaidIsolirMode: 'DUE_DATE' as 'DUE_DATE' | 'PAYMENT_DATE',
    latitude: '',
    longitude: '',
    subscriptionType: 'PREPAID' as 'PREPAID' | 'POSTPAID',
    macAddress: '',
    comment: '',
    autoIsolationEnabled: true,
    registeredAt: '',
    discount: 0,
    discountNote: '',
    connectionType: 'PPPOE' as 'PPPOE' | 'STATIC_IP' | 'HOTSPOT',
    forceSyncMikrotik: false,
  });

  useEffect(() => {
    if (user) {
      setFormData({
        username: user.username,
        password: '',
        areaId: user.area?.id || '',
        installerId: user.installer?.id || user.installerId || '',
        profileId: user.profile?.id || '',
        routerId: user.router?.id || '',
        name: user.name,
        phone: user.phone,
        email: user.email || '',
        address: user.address || '',
        ipAddress: user.ipAddress || '',
        expiredAt: user.expiredAt ? user.expiredAt.split('T')[0] : '',
        billingDay: user.billingDay ?? (user.expiredAt && (user.subscriptionType ?? 'POSTPAID') === 'POSTPAID' ? new Date(user.expiredAt).getDate() : 1),
        latitude: user.latitude?.toString() || '',
        longitude: user.longitude?.toString() || '',
        subscriptionType: user.subscriptionType ?? 'POSTPAID',
        postpaidIsolirMode: user.postpaidIsolirMode ?? 'DUE_DATE',
        macAddress: user.macAddress || '',
        comment: user.comment || '',
        autoIsolationEnabled: user.autoIsolationEnabled !== false,
        registeredAt: user.createdAt ? formatWIB(user.createdAt, 'yyyy-MM-dd') : '',
        discount: user.discount || 0,
        discountNote: user.discountNote || '',
        connectionType: user.connectionType || 'PPPOE',
        forceSyncMikrotik: false,
      });
    }
  }, [user]);

  // Sync lat/lng from parent (for map picker)
  useEffect(() => {
    if (currentLatLng) {
      setFormData(prev => ({
        ...prev,
        latitude: currentLatLng.lat,
        longitude: currentLatLng.lng,
      }));
    }
  }, [currentLatLng]);

  const canSyncLocal = user?.syncedToRadius === false && formData.connectionType === 'PPPOE' &&
    user.router?.id === formData.routerId && routers.some(r => r.id === formData.routerId && r.isActive && r.authMode === 'local');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    // For PPPoE, don't send ipAddress (IP comes from pool)
    const submitData: Record<string, unknown> = { ...formData, id: user?.id };
    // Do not replace missing or unchanged documents on an unrelated edit.
    if (docs) Object.assign(submitData, documentEdits);
    if (submitData.connectionType === 'PPPOE') {
      submitData.ipAddress = '';
    }
    // Don't send password if empty - backend will use existing password from DB
    // This prevents overwriting MikroTik secret with empty password
    if (!submitData.password) {
      delete submitData.password;
    }
    // Only send forceSyncMikrotik if checked
    if (!canSyncLocal || !submitData.forceSyncMikrotik) {
      delete submitData.forceSyncMikrotik;
    }
    await onSave(submitData);
    onClose();
  };

  const handleUploadInstallation = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingInstallation(true);
    try {
      const fd = new FormData(); fd.append('file', file); fd.append('type', 'installation');
      const result = await apiAdmin<{ success: boolean; url?: string; error?: string }>('/api/upload/pppoe-customer', { method: 'POST', body: fd });
      if (result.success && result.url) { appendPhoto(result.url, file); }
      else { await showError(result.error || 'فشل رفع صورة التركيب'); }
    } catch { await showError('فشل رفع صورة التركيب'); }
    finally { setUploadingInstallation(false); }
  };

  const handleCameraInstallation = async (file: File) => {
    setUploadingInstallation(true);
    try {
      const fd = new FormData(); fd.append('file', file); fd.append('type', 'installation');
      const result = await apiAdmin<{ success: boolean; url?: string; error?: string }>('/api/upload/pppoe-customer', { method: 'POST', body: fd });
      if (result.success && result.url) {
        appendPhoto(result.url, file);
        if (navigator.geolocation) {
          navigator.geolocation.getCurrentPosition((p) => {
            setFormData(prev => ({ ...prev, latitude: p.coords.latitude.toFixed(6), longitude: p.coords.longitude.toFixed(6) }));
          }, () => {}, { enableHighAccuracy: true, timeout: 10000 });
        }
      } else { await showError(result.error || 'فشل رفع صورة التركيب'); }
    } catch { await showError('فشل رفع صورة التركيب'); }
    finally { setUploadingInstallation(false); }
  };

  // Theme-aware class constants
  const inputCls = "w-full px-3 py-2 text-sm border border-border bg-background text-foreground rounded-lg focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 focus:outline-none transition-colors placeholder:text-muted-foreground/60 disabled:opacity-60 disabled:cursor-not-allowed";
  const selectCls = inputCls;
  const textareaCls = inputCls;
  const labelCls = "block text-xs font-medium mb-1.5 text-muted-foreground";
  const labelCls2 = "block text-xs font-medium mb-2 text-muted-foreground";
  const hintCls = "text-[11px] text-muted-foreground/80 mt-1.5 leading-snug";
  const sectionCls = "grid grid-cols-1 md:grid-cols-[200px_1fr] gap-4 md:gap-8 py-6 border-b border-border last:border-b-0";
  const sectionHeadCls = "md:sticky md:top-0 md:self-start";
  const sectionTitleCls = "text-sm font-semibold text-foreground";
  const sectionDescCls = "text-xs text-muted-foreground mt-1 leading-relaxed";
  const smallBtnCls = "inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-border bg-background text-foreground hover:bg-muted transition-colors";

  if (!isOpen || !user) return null;

  const statusMeta: Record<string, { label: string; cls: string; dot: string }> = {
    active:   { label: 'نشط',     cls: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20', dot: 'bg-emerald-500' },
    isolated: { label: 'معزول',    cls: 'bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/20',                 dot: 'bg-red-500' },
    stopped:  { label: 'متوقف',  cls: 'bg-slate-500/10 text-muted-foreground border-slate-500/20',         dot: 'bg-slate-400' },
    expired:  { label: 'منتهي الصلاحية', cls: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20',       dot: 'bg-amber-500' },
    blocked:  { label: 'محظور',  cls: 'bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/20',                 dot: 'bg-red-500' },
  };
  const st = statusMeta[user.status] || { label: user.status, cls: 'bg-muted text-muted-foreground border-border', dot: 'bg-muted-foreground' };
  const initials = (user.name || user.username).split(/\s+/).map(w => w[0]).filter(Boolean).slice(0, 2).join('').toUpperCase();
  const connLabel = user.connectionType === 'STATIC_IP' ? 'Static IP' : user.connectionType === 'HOTSPOT' ? 'Hotspot' : 'PPPoE';

  return createPortal(
    <div className="fixed inset-0 flex items-end sm:items-center justify-center bg-slate-950/45 dark:bg-black/60 backdrop-blur-sm modal-overlay p-0 sm:p-4 animate-in fade-in-0 duration-200" style={{ zIndex: 9999 }} onClick={onClose}>
      <div
        className="bg-card rounded-t-2xl sm:rounded-2xl shadow-lg w-full max-w-4xl h-[94vh] sm:h-auto sm:max-h-[90vh] overflow-hidden flex flex-col border border-border animate-in fade-in-0 slide-in-from-bottom-6 sm:zoom-in-95 duration-250"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header — identity strip */}
        <div className="px-4 sm:px-6 pt-4 sm:pt-5 pb-0 border-b border-border">
          <div className="flex items-start gap-3 sm:gap-4">
            <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-xl bg-brand-500/10 border border-brand-500/20 text-brand-600 dark:text-brand-400 flex items-center justify-center text-sm sm:text-base font-semibold shrink-0 select-none">
              {initials}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base sm:text-lg font-semibold text-foreground truncate leading-tight">{user.name}</h2>
                <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium border ${st.cls}`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
                  {st.label}
                </span>
              </div>
              <div className="mt-1 flex items-center gap-x-2 gap-y-0.5 flex-wrap text-xs text-muted-foreground">
                <span className="font-mono text-foreground/80">{user.username}</span>
                <span aria-hidden className="text-border">·</span>
                <span>{user.profile?.name || 'بدون باقة'}</span>
                <span aria-hidden className="text-border">·</span>
                <span>{connLabel}</span>
                {user.area?.name && (<><span aria-hidden className="text-border">·</span><span>{user.area.name}</span></>)}
              </div>
            </div>
            <button
              onClick={onClose}
              aria-label="إغلاق"
              className="p-2 -mr-2 -mt-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-colors shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Tabs */}
          <div className="mt-4 -mx-4 sm:-mx-6 px-4 sm:px-6 flex overflow-x-auto gap-0.5 [&::-webkit-scrollbar]:hidden">
            {[
              { id: 'info', label: t('userModal.userInfo') },
              { id: 'sessions', label: t('userModal.sessions') },
              { id: 'auth', label: t('userModal.authLogs') },
              { id: 'invoices', label: t('userModal.invoices') },
              { id: 'addons', label: 'Add-ons' },
              { id: 'promise', label: 'وعد بالسداد' },
              ...(docs ? [{ id: 'photos', label: 'الصور' }] : []),
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`relative shrink-0 px-3 py-2.5 text-xs sm:text-[13px] font-medium whitespace-nowrap transition-colors -mb-px ${activeTab === tab.id
 ? 'text-brand-600 dark:text-brand-400'
 : 'text-muted-foreground hover:text-foreground'
 }`}
              >
                {tab.label}
                {activeTab === tab.id && <span className="absolute left-2 right-2 bottom-0 h-0.5 rounded-full bg-brand-500" />}
              </button>
            ))}
          </div>
        </div>

        {/* Content */}
        <div className={`flex-1 overflow-y-auto ${activeTab === 'info' ? 'px-4 sm:px-6' : 'p-4 sm:p-6'}`}>
          {activeTab === 'info' && (
            <form id="user-detail-form" onSubmit={handleSubmit}>

              {/* ── Akun & Koneksi ── */}
              <section className={sectionCls}>
                <div className={sectionHeadCls}>
                  <h3 className={sectionTitleCls}>الحساب والاتصال</h3>
                  <p className={sectionDescCls}>بيانات دخول PPPoE وباقة الخدمة وموقع الربط في الشبكة.</p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className={labelCls}>{t('userModal.username')}</label>
                    <input type="text" value={formData.username} onChange={(e) => setFormData({ ...formData, username: e.target.value })} className={`${inputCls} font-mono`} required />
                  </div>
                  <div>
                    <label className={labelCls}>{t('userModal.password')}</label>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={formData.password}
                        onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                        className={`${inputCls} pr-10 font-mono`}
                        placeholder={t('userModal.passwordPlaceholder')}
                        autoComplete="new-password"
                      />
                      <button type="button" onClick={() => setShowPassword(!showPassword)} aria-label={showPassword ? 'إخفاء' : 'عرض'} className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted">
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className={labelCls}>{t('userModal.profile')}</label>
                    <select value={formData.profileId} onChange={(e) => setFormData({ ...formData, profileId: e.target.value })} className={selectCls} required>
                      <option value="">{t('userModal.selectProfile')}</option>
                      {profiles.map((p) => (<option key={p.id} value={p.id}>{p.name}</option>))}
                    </select>
                  </div>
                  <div>
                    <label className={labelCls}>نوع الاتصال</label>
                    <select value={formData.connectionType} onChange={(e) => setFormData({ ...formData, connectionType: e.target.value as 'PPPOE' | 'STATIC_IP' | 'HOTSPOT' })} className={selectCls}>
                      <option value="PPPOE">PPPoE</option>
                      <option value="STATIC_IP">Static IP (ARP)</option>
                      <option value="HOTSPOT">Hotspot</option>
                    </select>
                    {(formData.connectionType !== 'PPPOE') && (
                      <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-1.5">سيؤدي تغيير نوع الاتصال إلى إعادة مزامنة إعدادات MikroTik (حذف السجل القديم وإنشاء سجل جديد).</p>
                    )}
                  </div>
                  <div>
                    <label className={labelCls}>{t('userModal.router')}</label>
                    <select value={formData.routerId} onChange={(e) => setFormData({ ...formData, routerId: e.target.value })} className={selectCls}>
                      <option value="">{t('userModal.autoAssign')}</option>
                      {routers.map((r) => (<option key={r.id} value={r.id}>{r.name}</option>))}
                    </select>
                  </div>
                  <div>
                    <label className={labelCls}>Area</label>
                    <select value={formData.areaId} onChange={(e) => setFormData({ ...formData, areaId: e.target.value })} className={selectCls}>
                      <option value="">اختر المنطقة</option>
                      {areas.map((a) => (<option key={a.id} value={a.id}>{a.name}</option>))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="user-installer" className={labelCls}>فنّي التركيب</label>
                    <select id="user-installer" value={formData.installerId} onChange={(e) => setFormData({ ...formData, installerId: e.target.value })} className={selectCls}>
                      <InstallerOptions currentId={user?.installer?.id || user?.installerId} />
                    </select>
                    {user?.installer && !user.installer.isActive && formData.installerId === user.installer.id && (
                      <p className={hintCls}>فني التركيب هذا غير نشط حاليًا، وسيظل محفوظًا ما لم يتم تغييره.</p>
                    )}
                  </div>
                  <div>
                    <label className={labelCls}>{t('userModal.ipAddress')}</label>
                    <input
                      type="text"
                      value={formData.ipAddress}
                      onChange={(e) => setFormData({ ...formData, ipAddress: e.target.value })}
                      className={`${inputCls} font-mono`}
                      placeholder={formData.connectionType === 'PPPOE' ? 'تلقائي من نطاق العناوين (IP Pool)' : t('userModal.ipPlaceholder')}
                      disabled={formData.connectionType === 'PPPOE'}
                    />
                    {formData.connectionType === 'PPPOE' && (<p className={hintCls}>يُمنح عنوان IP تلقائيًا من نطاق MikroTik/RADIUS.</p>)}
                  </div>
                  <div>
                    <label className={labelCls}>MAC Address</label>
                    <input type="text" value={formData.macAddress} onChange={(e) => setFormData({ ...formData, macAddress: e.target.value })} placeholder="AA:BB:CC:DD:EE:FF" className={`${inputCls} font-mono`} />
                  </div>
                </div>
              </section>

              {/* ── Data Pelanggan ── */}
              <section className={sectionCls}>
                <div className={sectionHeadCls}>
                  <h3 className={sectionTitleCls}>بيانات المشترك</h3>
                  <p className={sectionDescCls}>الهوية وبيانات التواصل وموقع التركيب.</p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className={labelCls}>{t('userModal.name')}</label>
                    <input type="text" value={formData.name} onChange={(e) => setFormData({ ...formData, name: e.target.value })} className={inputCls} required />
                  </div>
                  <div>
                    <label className={labelCls}>{t('userModal.phone')}</label>
                    <input type="tel" value={formData.phone} onChange={(e) => setFormData({ ...formData, phone: e.target.value })} placeholder="+967 7XX XXX XXX" className={inputCls} required />
                  </div>
                  <div className="sm:col-span-2">
                    <label className={labelCls}>{t('userModal.email')}</label>
                    <input type="email" value={formData.email} onChange={(e) => setFormData({ ...formData, email: e.target.value })} className={inputCls} />
                  </div>
                  <div className="sm:col-span-2">
                    <label className={labelCls}>{t('userModal.address')}</label>
                    <textarea value={formData.address} onChange={(e) => setFormData({ ...formData, address: e.target.value })} className={textareaCls} rows={2} />
                  </div>

                  {/* GPS Location */}
                  <div className="sm:col-span-2">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-2">
                      <label className={`${labelCls} mb-0`}>{t('userModal.gpsLocation')}</label>
                      <div className="flex gap-2 flex-wrap">
                        {onLatLngChange && (
                          <button type="button" onClick={() => { onLatLngChange(formData.latitude, formData.longitude); }} className={smallBtnCls}>
                            <Map className="h-3.5 w-3.5" />
                            اختر من الخريطة
                          </button>
                        )}
                      <button
                        type="button"
                        onClick={async () => {
                          // Geolocation API requires HTTPS (except localhost)
                          const isSecure = window.location.protocol === 'https:' || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';

                          if (!isSecure) {
                            await showWarning('تحديد GPS التلقائي يتطلب اتصال HTTPS.\n\nلاستخدام هذه الميزة:\n1. افتح النظام عبر HTTPS، أو\n2. استخدم "اختر من الخريطة" لتحديد الموقع يدويًا');
                            return;
                          }

                          if (navigator.geolocation) {
                            navigator.geolocation.getCurrentPosition(
                              (position) => {
                                setFormData({
                                  ...formData,
                                  latitude: position.coords.latitude.toFixed(6),
                                  longitude: position.coords.longitude.toFixed(6),
                                });
                              },
                              async (error) => {
                                let errorMessage = 'تعذر تحديد الموقع: ';
                                switch (error.code) {
                                  case error.PERMISSION_DENIED:
                                    errorMessage += 'تم رفض صلاحية الموقع. يرجى السماح بالوصول إلى الموقع في المتصفح.';
                                    break;
                                  case error.POSITION_UNAVAILABLE:
                                    errorMessage += 'معلومات الموقع غير متاحة.';
                                    break;
                                  case error.TIMEOUT:
                                    errorMessage += 'انتهت مهلة طلب الموقع.';
                                    break;
                                  default:
                                    errorMessage += error.message;
                                }
                                await showError(errorMessage);
                              }
                            );
                          } else {
                            await showError('تحديد الموقع الجغرافي غير مدعوم في هذا المتصفح.');
                          }
                        }}
                        className={smallBtnCls}
                      >
                        <MapPin className="h-3.5 w-3.5" />
                        GPS Auto
                      </button>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <NumberInput type="number" step="any" value={formData.latitude} onChange={(e) => setFormData({ ...formData, latitude: e.target.value })} placeholder="Latitude" className={`${inputCls} font-mono`} />
                      <NumberInput type="number" step="any" value={formData.longitude} onChange={(e) => setFormData({ ...formData, longitude: e.target.value })} placeholder="Longitude" className={`${inputCls} font-mono`} />
                    </div>
                    <p className={hintCls}>{t('userModal.gpsNote')}</p>
                    {/* GPS Map Preview */}
                    {formData.latitude && formData.longitude && (
                      <div className="mt-3 rounded-lg overflow-hidden border border-border">
                        <iframe
                          src={`https://www.openstreetmap.org/export/embed.html?bbox=${Number(formData.longitude) - 0.005}%2C${Number(formData.latitude) - 0.005}%2C${Number(formData.longitude) + 0.005}%2C${Number(formData.latitude) + 0.005}&layer=mapnik&marker=${formData.latitude}%2C${formData.longitude}`}
                          className="w-full h-[180px] border-0"
                          title="GPS Location Map"
                          loading="lazy"
                        />
                        <div className="flex items-center justify-between px-3 py-2 bg-muted/40 border-t border-border">
                          <span className="text-[11px] font-mono text-muted-foreground">
                            {Number(formData.latitude).toFixed(6)}, {Number(formData.longitude).toFixed(6)}
                          </span>
                          <a href={`https://www.google.com/maps?q=${formData.latitude},${formData.longitude}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[11px] font-medium text-brand-600 dark:text-brand-400 hover:underline">
                            <MapPin className="h-3 w-3" />
                            فتح في خرائط جوجل
                          </a>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </section>

              {/* ── Langganan & Tagihan ── */}
              <section className={sectionCls}>
                <div className={sectionHeadCls}>
                  <h3 className={sectionTitleCls}>الاشتراك والفوترة</h3>
                  <p className={sectionDescCls}>خطة الدفع وتاريخ الاستحقاق والإجراء التلقائي عند التأخر.</p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* Subscription Type */}
                <div className="sm:col-span-2">
                  <label className={labelCls2}>{t('userModal.subscriptionType')}</label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {([
                      { v: 'POSTPAID', title: t('userModal.postpaid'), desc: 'فاتورة شهرية بتاريخ ثابت' },
                      { v: 'PREPAID',  title: t('userModal.prepaid'),  desc: 'دفع مسبق بصلاحية محددة' },
                    ] as const).map(opt => {
                      const on = formData.subscriptionType === opt.v;
                      return (
                        <label key={opt.v} className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${on ? 'border-brand-500 bg-brand-500/5' : 'border-border hover:border-brand-500/40 hover:bg-muted/40'}`}>
                          <input
                            type="radio"
                            name="subscriptionType"
                            value={opt.v}
                            checked={on}
                            onChange={(e) => setFormData({ ...formData, subscriptionType: e.target.value as 'PREPAID' | 'POSTPAID' })}
                            className="mt-0.5 w-4 h-4 accent-brand-500 shrink-0"
                          />
                          <div className="flex-1 min-w-0">
                            <div className={`text-sm font-medium ${on ? 'text-brand-600 dark:text-brand-400' : 'text-foreground'}`}>{opt.title}</div>
                            <div className="text-xs text-muted-foreground mt-0.5">{opt.desc}</div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>

                {/* Billing Day - POSTPAID Only */}
                {formData.subscriptionType === 'POSTPAID' && (
                  <div>
                    <label className={labelCls}>تاريخ إصدار الفاتورة</label>
                    <select
                      value={formData.billingDay}
                      onChange={(e) => {
                        const bd = Math.min(Math.max(parseInt(e.target.value), 1), 28);
                        const now = new Date();
                        const next = new Date(now);
                        next.setMonth(next.getMonth() + 1);
                        const lastDay = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate();
                        next.setDate(Math.min(bd, lastDay));
                        const yyyy = next.getFullYear();
                        const mm = String(next.getMonth() + 1).padStart(2, '0');
                        const dd = String(next.getDate()).padStart(2, '0');
                        setFormData({ ...formData, billingDay: bd, expiredAt: `${yyyy}-${mm}-${dd}` });
                      }}
                      className={selectCls}
                    >
                      {Array.from({ length: 28 }, (_, i) => i + 1).map((day) => (
                        <option key={day} value={day}>يوم {day}</option>
                      ))}
                    </select>
                    <p className={hintCls}>تاريخ الاستحقاق الشهري. تغيير اليوم سيؤجل تاريخ العزل إلى الشهر القادم.</p>
                  </div>
                )}

                {formData.subscriptionType === 'POSTPAID' && (
                  <div>
                    <label className={labelCls}>تاريخ العزل يتبع</label>
                    <select
                      value={formData.postpaidIsolirMode}
                      onChange={(e) => setFormData({ ...formData, postpaidIsolirMode: e.target.value as 'DUE_DATE' | 'PAYMENT_DATE' })}
                      className={selectCls}
                    >
                      <option value="DUE_DATE">نفس تاريخ الفاتورة</option>
                      <option value="PAYMENT_DATE">تلقائيًا حسب تاريخ السداد</option>
                    </select>
                    <p className={hintCls}>يُحسب تلقائيًا، ويبقى موعد استحقاق الفاتورة ثابتًا كل شهر.</p>
                  </div>
                )}

                {/* Expired At - Shows for both PREPAID and POSTPAID */}
                <div className={formData.subscriptionType === 'POSTPAID' ? '' : 'sm:col-span-2'}>
                  <label className={labelCls}>تاريخ العزل</label>
                  <input
                    type="date"
                    value={formData.expiredAt}
                    disabled={formData.subscriptionType === 'POSTPAID' && formData.postpaidIsolirMode === 'DUE_DATE'}
                    onChange={(e) => setFormData({ ...formData, expiredAt: e.target.value })}
                    className={`${inputCls} disabled:cursor-not-allowed disabled:opacity-60`}
                  />
                  <p className={hintCls}>
                    {formData.subscriptionType === 'POSTPAID'
                      ? formData.postpaidIsolirMode === 'PAYMENT_DATE'
                        ? 'يُعزل المشترك بعد هذا التاريخ إذا لم تُسدد فاتورته، ويتحرك تلقائيًا حسب تاريخ السداد.'
                        : 'يتبع تلقائيًا تاريخ الفاتورة التالية ويُحدَّث عند الحفظ.'
                      : 'تاريخ انتهاء صلاحية الباقة. اتركه فارغًا لاتباع إعدادات الباقة.'}
                  </p>
                </div>

                {/* Aksi Jatuh Tempo */}
                <div className="sm:col-span-2">
                  <label className={labelCls}>الإجراء تاريخ الاستحقاق</label>
                  <select
                    value={formData.autoIsolationEnabled ? 'isolate' : 'keep'}
                    onChange={(e) => setFormData({ ...formData, autoIsolationEnabled: e.target.value === 'isolate' })}
                    className={selectCls}
                  >
                    <option value="isolate">عزل تلقائي عند تجاوز تاريخ الاستحقاق</option>
                    <option value="keep">البقاء متصلًا بدون عزل تلقائي</option>
                  </select>
                  <p className={hintCls}>الإجراء الذي ينفذه النظام عند تجاوز تاريخ الفاتورة أو العزل.</p>
                </div>

                {/* Diskon Tagihan */}
                <div>
                  <label className={labelCls}>خصم الفاتورة (شهريًا)</label>
                  <NumberInput type="number" min="0" value={formData.discount} onChange={(e) => setFormData({ ...formData, discount: parseInt(e.target.value) || 0 })} placeholder="0" className={inputCls} />
                  <p className={hintCls}>يُخصم من سعر الباقة كل شهر.</p>
                </div>
                <div>
                  <label className={labelCls}>سبب الخصم</label>
                  <input type="text" value={formData.discountNote} onChange={(e) => setFormData({ ...formData, discountNote: e.target.value })} placeholder="مثل خصم الولاء أو الأقارب" className={inputCls} />
                </div>
                </div>
              </section>

              {readDocuments && !docs && (
                <p role="status" className="py-4 text-sm text-muted-foreground">
                  {documents.isPending ? 'جارٍ تحميل الوثائق…' : 'تعذّر تحميل الوثائق. يمكنك حفظ بقية البيانات دون تغيير الوثائق.'}
                </p>
              )}
              {docs && (
              <section className={sectionCls}>
                <div className={sectionHeadCls}>
                  <h3 className={sectionTitleCls}>الوثائق</h3>
                  <p className={sectionDescCls}>الهوية الرسمية للمشترك وصور إثبات التركيب في الموقع.</p>
                </div>
                <div className="space-y-5">
              {/* Dokumen KTP */}
              <div className="space-y-3">
                <p className="text-xs font-medium text-foreground flex items-center gap-1.5"><IdCard className="w-3.5 h-3.5 text-brand-500 shrink-0" />بيانات الهوية</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className={labelCls}>رقم الهوية الوطنية</label>
                    <input
                      type="text"
                      value={docs.idCardNumber}
                      onChange={(e) => setDocumentEdits({ ...documentEdits, idCardNumber: e.target.value })}
                      placeholder="رقم الهوية"
                      maxLength={20}
                      className={`${inputCls} font-mono`}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>صورة الهوية</label>
                    <CameraPhotoInput
                      photoUrl={docs.idCardPhoto} previewFile={previews.fileFor(docs.idCardPhoto)}
                      onRemove={() => setDocumentEdits({ ...documentEdits, idCardPhoto: '' })}
                      uploading={uploadingIdCard}
                      onUploadFile={async (file) => {
                        setUploadingIdCard(true);
                        try {
                          const fd = new FormData(); fd.append('file', file); fd.append('type', 'idCard');
                          const result = await apiAdmin<{ success: boolean; url?: string; error?: string }>('/api/upload/pppoe-customer', { method: 'POST', body: fd });
                          if (result.success && result.url) { previews.remember(result.url, file); setDocumentEdits(prev => ({ ...prev, idCardPhoto: result.url! })); return result.url; }
                          await showError(result.error || 'فشل رفع صورة الهوية'); return null;
                        } catch { await showError('فشل رفع صورة الهوية'); return null; }
                        finally { setUploadingIdCard(false); }
                      }}
                      theme="light"
                    />
                  </div>
                </div>
              </div>
              {/* Foto Instalasi */}
              <div className="space-y-3">
                <p className="text-xs font-medium text-foreground flex items-center gap-1.5"><Wrench className="w-3.5 h-3.5 text-brand-500 shrink-0" />صور التركيب</p>
                <div>
                  <input type="file" accept="image/*" onChange={handleUploadInstallation} disabled={uploadingInstallation} className="sr-only" id="installationUploadEdit" />
                  {installCameraOpen ? (
                    <CameraViewfinder
                      onCapture={handleCameraInstallation}
                      onClose={() => setInstallCameraOpen(false)}
                    />
                  ) : (
                  <div className="flex flex-wrap gap-2">
                    <label htmlFor={uploadingInstallation ? undefined : 'installationUploadEdit'} className={`${smallBtnCls} ${uploadingInstallation ? 'opacity-50 cursor-not-allowed pointer-events-none' : 'cursor-pointer'}`}>
                      <ImageIcon className="w-3.5 h-3.5" /> {uploadingInstallation ? 'جاري الرفع...' : 'من المعرض'}
                    </label>
                    <button type="button" onClick={() => setInstallCameraOpen(true)} disabled={uploadingInstallation} className={`${smallBtnCls} ${uploadingInstallation ? 'opacity-50 cursor-not-allowed' : ''}`}>
                      <Camera className="w-3.5 h-3.5" /> التقاط صورة
                    </button>
                  </div>
                  )}
                  <p className={hintCls}>يمكن رفع أكثر من صورة بحد أقصى 5 ميجابايت لكل صورة. تحفظ الكاميرا إحداثيات GPS تلقائيًا.</p>
                </div>
                {docs.installationPhotos.length > 0 && (
                  <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                    {docs.installationPhotos.map((photo, index) => (
                      <div key={index} className="relative group aspect-square">
                        <UploadImage path={photo} file={previews.fileFor(photo)} alt={`تركيب ${index + 1}`} className="w-full h-full object-cover rounded-md border border-border" loading="lazy" />
                        <button type="button" aria-label="حذف الصورة" onClick={() => setDocumentEdits(prev => ({ ...prev, installationPhotos: (prev.installationPhotos ?? docs.installationPhotos).filter((_, i) => i !== index) }))} className="absolute -top-1.5 -right-1.5 bg-card text-muted-foreground hover:text-red-600 border border-border shadow-sm rounded-full w-5 h-5 flex items-center justify-center transition-colors">
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
                </div>
              </section>
              )}

              {/* ── Pendaftaran ── */}
              <section className={sectionCls}>
                <div className={sectionHeadCls}>
                  <h3 className={sectionTitleCls}>بيانات التسجيل</h3>
                  <p className={sectionDescCls}>سجل التركيب والتسجيل والملاحظات الداخلية.</p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className={labelCls}>سُجّل بواسطة</label>
                    <div className="px-3 py-2 text-sm rounded-lg border border-dashed border-border bg-muted/30 text-foreground">
                      {user?.registeredByTechnician?.name || 'System / Admin'}
                    </div>
                    <p className={hintCls}>الحساب الذي سجّل هذا المشترك. يُحدد الفني المنفذ من حقل الفني المركّب.</p>
                  </div>
                  <div>
                    <label className={labelCls}>تاريخ التسجيل</label>
                    <input type="date" value={formData.registeredAt} onChange={(e) => setFormData({ ...formData, registeredAt: e.target.value })} className={inputCls} />
                    <p className={hintCls}>للتعديل فقط عند تصحيح البيانات التاريخية.</p>
                  </div>
                  <div className="sm:col-span-2">
                    <label className={labelCls}>ملاحظات داخلية</label>
                    <input type="text" value={formData.comment} onChange={(e) => setFormData({ ...formData, comment: e.target.value })} placeholder="ملاحظات إضافية لفريق العمل" className={inputCls} />
                  </div>
                </div>
              </section>

              {/* Force Sync MikroTik */}
              {canSyncLocal && (
                <div className="py-5">
                  <label className="flex items-start gap-3 p-3.5 rounded-lg border border-amber-500/30 bg-amber-500/5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={formData.forceSyncMikrotik}
                      onChange={(e) => setFormData({ ...formData, forceSyncMikrotik: e.target.checked })}
                      className="mt-0.5 w-4 h-4 accent-amber-500 shrink-0"
                    />
                    <div className="min-w-0">
                      <span className="text-sm font-medium text-amber-700 dark:text-amber-400">مزامنة حساب PPPoE مع MikroTik</span>
                      <p className="text-[11px] text-amber-700/80 dark:text-amber-400/70 mt-1 leading-snug">
                        فعّل هذا الخيار فقط في وضع المصادقة المحلية (local-auth) لإنشاء أو تحديث PPP Secret في الراوتر وفق بيانات المشترك والباقة المختارة.
                      </p>
                    </div>
                  </label>
                </div>
              )}
            </form>
          )}

          {activeTab === 'sessions' && (
            <div>
              {failed || (loading ? (
                <div className="flex justify-center py-12"><Loader2 className="w-5 h-5 animate-spin text-brand-500" /></div>
              ) : sessions.length === 0 ? (
                <div className="text-center py-12 text-muted-foreground">
                  <Clock className="w-8 h-8 mx-auto mb-2 opacity-40" />
                  <p className="text-sm">{t('userModal.noSessions')}</p>
                </div>
              ) : (
                <div className="divide-y divide-border rounded-lg border border-border overflow-hidden">
                  {sessions.map((session) => (
                    <div key={session.id} className="p-3.5 sm:p-4 bg-card hover:bg-muted/30 transition-colors">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            {session.isOnline ? (
                              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded-full shrink-0">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                                {t('userModal.online')}
                              </span>
                            ) : (
                              <span className="text-[11px] font-medium text-muted-foreground bg-muted border border-border px-2 py-0.5 rounded-full shrink-0">
                                {t('userModal.offline')}
                              </span>
                            )}
                            <span className="text-xs text-muted-foreground tabular-nums">{session.durationFormatted}</span>
                          </div>
                          <p className="text-sm font-medium text-foreground mt-1.5 truncate tabular-nums">
                            {formatWIB(session.startTime, 'dd MMM yyyy HH:mm')}
                            {session.stopTime && (<span className="text-muted-foreground"> – {formatWIB(session.stopTime, 'HH:mm')}</span>)}
                          </p>
                          {session.macAddress && session.macAddress !== '-' && (
                            <p className="text-[11px] text-muted-foreground mt-1 font-mono truncate">{session.macAddress}</p>
                          )}
                        </div>
                        <div className="text-right text-xs text-muted-foreground shrink-0 tabular-nums leading-relaxed">
                          <div>↓ {session.download}</div>
                          <div>↑ {session.upload}</div>
                          <div className="font-medium text-foreground mt-0.5">{session.total}</div>
                        </div>
                      </div>
                      {session.terminateCause && !session.isOnline && (
                        <div className="text-[11px] text-muted-foreground mt-2.5 pt-2 border-t border-border/60">
                          سبب الفصل: {session.terminateCause}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}

          {activeTab === 'auth' && (
            <div>
              {!globalHistory || activity.data?.unavailableReason === 'AUTH_NAS_UNVERIFIABLE' ? (
                <p role="status" className="p-4 text-center text-sm text-muted-foreground">
                  لا يتاح سجل المصادقة ضمن نطاقك لأن بيانات المحاولات لا تحدّد الراوتر.
                </p>
              ) : failed || (loading ? (
                <div className="flex justify-center py-12"><Loader2 className="w-5 h-5 animate-spin text-brand-500" /></div>
              ) : authLogs.length === 0 ? (
                <div className="text-center py-12 text-muted-foreground">
                  <XCircle className="w-8 h-8 mx-auto mb-2 opacity-40" />
                  <p className="text-sm">{t('userModal.noAuthLogs')}</p>
                </div>
              ) : (
                <div className="divide-y divide-border rounded-lg border border-border overflow-hidden">
                  {authLogs.map((log) => (
                    <div key={log.id} className="flex items-center justify-between gap-3 px-3.5 py-3 bg-card hover:bg-muted/30 transition-colors">
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        {log.success ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                        ) : (
                          <XCircle className="w-4 h-4 text-red-500 shrink-0" />
                        )}
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-foreground truncate">{log.reply}</p>
                          <p className="text-[11px] text-muted-foreground truncate tabular-nums">
                            {formatLocalDate(log.authdate, 'dd MMM yyyy HH:mm:ss')}
                          </p>
                        </div>
                      </div>
                      <span className={`text-[11px] font-medium px-2 py-0.5 rounded-full border shrink-0 ${log.success
                        ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20'
                        : 'bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/20'}`}>
                        {log.success ? t('userModal.success') : t('userModal.rejected')}
                      </span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}

          {activeTab === 'invoices' && (
            <div>
              {billing.data && !failed && (
                <p className="mb-3 text-xs">
                  أحدث {invoices.length} من {billing.data.total} · المستحق {billing.data.unpaidAmount.toLocaleString('en-US')} ر.ي
                  {billing.data.oldestUnpaid && ` · أقدم فاتورة مستحقة ${billing.data.oldestUnpaid.invoiceNumber}`}
                </p>
              )}
              {failed || (loading ? (
                <div className="flex justify-center py-12"><Loader2 className="w-5 h-5 animate-spin text-brand-500" /></div>
              ) : invoices.length === 0 ? (
                <div className="text-center py-12 text-muted-foreground">
                  <FileX className="w-8 h-8 mx-auto mb-2 opacity-40" />
                  <p className="text-sm">{t('userModal.noInvoices')}</p>
                </div>
              ) : (
                <div className="divide-y divide-border rounded-lg border border-border overflow-hidden">
                  {invoices.map((invoice) => {
                    const invStatus: Record<string, { label: string; cls: string }> = {
                      PAID:      { label: 'مدفوع',        cls: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20' },
                      PENDING:   { label: 'غير مدفوع',  cls: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20' },
                      OVERDUE:   { label: 'تاريخ الاستحقاق',  cls: 'bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/20' },
                      CANCELLED: { label: 'ملغى',   cls: 'bg-muted text-muted-foreground border-border' },
                    };
                    const is = invStatus[invoice.status] || { label: invoice.status, cls: 'bg-muted text-muted-foreground border-border' };
                    return (
                      <div key={invoice.id} className="flex items-start justify-between gap-3 px-3.5 py-3.5 bg-card hover:bg-muted/30 transition-colors">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-foreground font-mono truncate">{invoice.invoiceNumber}</p>
                          <p className="text-xs text-muted-foreground mt-1 tabular-nums">
                            تاريخ الاستحقاق {formatWIB(invoice.dueDate, 'dd MMM yyyy')}
                          </p>
                          {invoice.paidAt && (
                            <p className="text-[11px] text-emerald-600 dark:text-emerald-400 mt-0.5 tabular-nums">
                              مدفوعة {formatWIB(invoice.paidAt, 'dd MMM yyyy')}
                            </p>
                          )}
                        </div>
                        <div className="text-right shrink-0">
                          <p className="text-sm sm:text-base font-semibold text-foreground tabular-nums">
                            {`${Math.round(Number(invoice.amount) || 0).toLocaleString('en-US')} ر.ي`}
                          </p>
                          <span className={`inline-block text-[11px] font-medium px-2 py-0.5 rounded-full border mt-1.5 ${is.cls}`}>{is.label}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          )}

          {/* Add-ons Tab */}
          {activeTab === 'addons' && (
            <CustomerAddonsTab key={JSON.stringify([subject, user.id])} userId={user.id} />
          )}

          {/* Janji Bayar Tab */}
          {activeTab === 'promise' && (
            <PaymentPromiseTab key={JSON.stringify([subject, user.id])} userId={user.id} userStatus={user.status} />
          )}

          {activeTab === 'photos' && !docs && <p role="status">الوثائق غير متاحة.</p>}
          {activeTab === 'photos' && docs && (
            <div className="space-y-6">
              {/* KTP Section */}
              <div className="border border-border rounded-xl p-4 space-y-3">
                <div className="flex items-center gap-2 min-w-0">
                  <p className="text-sm font-semibold text-foreground shrink-0 flex items-center gap-1.5"><IdCard className="w-4 h-4 text-brand-500 shrink-0" />صورة الهوية</p>
                  {docs.idCardNumber && (
                    <span className="ml-auto min-w-0 truncate text-xs text-muted-foreground font-mono bg-muted px-2 py-0.5 rounded">
                      رقم الهوية: {docs.idCardNumber}
                    </span>
                  )}
                </div>
                {docs.idCardPhoto ? (
                  <div className="relative group cursor-pointer" onClick={() => setLightboxUrl(docs.idCardPhoto)}>
                    <UploadImage path={docs.idCardPhoto} file={previews.fileFor(docs.idCardPhoto)}
                      alt="صورة الهوية"
                      className="w-full max-h-64 object-contain rounded-lg border border-border bg-black/5 dark:bg-black/30"
                      loading="lazy"
                    />
                    <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity bg-black/40 rounded-lg">
                      <div className="flex items-center gap-1.5 text-white text-xs bg-black/60 px-3 py-1.5 rounded-full">
                        <ZoomIn className="w-3.5 h-3.5" /> Perbesar
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center gap-2 h-32 rounded-lg border-2 border-dashed border-border text-muted-foreground">
                    <ImageIcon className="w-8 h-8 opacity-30" />
                    <p className="text-xs">لا توجد صورة هوية</p>
                  </div>
                )}
              </div>

              {/* Installation Photos Section */}
              <div className="border border-border rounded-xl p-4 space-y-3">
                <div className="flex items-center gap-2">
                  <p className="text-sm font-semibold text-foreground flex items-center gap-1.5"><Wrench className="w-4 h-4 text-brand-500 shrink-0" />صور التركيب</p>
                  {docs.installationPhotos.length > 0 && (
                    <span className="ml-auto text-xs bg-primary/10 text-primary px-2 py-0.5 rounded-full">
                      {docs.installationPhotos.length} صورة
                    </span>
                  )}
                </div>
                {docs.installationPhotos.length > 0 ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {docs.installationPhotos.map((photo, index) => (
                      <div
                        key={index}
                        className="relative group cursor-pointer"
                        onClick={() => setLightboxUrl(photo)}
                      >
                        <UploadImage path={photo} file={previews.fileFor(photo)}
                          alt={`تركيب ${index + 1}`}
                          className="w-full aspect-[4/3] object-cover rounded-lg border border-border"
                          loading="lazy"
                        />
                        <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity bg-black/40 rounded-lg">
                          <div className="flex items-center gap-1.5 text-white text-xs bg-black/60 px-3 py-1.5 rounded-full">
                            <ZoomIn className="w-3.5 h-3.5" /> Perbesar
                          </div>
                        </div>
                        <div className="absolute bottom-1 left-1 text-[11px] bg-black/60 text-white px-1.5 py-0.5 rounded">
                          صورة {index + 1}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center gap-2 h-32 rounded-lg border-2 border-dashed border-border text-muted-foreground">
                    <Camera className="w-8 h-8 opacity-30" />
                    <p className="text-xs">لا توجد صور تركيب</p>
                  </div>
                )}
              </div>

              <p className="text-[11px] text-muted-foreground text-center">
                لإضافة أو حذف الصور، افتح تبويب معلومات المشترك
              </p>
            </div>
          )}

          {/* Lightbox */}
          {docs && lightboxUrl && (
            <div
              className="fixed inset-0 z-[99999] flex items-center justify-center bg-slate-950/45 dark:bg-black/60 backdrop-blur-sm p-4"
              onClick={() => setLightboxUrl(null)}
            >
              <UploadImage path={lightboxUrl} file={previews.fileFor(lightboxUrl)}
                alt="Preview"
                className="max-w-full max-h-full object-contain rounded-lg shadow-lg"
                onClick={(e) => e.stopPropagation()}
                loading="lazy"
              />
              <button
                type="button"
                onClick={() => setLightboxUrl(null)}
                className="absolute top-4 right-4 w-9 h-9 flex items-center justify-center rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors"
               aria-label="إغلاق">
                <X className="w-5 h-5" />
              </button>
            </div>
          )}
        </div>

        {/* Footer — only for the editable info tab */}
        {activeTab === 'info' && (
          <div className="px-4 sm:px-6 py-3 border-t border-border bg-card flex items-center justify-between gap-3 shrink-0">
            <p className="hidden sm:block text-[11px] text-muted-foreground">
              تُحفظ التغييرات في قاعدة البيانات وتُزامن مع RADIUS.
            </p>
            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 text-sm font-medium rounded-lg border border-border text-foreground hover:bg-muted transition-colors"
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                form="user-detail-form"
                className="px-4 py-2 text-sm font-medium rounded-lg bg-brand-500 text-white hover:brightness-110 active:bg-brand-700 transition-colors"
              >
                {t('common.saveChanges')}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

// ─── Customer Add-ons Tab ────────────────────────────────────────────────────

function CustomerAddonsTab({ userId }: { userId: string }) {
  const { t: _t } = useTranslation();
  const [addons, setAddons] = useState<any[]>([]);
  const [addonTypes, setAddonTypes] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ addonTypeId: '', priceOverride: '', startDate: todayWIBStr(), notes: '' });

  const loadAddons = useCallback(async () => {
    try {
      const data = await apiAdmin<{ addons?: any[] }>(`/api/pppoe/users/${userId}/addons`);
      setAddons(data.addons || []);
    } catch (e) { console.error('Load addons error:', e); }
    finally { setLoading(false); }
  }, [userId]);

  const loadAddonTypes = useCallback(async () => {
    try {
      const data = await apiAdmin<{ addons?: any[] }>('/api/addon-types');
      setAddonTypes(data.addons || []);
    } catch (e) { console.error('Load addon types error:', e); }
  }, []);

  useEffect(() => { void loadAddons(); void loadAddonTypes(); }, [loadAddons, loadAddonTypes]);

  const handleAssign = async () => {
    if (!form.addonTypeId) { await showError('اختر نوع الخدمة الإضافية'); return; }
    setSaving(true);
    try {
      const _data = await apiAdmin(`/api/pppoe/users/${userId}/addons`, {
        method: 'POST',
        body: JSON.stringify({
          addonTypeId: form.addonTypeId,
          priceOverride: form.priceOverride ? parseInt(form.priceOverride) : null,
          startDate: form.startDate,
          notes: form.notes || null,
        }),
      });
      await showSuccess('تمت إضافة الخدمة الإضافية بنجاح');
      setShowModal(false);
      setForm({ addonTypeId: '', priceOverride: '', startDate: todayWIBStr(), notes: '' });
      loadAddons();
    } catch (err: unknown) { await showError(err instanceof Error ? err.message : String(err)); }
    finally { setSaving(false); }
  };

  const handleRemove = async (addonId: string, addonName: string) => {
    const confirmed = await showConfirm(`هل تريد إيقاف الخدمة "${addonName}"؟ سيُضبط تاريخ الانتهاء إلى اليوم.`);
    if (!confirmed) return;
    try {
      await apiAdmin(`/api/customer-addons/${addonId}`, { method: 'DELETE' });
      await showSuccess('تم إيقاف الخدمة الإضافية');
      loadAddons();
    } catch (err: unknown) { await showError(err instanceof Error ? err.message : String(err)); }
  };

  const active = addons.filter(a => !a.endDate || new Date(a.endDate) >= new Date());
  const past = addons.filter(a => a.endDate && isExpiredWIB(a.endDate));
  const selectedType = addonTypes.find(t => t.id === form.addonTypeId);

  if (loading) return <div className="text-center py-8 text-muted-foreground">جاري تحميل الخدمات الإضافية...</div>;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5"><Puzzle className="w-4 h-4 text-brand-500 shrink-0" />الخدمات الإضافية نشط</h3>
        <button
          onClick={() => setShowModal(true)}
          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs ao-gradient-primary text-white rounded hover:opacity-90 transition"
        >
          <Plus className="w-3.5 h-3.5" /> إضافة
        </button>
      </div>

      {active.length === 0 ? (
        <div className="text-center py-8 text-muted-foreground bg-muted/30 rounded-lg border border-border">
          <Puzzle className="w-8 h-8 mx-auto mb-2 opacity-40" />
          <p>لا توجد خدمات إضافية نشطة</p>
        </div>
      ) : (
        <div className="space-y-2">
          {active.map(a => (
            <div key={a.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 bg-muted/30 rounded-lg border border-border">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-foreground truncate">{a.addonType?.name || a.addonName}</div>
                <div className="text-xs text-muted-foreground truncate">
                  {a.addonType?.isRecurring ? 'شهري' : 'مرة واحدة'} · البداية {a.startDate ? formatWIB(a.startDate, 'd MMM yyyy') : '-'}
                  {a.notes ? ` · ${a.notes}` : ''}
                </div>
                {a.priceOverride != null && (
                  <div className="text-[11px] text-amber-500 mt-0.5">سعر مخصص</div>
                )}
              </div>
              <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                <span className="text-sm font-bold text-primary">{Number(a.effectivePrice || a.priceOverride || a.addonType?.price || 0).toLocaleString('en-US')} ر.ي</span>
                <button
                  onClick={() => handleRemove(a.id, a.addonType?.name || a.addonName)}
                  className="shrink-0 px-2 py-1 text-xs bg-destructive/10 text-destructive border border-destructive/30 rounded hover:bg-destructive/20 transition"
                >
                  Hentikan
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {past.length > 0 && (
        <details className="mt-4">
          <summary className="text-xs text-muted-foreground cursor-pointer">سجل الخدمات الإضافية ({past.length})</summary>
          <div className="space-y-1 mt-2">
            {past.map(a => (
              <div key={a.id} className="flex justify-between p-2 bg-muted/20 rounded text-xs opacity-60">
                <span>{a.addonType?.name || a.addonName}</span>
                <span className="text-muted-foreground">ينتهي في {a.endDate ? formatWIB(a.endDate, 'd MMM yyyy') : '-'}</span>
              </div>
            ))}
          </div>
        </details>
      )}

      {/* Assign Modal */}
      {showModal && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-950/45 dark:bg-black/60 p-4" onClick={() => setShowModal(false)}>
          <div className="bg-background border border-border rounded-xl shadow-lg max-w-md w-full max-h-[90vh] overflow-y-auto p-4 sm:p-6" onClick={e => e.stopPropagation()}>
            <h3 className="text-lg font-bold text-foreground mb-4">إضافة خدمة إضافية</h3>
            <div className="space-y-3">
              <div>
                <label className="block text-sm font-medium mb-1">نوع الخدمة *</label>
                <select
                  value={form.addonTypeId}
                  onChange={e => setForm(f => ({ ...f, addonTypeId: e.target.value }))}
                  className="w-full px-3 py-2 text-sm bg-background border border-border rounded"
                >
                  <option value="">-- اختر الخدمة --</option>
                  {addonTypes.filter(t => t.isActive).map(t => (
                    <option key={t.id} value={t.id}>{t.name} - {Number(t.price).toLocaleString('en-US')} ر.ي{t.isRecurring ? '/شهريًا' : ' (مرة واحدة)'}</option>
                  ))}
                </select>
              </div>
              {selectedType && (
                <div>
                  <label className="block text-sm font-medium mb-1">سعر مخصص (اختياري)</label>
                  <NumberInput
                    type="number"
                    value={form.priceOverride}
                    onChange={e => setForm(f => ({ ...f, priceOverride: e.target.value }))}
                    placeholder={`Default: ${Number(selectedType.price).toLocaleString('en-US')}`}
                    className="w-full px-3 py-2 text-sm bg-background border border-border rounded"
                  />
                </div>
              )}
              <div>
                <label className="block text-sm font-medium mb-1">تاريخ البدء</label>
                <input
                  type="date"
                  value={form.startDate}
                  onChange={e => setForm(f => ({ ...f, startDate: e.target.value }))}
                  className="w-full px-3 py-2 text-sm bg-background border border-border rounded"
                />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">ملاحظات (اختياري)</label>
                <input
                  type="text"
                  value={form.notes}
                  onChange={e => setForm(f => ({ ...f, notes: e.target.value }))}
                  placeholder="ملاحظات إضافية..."
                  className="w-full px-3 py-2 text-sm bg-background border border-border rounded"
                />
              </div>
            </div>
            <div className="flex gap-2 mt-5">
              <button onClick={() => setShowModal(false)} className="flex-1 px-4 py-2 text-sm border border-border rounded hover:bg-muted transition">إلغاء</button>
              <button onClick={handleAssign} disabled={saving} className="flex-1 px-4 py-2 text-sm ao-gradient-primary text-white rounded hover:opacity-90 transition disabled:opacity-50">
                {saving ? 'جاري الحفظ...' : 'إضافة'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Payment Promise (Janji Bayar) Tab ───────────────────────────────────────

function PaymentPromiseTab({ userId, userStatus: _userStatus }: { userId: string; userStatus: string }) {
  const [promises, setPromises] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [promiseDate, setPromiseDate] = useState('');
  const [promiseNotes, setPromiseNotes] = useState('');

  const loadPromises = useCallback(async () => {
    try {
      const data = await apiAdmin<{ promises?: any[] }>(`/api/pppoe/users/${userId}/promise`);
      setPromises(data.promises || []);
    } catch (e) { console.error('Load promises error:', e); }
    finally { setLoading(false); }
  }, [userId]);

  useEffect(() => { void loadPromises(); }, [loadPromises]);

  const getCurrentPosition = (): Promise<{ latitude: number; longitude: number } | null> =>
    new Promise((resolve) => {
      if (!navigator.geolocation) { resolve(null); return; }
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }),
        () => resolve(null),
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 }
      );
    });

  const handleCreate = async () => {
    if (!promiseDate) { await showError('اختر تاريخ الوعد بالسداد'); return; }
    if (new Date(promiseDate) <= new Date()) { await showError('يجب أن يكون تاريخ التعهد في المستقبل'); return; }
    setSaving(true);
    try {
      // Best-effort — admin isn't always on-site, so a denied/unavailable
      // location just means the promise is saved without GPS (unlike the
      // collector flow, where it's mandatory).
      const position = await getCurrentPosition();
      const data = await apiAdmin<{ message?: string }>(`/api/pppoe/users/${userId}/promise`, {
        method: 'POST',
        body: JSON.stringify({
          promiseDate, notes: promiseNotes || null,
          ...(position && { latitude: position.latitude, longitude: position.longitude }),
        }),
      });
      await showSuccess(data.message || 'تم إنشاء تعهد السداد وفتح الإنترنت حتى تاريخ التعهد.');
      setShowModal(false);
      setPromiseDate('');
      setPromiseNotes('');
      loadPromises();
    } catch (err: unknown) { await showError(err instanceof Error ? err.message : String(err)); }
    finally { setSaving(false); }
  };

  const handleCancel = async (_promiseId: string) => {
    const confirmed = await showConfirm('هل تريد إلغاء التعهد بالسداد؟ سيتم إعادة عزل المشترك.');
    if (!confirmed) return;
    try {
      const data = await apiAdmin<{ message?: string }>(`/api/pppoe/users/${userId}/promise`, { method: 'DELETE' });
      await showSuccess(data.message || 'تم إلغاء تعهد السداد وإعادة عزل المشترك.');
      loadPromises();
    } catch (err: unknown) { await showError(err instanceof Error ? err.message : String(err)); }
  };

  if (loading) return <div className="text-center py-8 text-muted-foreground">جاري تحميل بيانات تعهدات السداد...</div>;

  const activePromise = promises.find(p => p.status === 'active');

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5"><CalendarClock className="w-4 h-4 text-brand-500 shrink-0" />وعد بالسداد</h3>
        {!activePromise && (
          <button
            onClick={() => {
              setPromiseDate(formatWIB(new Date(nowWIB().getTime() + 86400000), 'yyyy-MM-dd'));
              setShowModal(true);
            }}
            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs ao-gradient-primary text-white rounded hover:opacity-90 transition"
          >
            <Plus className="w-3.5 h-3.5" /> تسجيل وعد بالسداد
          </button>
        )}
      </div>

      {activePromise ? (
        <div className="p-4 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700/30 rounded-lg">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 mb-2 flex-wrap">
                <span className="inline-flex items-center px-2 py-0.5 text-[11px] font-medium bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-400 rounded shrink-0">نشط</span>
                <span className="text-sm font-medium text-foreground">
                  وعد بالسداد حتى {formatWIB(activePromise.promiseDate, 'd MMMM yyyy')}
                </span>
              </div>
              {activePromise.notes && (
                <p className="text-xs text-muted-foreground mb-2">{activePromise.notes}</p>
              )}
              <p className="text-[11px] text-muted-foreground flex items-center gap-1.5 flex-wrap">
                <span>تاريخ الإنشاء: {activePromise.createdAt ? formatWIB(activePromise.createdAt, 'd MMM yyyy') : '-'}</span>
                {activePromise.createdByRole && (
                  <span className="px-1 py-0.5 rounded bg-muted text-muted-foreground">
                    {activePromise.createdByRole === 'collector' ? 'محصّل' : 'الإدارة'}
                  </span>
                )}
                {typeof activePromise.latitude === 'number' && typeof activePromise.longitude === 'number' && (
                  <a
                    href={`https://www.google.com/maps?q=${activePromise.latitude},${activePromise.longitude}`}
                    target="_blank" rel="noopener noreferrer"
                    className="inline-flex items-center gap-0.5 text-brand-600 dark:text-brand-400 hover:underline"
                  >
                    <MapPin className="w-2.5 h-2.5" /> عرض موقع GPS
                  </a>
                )}
              </p>
            </div>
            <button
              onClick={() => handleCancel(activePromise.id)}
              className="shrink-0 px-2 py-1 text-xs bg-destructive/10 text-destructive border border-destructive/30 rounded hover:bg-destructive/20 transition self-start"
            >
              Batalkan
            </button>
          </div>
        </div>
      ) : (
        <div className="text-center py-8 text-muted-foreground bg-muted/30 rounded-lg border border-border">
          <CalendarClock className="w-8 h-8 mx-auto mb-2 opacity-40" />
          <p>لا يوجد تعهد سداد نشط</p>
        </div>
      )}

      {promises.length > 0 && (
        <details className="mt-4">
          <summary className="text-xs text-muted-foreground cursor-pointer">سجل تعهدات السداد ({promises.length})</summary>
          <div className="space-y-1 mt-2">
            {promises.map(p => (
              <div key={p.id} className="p-2 bg-muted/20 rounded text-xs space-y-1">
                <div className="flex justify-between items-center gap-2">
                  <span className="flex items-center gap-1.5 flex-wrap">
                    {formatWIB(p.promiseDate, 'd MMM yyyy')}
                    {p.createdByRole && (
                      <span className="px-1 py-0.5 rounded bg-muted text-muted-foreground text-[11px]">
                        {p.createdByRole === 'collector' ? 'محصّل' : 'الإدارة'}
                      </span>
                    )}
                  </span>
                  <span className={`px-1.5 py-0.5 rounded text-[11px] font-medium shrink-0 ${
 p.status === 'active' ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400' :
 p.status === 'fulfilled' ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400' :
 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400'
 }`}>{p.status}</span>
                </div>
                {typeof p.latitude === 'number' && typeof p.longitude === 'number' && (
                  <a
                    href={`https://www.google.com/maps?q=${p.latitude},${p.longitude}`}
                    target="_blank" rel="noopener noreferrer"
                    className="inline-flex items-center gap-0.5 text-brand-600 dark:text-brand-400 hover:underline"
                  >
                    <MapPin className="w-2.5 h-2.5" /> عرض موقع GPS
                  </a>
                )}
              </div>
            ))}
          </div>
        </details>
      )}

      {/* Create Promise Modal */}
      {showModal && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-950/45 dark:bg-black/60 p-4" onClick={() => setShowModal(false)}>
          <div className="bg-background border border-border rounded-xl shadow-lg max-w-md w-full max-h-[90vh] overflow-y-auto p-4 sm:p-6" onClick={e => e.stopPropagation()}>
            <h3 className="text-lg font-bold text-foreground mb-4">إنشاء وعد بالسداد</h3>
            <p className="text-xs text-muted-foreground mb-4">
              يتعهد المشترك بسداد الفاتورة في تاريخ محدد، ويُفتح الإنترنت حتى ذلك التاريخ؛ وفي حال عدم السداد يُعزل تلقائيًا.
            </p>
            <div className="space-y-3">
              <div>
                <label className="block text-sm font-medium mb-1">تاريخ تعهد السداد *</label>
                <input
                  type="date"
                  value={promiseDate}
                  onChange={e => setPromiseDate(e.target.value)}
                  min={formatWIB(new Date(nowWIB().getTime() + 86400000), 'yyyy-MM-dd')}
                  className="w-full px-3 py-2 text-sm bg-background border border-border rounded"
                />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">ملاحظات (اختياري)</label>
                <textarea
                  value={promiseNotes}
                  onChange={e => setPromiseNotes(e.target.value)}
                  placeholder="مثال: تعهد بالسداد عند استلام الراتب..."
                  rows={3}
                  className="w-full px-3 py-2 text-sm bg-background border border-border rounded"
                />
              </div>
            </div>
            <div className="flex gap-2 mt-5">
              <button onClick={() => setShowModal(false)} className="flex-1 px-4 py-2 text-sm border border-border rounded hover:bg-muted transition">إلغاء</button>
              <button onClick={handleCreate} disabled={saving} className="flex-1 px-4 py-2 text-sm ao-gradient-primary text-white rounded hover:opacity-90 transition disabled:opacity-50">
                {saving ? 'جاري الحفظ...' : 'تسجيل وعد بالسداد'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
