'use client';

import { UploadImage, useUploadPreviews } from '@/components/UploadImage';
import { useState, useEffect, useRef } from 'react';
import {
  Eye,
  EyeOff,
  Map,
  MapPin,
  Calendar,
  CreditCard,
  Camera,
  Image as ImageIcon,
  X,
} from 'lucide-react';
import {
  SimpleModal,
  ModalHeader,
  ModalTitle,
  ModalDescription,
  ModalBody,
  ModalFooter,
  ModalInput,
  ModalSelect,
  ModalTextarea,
  ModalLabel,
  ModalButton,
} from '@/components/cyberpunk';
import { showSuccess, showError } from '@/lib/sweetalert';
import { useTranslation } from '@/hooks/useTranslation';
import { todayWIBStr, endOfDayWIBtoUTC } from '@/lib/timezone';
import { pppoeApi } from '@/lib/api';
import MapPicker from '@/components/MapPicker';
import { CameraPhotoInput } from '@/components/CameraPhotoInput';
import { CameraViewfinder } from '@/components/CameraViewfinder';
import { InstallerOptions } from '@/components/InstallerFilter';
import type { Profile, Router, Area, FileUploadResponse } from '../types';

// Isolated form component - formData state lives here so typing only re-renders
// this component, not the entire PppoeUsersPage (which has 100+ state variables).
// This prevents mobile virtual keyboard dismissal caused by parent re-renders.
export function AddPppoeUserModal({ isOpen, onClose, onSuccess, profiles, routers, areas }: {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  profiles: Profile[];
  routers: Router[];
  areas: Area[];
}) {
  const { t } = useTranslation();
  const [formData, setFormData] = useState({
    username: '', password: '', profileId: '', routerId: '', areaId: '', installerId: '', name: '', phone: '',
    email: '', address: '', latitude: '', longitude: '', ipAddress: '', expiredAt: '',
    subscriptionType: 'POSTPAID' as 'POSTPAID' | 'PREPAID',
    billingDay: '1',
    macAddress: '', comment: '', referralCode: '',
    idCardNumber: '', idCardPhoto: '',
    installationPhotos: [] as string[],
    followRoad: false,
    registeredAt: todayWIBStr(),
  });
  const previews = useUploadPreviews([formData.idCardPhoto, ...formData.installationPhotos]);
  const [showPassword, setShowPassword] = useState(false);
  const [uploadingIdCard, setUploadingIdCard] = useState(false);
  const [uploadingInstallation, setUploadingInstallation] = useState(false);
  const [installCameraOpen, setInstallCameraOpen] = useState(false);
  const [showMapPicker, setShowMapPicker] = useState(false);

  // Reset form whenever the modal closes
  const prevIsOpen = useRef(isOpen);
  useEffect(() => {
    if (prevIsOpen.current && !isOpen) {
      setFormData({ username: '', password: '', profileId: '', routerId: '', areaId: '', installerId: '', name: '', phone: '', email: '', address: '', latitude: '', longitude: '', ipAddress: '', expiredAt: '', subscriptionType: 'POSTPAID', billingDay: '1', macAddress: '', comment: '', referralCode: '', idCardNumber: '', idCardPhoto: '', installationPhotos: [], followRoad: false, registeredAt: todayWIBStr() });
      setShowPassword(false);
    }
    prevIsOpen.current = isOpen;
  }, [isOpen]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = {
        ...formData,
        email: formData.email.trim() || undefined,
        ...(formData.expiredAt && { expiredAt: endOfDayWIBtoUTC(formData.expiredAt).toISOString() }),
      };
      await pppoeApi.createUser(payload);
      onClose();
      onSuccess();
      await showSuccess(t('management.userCreated'));
    } catch (error: unknown) { console.error('Submit error:', error); await showError(error instanceof Error ? error.message : t('management.failedSaveUser')); }
  };

  const handleUploadInstallation = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingInstallation(true);
    try {
      const fd = new FormData(); fd.append('file', file); fd.append('type', 'installation');
      const result = await pppoeApi.uploadFile(fd) as FileUploadResponse;
      if (result.success) { previews.remember(result.url, file); setFormData(prev => ({ ...prev, installationPhotos: [...prev.installationPhotos, result.url] })); }
      else { await showError(result.error || 'فشل رفع صورة التركيب'); }
    } catch (e: unknown) { await showError(e instanceof Error ? e.message : 'فشل رفع صورة التركيب'); }
    finally { setUploadingInstallation(false); }
  };

  const handleCameraInstallation = async (file: File) => {
    setUploadingInstallation(true);
    try {
      const fd = new FormData(); fd.append('file', file); fd.append('type', 'installation');
      const result = await pppoeApi.uploadFile(fd) as FileUploadResponse;
      if (result.success) {
        previews.remember(result.url, file);
        setFormData(prev => ({ ...prev, installationPhotos: [...prev.installationPhotos, result.url] }));
        if (navigator.geolocation) {
          navigator.geolocation.getCurrentPosition((p) => {
            setFormData(prev => ({ ...prev, latitude: p.coords.latitude.toFixed(6), longitude: p.coords.longitude.toFixed(6) }));
          }, () => {}, { enableHighAccuracy: true, timeout: 10000 });
        }
      } else { await showError(result.error || 'فشل رفع صورة التركيب'); }
    } catch { await showError('فشل رفع صورة التركيب'); }
    finally { setUploadingInstallation(false); }
  };

  const handleRemoveInstallationPhoto = (index: number) => {
    setFormData(prev => ({ ...prev, installationPhotos: prev.installationPhotos.filter((_, i) => i !== index) }));
  };

  return (
    <>
      <SimpleModal isOpen={isOpen} onClose={onClose} size="lg">
        <ModalHeader>
          <ModalTitle>{t('pppoe.addUser')}</ModalTitle>
          <ModalDescription>{t('pppoe.createPppoe')}</ModalDescription>
        </ModalHeader>
        <form onSubmit={handleSubmit}>
          <ModalBody className="space-y-4 max-h-[60vh] overflow-y-auto">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div><ModalLabel required>{t('pppoe.username')}</ModalLabel><ModalInput type="text" value={formData.username} onChange={(e) => setFormData(prev => ({ ...prev, username: e.target.value }))} required /></div>
              <div><ModalLabel required>{t('pppoe.password')}</ModalLabel>
                <div className="relative"><ModalInput type={showPassword ? 'text' : 'password'} value={formData.password} onChange={(e) => setFormData(prev => ({ ...prev, password: e.target.value }))} required className="pr-8" />
                  <button type="button" onClick={() => setShowPassword(!showPassword)} className="absolute right-2 top-1/2 transform -translate-y-1/2 text-muted-foreground hover:text-brand-500">{showPassword ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}</button>
                </div>
              </div>
            </div>
            <div><ModalLabel required>{t('pppoe.profile')}</ModalLabel><ModalSelect value={formData.profileId} onChange={(e) => setFormData(prev => ({ ...prev, profileId: e.target.value }))} required><option value="" className="dark:bg-card">{t('common.select')}</option>{profiles.map((p) => <option key={p.id} value={p.id} className="dark:bg-card">{p.name} - {p.price.toLocaleString('en-US')} ر.ي</option>)}</ModalSelect></div>
            <div><ModalLabel>NAS ({t('common.optional')})</ModalLabel><ModalSelect value={formData.routerId} onChange={(e) => setFormData(prev => ({ ...prev, routerId: e.target.value }))}><option value="" className="dark:bg-card">{t('pppoe.global')}</option>{routers.map((r) => <option key={r.id} value={r.id} className="dark:bg-card">{r.name} ({r.ipAddress})</option>)}</ModalSelect></div>
            <div><ModalLabel>Area <span className="text-muted-foreground text-[11px]">({t('common.optional')})</span></ModalLabel><ModalSelect value={formData.areaId} onChange={(e) => setFormData(prev => ({ ...prev, areaId: e.target.value }))}><option value="" className="dark:bg-card">-- اختر المنطقة --</option>{areas.map((a) => <option key={a.id} value={a.id} className="dark:bg-card">{a.name}</option>)}</ModalSelect></div>
            <div>
              <ModalLabel>فنّي التركيب <span className="text-muted-foreground text-[11px]">({t('common.optional')})</span></ModalLabel>
              <ModalSelect value={formData.installerId} onChange={(e) => setFormData(prev => ({ ...prev, installerId: e.target.value }))}>
                <InstallerOptions />
              </ModalSelect>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div><ModalLabel required>{t('common.name')}</ModalLabel><ModalInput type="text" value={formData.name} onChange={(e) => setFormData(prev => ({ ...prev, name: e.target.value }))} required /></div>
              <div><ModalLabel required>{t('common.phone')}</ModalLabel><ModalInput type="tel" value={formData.phone} onChange={(e) => setFormData(prev => ({ ...prev, phone: e.target.value }))} placeholder="+967 7XX XXX XXX" required /></div>
            </div>
            <div><ModalLabel>{t('common.email')} ({t('common.optional')})</ModalLabel><ModalInput type="email" dir="ltr" aria-label={t('common.email')} value={formData.email} onChange={(e) => setFormData(prev => ({ ...prev, email: e.target.value }))} /></div>
            <div><ModalLabel>{t('common.address')}</ModalLabel><ModalInput type="text" value={formData.address} onChange={(e) => setFormData(prev => ({ ...prev, address: e.target.value }))} /></div>
            <div>
              <div className="flex items-center justify-between mb-1"><ModalLabel>{t('pppoe.gpsLocation')}</ModalLabel>
                <div className="flex gap-1">
                  <button type="button" onClick={() => setShowMapPicker(true)} className="inline-flex items-center px-2 py-0.5 text-[11px] bg-primary/10 text-primary border border-primary/50 rounded hover:bg-primary/20 dark:bg-brand-500/20 dark:text-brand-500 dark:border-brand-500/50 dark:hover:bg-brand-500/30"><Map className="h-2.5 w-2.5 mr-1" />{t('pppoe.openMap')}</button>
                  <button type="button" onClick={async () => { if (navigator.geolocation) { navigator.geolocation.getCurrentPosition((p) => { setFormData(prev => ({ ...prev, latitude: p.coords.latitude.toFixed(6), longitude: p.coords.longitude.toFixed(6) })); }, async () => { await showError(t('pppoe.gpsFailed')); }, { enableHighAccuracy: true, timeout: 10000 }); } }} className="inline-flex items-center px-2 py-0.5 text-[11px] bg-green-100 text-green-600 border border-green-300 rounded hover:bg-green-200 dark:bg-green-500/20 dark:text-green-500 dark:border-green-500/50 dark:hover:bg-green-500/30"><MapPin className="h-2.5 w-2.5 mr-1" />{t('pppoe.autoGps')}</button>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <ModalInput type="number" step="any" value={formData.latitude} onChange={(e) => setFormData(prev => ({ ...prev, latitude: e.target.value }))} placeholder={t('pppoe.latitude')} />
                <ModalInput type="number" step="any" value={formData.longitude} onChange={(e) => setFormData(prev => ({ ...prev, longitude: e.target.value }))} placeholder={t('pppoe.longitude')} />
              </div>
            </div>
            <div>
              <ModalLabel required>{t('pppoe.subscriptionType')}</ModalLabel>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label className={`flex items-center p-2 border-2 rounded-lg cursor-pointer transition ${formData.subscriptionType === 'POSTPAID' ? 'border-primary bg-primary/10 dark:border-brand-500 dark:bg-brand-500/10 dark:' : 'border-border hover:border-primary/50 dark:border-border dark:hover:border-brand-500/50'}`}>
                  <input type="radio" name="subscriptionType" value="POSTPAID" checked={formData.subscriptionType === 'POSTPAID'} onChange={(e) => setFormData(prev => ({ ...prev, subscriptionType: e.target.value as 'POSTPAID' }))} className="w-3 h-3 accent-primary dark:text-brand-500 border-border dark:border-border focus:ring-primary dark:focus:ring-brand-500" />
                  <div className="ml-2 flex-1"><div className="text-[11px] font-medium text-foreground"><Calendar className="w-3 h-3 inline mr-0.5" />{t('pppoe.postpaid')}</div><div className="text-[11px] text-muted-foreground">{t('pppoe.fixedDueDate')}</div></div>
                </label>
                <label className={`flex items-center p-2 border-2 rounded-lg cursor-pointer transition ${formData.subscriptionType === 'PREPAID' ? 'border-primary bg-primary/10 dark:border-violet-500 dark:bg-primary/10 dark:' : 'border-border hover:border-primary/50 dark:border-border dark:hover:border-border'}`}>
                  <input type="radio" name="subscriptionType" value="PREPAID" checked={formData.subscriptionType === 'PREPAID'} onChange={(e) => setFormData(prev => ({ ...prev, subscriptionType: e.target.value as 'PREPAID' }))} className="w-3 h-3 accent-primary dark:text-primary border-border dark:border-border focus:ring-primary dark:focus:ring-primary" />
                  <div className="ml-2 flex-1"><div className="text-[11px] font-medium text-foreground">{t('pppoe.prepaid')}</div><div className="text-[11px] text-muted-foreground">{t('pppoe.followsPayment')}</div></div>
                </label>
              </div>
            </div>
            {formData.subscriptionType === 'POSTPAID' && (
              <div><ModalLabel><Calendar className="w-3 h-3 inline mr-0.5" />{t('pppoe.billingDate')}</ModalLabel><ModalSelect value={formData.billingDay} onChange={(e) => setFormData(prev => ({ ...prev, billingDay: e.target.value }))}>{Array.from({ length: 31 }, (_, i) => i + 1).map(day => (<option key={day} value={day} className="dark:bg-card">{t('pppoe.dayOf')} {day}</option>))}</ModalSelect><p className="text-[11px] text-muted-foreground mt-1">{t('pppoe.monthlyDueDateDesc')}</p></div>
            )}
            {formData.subscriptionType === 'PREPAID' && (
              <div>
                <ModalLabel>{t('pppoe.expiredAt')} (اختياري)</ModalLabel>
                <ModalInput type="date" value={formData.expiredAt} onChange={(e) => setFormData(prev => ({ ...prev, expiredAt: e.target.value }))} />
                <p className="text-[11px] text-muted-foreground mt-1">{t('pppoe.leaveEmptyForAuto')}</p>
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div><ModalLabel>{t('pppoe.staticIp')}</ModalLabel><ModalInput type="text" value={formData.ipAddress} onChange={(e) => setFormData(prev => ({ ...prev, ipAddress: e.target.value }))} placeholder="10.10.10.2" /></div>
              <div><ModalLabel>MAC Address</ModalLabel><ModalInput type="text" value={formData.macAddress} onChange={(e) => setFormData(prev => ({ ...prev, macAddress: e.target.value }))} placeholder="AA:BB:CC:DD:EE:FF" /></div>
            </div>
            {formData.subscriptionType === 'POSTPAID' && (
              <div><ModalLabel>{t('pppoe.expiryDate')}</ModalLabel><ModalInput type="date" value={formData.expiredAt} onChange={(e) => setFormData(prev => ({ ...prev, expiredAt: e.target.value }))} /></div>
            )}
            <div><ModalLabel>ملاحظات</ModalLabel><ModalTextarea value={formData.comment} onChange={(e) => setFormData(prev => ({ ...prev, comment: e.target.value }))} placeholder="ملاحظات إضافية حول هذا المشترك..." rows={2} /></div>
            <div><ModalLabel>تاريخ التسجيل</ModalLabel><ModalInput type="date" value={formData.registeredAt} onChange={(e) => setFormData(prev => ({ ...prev, registeredAt: e.target.value }))} /><p className="text-[11px] text-muted-foreground mt-1">تاريخ تسجيل المشترك. الافتراضي اليوم ويمكن تعديله للبيانات السابقة.</p></div>
            <div><ModalLabel>رمز الإحالة <span className="text-muted-foreground text-[11px]">(اختياري)</span></ModalLabel><ModalInput type="text" value={formData.referralCode} onChange={(e) => setFormData(prev => ({ ...prev, referralCode: e.target.value }))} placeholder="أدخل رمز الإحالة" /></div>

            {/* Dokumen Pelanggan */}
            <div className="border border-border dark:border-border rounded-lg p-3 space-y-3">
              <div className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                <span><CreditCard className="w-3.5 h-3.5" /></span> وثيقة الهوية
              </div>
              <div>
                <ModalLabel>رقم الهوية الوطنية</ModalLabel>
                <ModalInput type="text" value={formData.idCardNumber} onChange={(e) => setFormData(prev => ({ ...prev, idCardNumber: e.target.value }))} placeholder="رقم الهوية" maxLength={20} />
              </div>
              <div>
                <ModalLabel>صورة الهوية</ModalLabel>
                <CameraPhotoInput
                  photoUrl={formData.idCardPhoto} previewFile={previews.fileFor(formData.idCardPhoto)}
                  onRemove={() => setFormData(prev => ({ ...prev, idCardPhoto: '' }))}
                  uploading={uploadingIdCard}
                  onUploadFile={async (file) => {
                    setUploadingIdCard(true);
                    try {
                      const fd = new FormData(); fd.append('file', file); fd.append('type', 'idCard');
                      const result = await pppoeApi.uploadFile(fd) as FileUploadResponse;
                      if (result.success) { previews.remember(result.url, file); setFormData(prev => ({ ...prev, idCardPhoto: result.url })); return result.url; }
                      await showError(result.error || 'فشل رفع صورة الهوية'); return null;
                    } catch (e: unknown) { await showError(e instanceof Error ? e.message : 'فشل رفع صورة الهوية'); return null; }
                    finally { setUploadingIdCard(false); }
                  }}
                  theme="light"
                />
              </div>
            </div>

            {/* صور التركيب */}
            <div className="border border-border dark:border-brand-500/20 rounded-lg p-3 space-y-3">
              <div className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                <span><Camera className="w-3.5 h-3.5" /></span> صور التركيب
              </div>
              <div>
                <input type="file" accept="image/*" onChange={handleUploadInstallation} disabled={uploadingInstallation} className="sr-only" id="installationUploadAdd" />
                {installCameraOpen ? (
                  <CameraViewfinder
                    onCapture={handleCameraInstallation}
                    onClose={() => setInstallCameraOpen(false)}
                  />
                ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label htmlFor={uploadingInstallation ? undefined : 'installationUploadAdd'} className={`flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs border border-border dark:border-brand-500/30 rounded hover:bg-muted dark:hover:bg-brand-500/10 text-muted-foreground ${uploadingInstallation ? 'opacity-50 cursor-not-allowed pointer-events-none' : 'cursor-pointer'}`}>
                    <ImageIcon className="w-3 h-3" /> {uploadingInstallation ? 'جاري الرفع...' : 'المعرض'}
                  </label>
                  <button type="button" onClick={() => setInstallCameraOpen(true)} disabled={uploadingInstallation} className={`flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs border border-primary/30 dark:border-brand-500/40 rounded hover:bg-primary/5 dark:hover:bg-brand-500/10 text-primary/70 dark:text-brand-500/70 ${uploadingInstallation ? 'opacity-50 cursor-not-allowed' : ''}`}>
                    <Camera className="w-3 h-3" /> الكاميرا
                  </button>
                </div>
                )}
                <p className="text-[11px] text-muted-foreground mt-1">يمكن رفع عدة صور بحد أقصى 5 ميجابايت لكل صورة. تلتقط الكاميرا إحداثيات GPS تلقائيًا.</p>
              </div>
              {formData.installationPhotos.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {formData.installationPhotos.map((photo, index) => (
                    <div key={index} className="relative">
                      <UploadImage path={photo} file={previews.fileFor(photo)} alt={`صورة تركيب ${index + 1}`} className="w-full h-20 object-cover rounded border border-border dark:border-brand-500/20" loading="lazy" />
                      <button type="button" onClick={() => handleRemoveInstallationPhoto(index)} className="absolute top-0.5 right-0.5 bg-red-500 text-white rounded-full w-4 h-4 flex items-center justify-center text-[11px] hover:bg-red-600" aria-label="إغلاق"><X className="w-2.5 h-2.5" /></button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </ModalBody>
          <ModalFooter>
            <ModalButton type="button" variant="secondary" onClick={onClose}>{t('common.cancel')}</ModalButton>
            <ModalButton type="submit" variant="primary">{t('common.create')}</ModalButton>
          </ModalFooter>
        </form>
      </SimpleModal>
      <MapPicker
        isOpen={showMapPicker}
        onClose={() => setShowMapPicker(false)}
        onSelect={(lat, lng) => { setFormData(prev => ({ ...prev, latitude: lat.toFixed(6), longitude: lng.toFixed(6) })); }}
        initialLat={formData.latitude ? parseFloat(formData.latitude) : undefined}
        initialLng={formData.longitude ? parseFloat(formData.longitude) : undefined}
      />
    </>
  );
}
