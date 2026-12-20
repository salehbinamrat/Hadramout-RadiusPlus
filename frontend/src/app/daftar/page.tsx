'use client';

import { useEffect, useState } from 'react';
import { useToast, CyberToastProvider } from '@/components/cyberpunk/CyberToast';
import { UserPlus, Loader2, Wifi, CheckCircle, MapPin, Phone, Mail, Home, Package, FileText, Gift, CreditCard, Camera, Map } from 'lucide-react';
import MapPicker from '@/components/MapPicker';
import { CameraPhotoInput } from '@/components/CameraPhotoInput';
import { normalizeLatinDigits, sanitizeIntegerInput } from '@/lib/latin-input';

export const dynamic = 'force-dynamic';

interface Profile {
  id: string;
  name: string;
  price: number;
  displayPrice?: number; // harga yang dibayar pelanggan (sudah شامل الضريبة bila ada)
  ppnRate?: number;
  downloadSpeed: number;
  uploadSpeed: number;
  description: string | null;
}

interface Area {
  id: string;
  name: string;
}

function DaftarPageInner() {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [profileLoadError, setProfileLoadError] = useState(false);
  const [areas, setAreas] = useState<Area[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [companyName, setCompanyName] = useState('حضرموت راديوس');
  const [poweredBy, setPoweredBy] = useState('حضرموت راديوس');

  const [formData, setFormData] = useState({
    name: '',
    phone: '',
    email: '',
    address: '',
    areaId: '',
    profileId: '',
    notes: '',
    referralCode: '',
    idCardNumber: '',
    latitude: null as number | null,
    longitude: null as number | null,
  });
  const [previewFile, setPreviewFile] = useState<File>();
  const [idCardPhoto, setIdCardPhoto] = useState<string>('');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [mapPickerOpen, setMapPickerOpen] = useState(false);

  const { addToast } = useToast();

  useEffect(() => {
    loadCompanyName();
    loadProfiles();
    loadAreas();
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const ref = params.get('ref');
    if (ref) setFormData(prev => ({ ...prev, referralCode: ref.toUpperCase() }));
  }, []);

  const loadCompanyName = async () => {
    try {
      const res = await fetch('/api/public/company');
      const data = await res.json();
      if (data.success && data.company.name) setCompanyName(data.company.name);
      if (data.success && data.company.poweredBy) setPoweredBy(data.company.poweredBy);
    } catch (error) { console.error('Load company error:', error); }
  };

  const loadProfiles = async () => {
    setLoading(true);
    setProfileLoadError(false);
    try {
      const res = await fetch('/api/public/profiles', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok || data.success !== true || !Array.isArray(data.profiles)) {
        throw new Error('Public profiles unavailable');
      }
      setProfiles(data.profiles);
      setFormData(prev => data.profiles.some((p: Profile) => p.id === prev.profileId)
        ? prev : { ...prev, profileId: '' });
    } catch (error) {
      setProfiles([]);
      setFormData(prev => ({ ...prev, profileId: '' }));
      setProfileLoadError(true);
      console.error('Failed to load profiles:', error);
    } finally { setLoading(false); }
  };

  const loadAreas = async () => {
    try {
      const res = await fetch('/api/public/areas');
      const data = await res.json();
      setAreas(data.areas || []);
    } catch (error) { console.error('Failed to load areas:', error); }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading || profileLoadError || !profiles.some(p => p.id === formData.profileId)) {
      addToast({ type: 'error', title: 'الباقة غير متاحة', description: 'اختر باقة اشتراك PPPoE متاحة أو أعد تحميل القائمة.' });
      return;
    }
    if (!formData.name || !formData.phone || !formData.address || !formData.profileId) {
      addToast({ type: 'error', title: 'بيانات غير مكتملة', description: 'أكمل جميع الحقول المطلوبة' });
      return;
    }
    if (!/^[0-9]{1,20}$/.test(formData.idCardNumber)) {
      addToast({ type: 'error', title: 'رقم الهوية مطلوب', description: 'أدخل رقم الهوية بالأرقام، بحد أقصى 20 رقمًا' });
      return;
    }
    if (!idCardPhoto) {
      addToast({ type: 'error', title: 'صورة الهوية مطلوبة', description: 'ارفع صورة الهوية' });
      return;
    }
    if (formData.latitude === null || formData.longitude === null) {
      addToast({ type: 'error', title: 'الموقع مطلوب', description: 'حدد موقعك على الخريطة' });
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/registrations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...formData, idCardPhoto }),
      });

      const data = await res.json();
      if (res.ok && data.success === true) {
        setSuccess(true);
      } else {
        addToast({ type: 'error', title: 'فشل', description: data.error || 'تعذر إرسال طلب التسجيل' });
      }
    } catch (_error) {
      addToast({ type: 'error', title: 'Error', description: 'تعذر إرسال طلب التسجيل' });
    } finally {
      setSubmitting(false);
    }
  };

  const selectedProfile = profiles.find((p) => p.id === formData.profileId);

  const formatCurrency = (amount: number) => {
    return `${Math.round(Number(amount) || 0).toLocaleString('en-US')} ر.ي`;
  };

  if (loading) {
    return (
      <div className="min-h-dvh bg-muted relative overflow-hidden flex items-center justify-center p-4">
        <Loader2 className="w-12 h-12 animate-spin text-brand-500 relative z-10" />
      </div>
    );
  }

  if (success) {
    return (
      <div className="min-h-dvh bg-muted relative overflow-hidden flex items-center justify-center p-4">
        <div className="relative z-10 bg-muted/80 rounded-2xl border border-green-500/50 p-8 max-w-sm w-full text-center ">
          <div className="w-16 h-16 bg-green-500/20 rounded-full flex items-center justify-center mx-auto mb-4 border border-green-500/50 ">
            <CheckCircle className="w-8 h-8 text-green-500" />
          </div>
          <h2 className="text-xl font-bold mb-2 text-foreground">
            تم إرسال طلب التسجيل
          </h2>
          <p className="text-sm text-muted-foreground/80 mb-6">
            سيتم مراجعة طلبك والتواصل معك من إدارة الشبكة.
          </p>
          <button
            onClick={() => {
              setSuccess(false);
              setFormData({ name: '', phone: '', email: '', address: '', areaId: '', profileId: '', notes: '', referralCode: '', idCardNumber: '', latitude: null, longitude: null });
              setIdCardPhoto('');
              setPreviewFile(undefined);
            }}
            className="w-full px-4 py-3 bg-primary hover:bg-primary text-white text-sm font-bold rounded-xl transition duration-300 "
          >
            تسجيل طلب آخر
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-muted relative py-6 px-4">
      <div className="max-w-lg mx-auto relative z-10">
        {/* Header */}
        <div className="text-center mb-6">
          <div className="inline-flex items-center justify-center w-16 h-16 bg-primary rounded-2xl mb-4">
            <Wifi className="w-8 h-8 text-white " />
          </div>
          <h1 className="salfanet-page-title">
            {companyName}
          </h1>
          <p className="text-sm text-muted-foreground/80 mt-1">طلب اشتراك إنترنت PPPoE</p>
        </div>

        {/* Form Card */}
        <div className="bg-muted/80 rounded-2xl border border-border p-5 ">
          <div className="flex items-center gap-2 mb-5">
            <div className="p-2 bg-primary/10 rounded-lg border border-border flex items-center justify-center">
              <UserPlus className="w-5 h-5 text-primary" />
            </div>
            <h2 className="text-base font-bold text-white">نموذج طلب الاشتراك</h2>
          </div>

          <form onSubmit={handleSubmit} className="space-y-5">
            {/* Personal Info Section */}
            <div className="space-y-4">
              <p className="text-[11px] font-bold text-brand-500 flex items-center gap-2">
                <span className="w-8 h-[1px] bg-gradient-to-r from-brand-500 to-transparent"></span>
                البيانات الشخصية
              </p>

              {/* Name */}
              <div>
                <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-1.5">
                  <UserPlus className="w-3.5 h-3.5 text-brand-500" />
                  الاسم الكامل <span className="text-pink-500">*</span>
                </label>
                <input
                  type="text"
                  placeholder="اسمك الكامل"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  className="w-full px-3 py-2.5 text-sm bg-card border border-border rounded-xl text-white placeholder-muted-foreground/40 focus:border-brand-500 focus:ring-1 focus:ring-brand-500/50 focus: transition outline-none"
                  required
                />
              </div>

              {/* Phone */}
              <div>
                <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-1.5">
                  <Phone className="w-3.5 h-3.5 text-brand-500" />
                  رقم واتساب <span className="text-pink-500">*</span>
                </label>
                <input
                  type="tel"
                  placeholder="+9677XXXXXXXX"
                  value={formData.phone}
                  onChange={(e) => setFormData({ ...formData, phone: normalizeLatinDigits(e.target.value) })}
                  className="w-full px-3 py-2.5 text-sm bg-card border border-border rounded-xl text-white placeholder-muted-foreground/40 focus:border-brand-500 focus:ring-1 focus:ring-brand-500/50 focus: transition outline-none"
                  required
                />
                <p className="text-[11px] text-muted-foreground/60 mt-1">للتواصل معك</p>
              </div>

              {/* Email */}
              <div>
                <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-1.5">
                  <Mail className="w-3.5 h-3.5 text-brand-500" />
                  Email
                </label>
                <input
                  type="email"
                  placeholder="email@example.com (اختياري)"
                  value={formData.email}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                  className="w-full px-3 py-2.5 text-sm bg-card border border-border rounded-xl text-white placeholder-muted-foreground/40 focus:border-brand-500 focus:ring-1 focus:ring-brand-500/50 focus: transition outline-none"
                />
              </div>

              {/* Address */}
              <div>
                <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-1.5">
                  <Home className="w-3.5 h-3.5 text-brand-500" />
                  العنوان الكامل <span className="text-pink-500">*</span>
                </label>
                <textarea
                  placeholder="المحافظة، المديرية، المنطقة، الشارع"
                  value={formData.address}
                  onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                  className="w-full px-3 py-2.5 text-sm bg-card border border-border rounded-xl text-white placeholder-muted-foreground/40 focus:border-brand-500 focus:ring-1 focus:ring-brand-500/50 focus: transition outline-none resize-none"
                  rows={2}
                  required
                />
              </div>

              {/* Area */}
              {areas.length > 0 && (
                <div>
                  <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-1.5">
                    <Map className="w-3.5 h-3.5 text-brand-500" />
                    منطقة الخدمة
                  </label>
                  <select
                    value={formData.areaId}
                    onChange={(e) => setFormData({ ...formData, areaId: e.target.value })}
                    className="w-full px-3 py-2.5 text-sm bg-card border border-border rounded-xl text-white focus:border-brand-500 focus:ring-1 focus:ring-brand-500/50 focus: transition outline-none appearance-none cursor-pointer"
                  >
                    <option value="" className="bg-card">-- اختر المنطقة (اختياري) --</option>
                    {areas.map((area) => (
                      <option key={area.id} value={area.id} className="bg-card">{area.name}</option>
                    ))}
                  </select>
                  <p className="text-[11px] text-muted-foreground/60 mt-1">اختر المنطقة إن كانت متاحة لتسريع معالجة الطلب</p>
                </div>
              )}

              {/* GPS Location */}
              <div>
                <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-1.5">
                  <MapPin className="w-3.5 h-3.5 text-brand-500" />
                  الموقع الجغرافي <span className="text-pink-500">*</span>
                </label>
                <div className="space-y-2">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {/* Auto GPS Button */}
                    <button
                      type="button"
                      onClick={async () => {
                        if (!navigator.geolocation) {
                        addToast({ type: 'error', title: 'الموقع غير مدعوم', description: 'المتصفح لا يدعم تحديد الموقع' });
                          return;
                        }

                        setSubmitting(true);
                        navigator.geolocation.getCurrentPosition(
                          (position) => {
                            setFormData({
                              ...formData,
                              latitude: position.coords.latitude,
                              longitude: position.coords.longitude,
                            });
                            addToast({ type: 'success', title: 'ناجح!', description: 'تم تحديد موقعك' });
                            setSubmitting(false);
                          },
                          (error) => {
                            let errorMsg = 'تعذر تحديد الموقع';
                            if (error.code === 1) errorMsg = 'تم رفض إذن الموقع. فعّل إذن الموقع في المتصفح.';
                            else if (error.code === 2) errorMsg = 'الموقع غير متاح';
                            else if (error.code === 3) errorMsg = 'انتهت مهلة تحديد الموقع';
                            addToast({ type: 'error', title: 'خطأ تحديد الموقع', description: errorMsg });
                            setSubmitting(false);
                          },
                          {
                            enableHighAccuracy: true,
                            timeout: 10000,
                            maximumAge: 0,
                          }
                        );
                      }}
                      disabled={submitting}
                      className="flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-bold bg-primary hover:bg-primary disabled:from-gray-600 disabled:to-gray-600 text-white rounded-xl transition "
                    >
                      {submitting ? (
                        <><Loader2 className="w-3.5 h-3.5 animate-spin" />جارٍ التحديد...</>
                      ) : (
                        <><MapPin className="w-3.5 h-3.5" />تلقائي</>
                      )}
                    </button>

                    {/* Manual GPS Button */}
                    <button
                      type="button"
                      onClick={() => setMapPickerOpen(true)}
                      className="flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-bold border border-brand-500 text-brand-500 hover:bg-brand-500/10 rounded-xl transition"
                    >
                      <MapPin className="w-3.5 h-3.5" />
                      يدوي
                    </button>
                  </div>

                  {formData.latitude !== null && formData.longitude !== null && (
                    <div className="bg-green-500/10 border border-green-500/30 p-3 rounded-xl">
                      <p className="text-xs text-green-500 font-bold flex items-center gap-1.5">
                        <CheckCircle className="w-3.5 h-3.5" />
                        تم حفظ الموقع
                      </p>
                      <p className="text-[11px] text-brand-500 mt-1 font-mono">
                        Lat: {formData.latitude.toFixed(6)}, Lng: {formData.longitude.toFixed(6)}
                      </p>
                    </div>
                  )}
                </div>
                <p className="text-[11px] text-muted-foreground/60 mt-1.5">
                  اختر التحديد التلقائي أو حدد موقعك يدويًا على الخريطة
                </p>
              </div>
            </div>

            {/* Package Selection Section */}
            <div className="space-y-4">
              <p className="text-[11px] font-bold text-brand-500 flex items-center gap-2">
                <span className="w-8 h-[1px] bg-gradient-to-r from-brand-500 to-transparent"></span>
                اختيار الباقة
              </p>

              <div>
                <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-1.5">
                  <Package className="w-3.5 h-3.5 text-brand-500" />
                  باقة الإنترنت <span className="text-pink-500">*</span>
                </label>
                <select
                  value={formData.profileId}
                  onChange={(e) => setFormData({ ...formData, profileId: e.target.value })}
                  className="w-full px-3 py-2.5 text-sm bg-card border border-border rounded-xl text-white focus:border-brand-500 focus:ring-1 focus:ring-brand-500/50 focus: transition outline-none appearance-none cursor-pointer"
                  required
                  disabled={profileLoadError || profiles.length === 0}
                >
                  <option value="" className="bg-card">اختر باقة اشتراك PPPoE</option>
                  {profiles.map((profile) => (
                    <option key={profile.id} value={profile.id} className="bg-card">
                      {profile.name} - {formatCurrency(profile.displayPrice ?? profile.price)} / شهر
                    </option>
                  ))}
                </select>
                {profileLoadError ? (
                  <div role="alert" className="mt-2 text-sm text-destructive">
                    تعذر تحميل باقات الاشتراك.
                    <button type="button" onClick={loadProfiles} className="mx-2 underline">إعادة المحاولة</button>
                  </div>
                ) : profiles.length === 0 ? (
                  <p role="status" className="mt-2 text-sm text-muted-foreground">
                    لا توجد باقات PPPoE نشطة ومتاحة للتسجيل العام. تواصل مع إدارة الشبكة.
                  </p>
                ) : null}
              </div>

              {selectedProfile && (
                <div className="bg-primary/20 p-4 rounded-xl border border-border">
                  <h4 className="text-xs font-bold text-brand-500 mb-2">تفاصيل الباقة</h4>
                  <div className="space-y-2 text-sm">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground/70">الباقة:</span>
                      <span className="font-bold text-white">{selectedProfile.name}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground/70">السعر:</span>
                      <span className="font-bold text-green-500 text-base">{formatCurrency(selectedProfile.displayPrice ?? selectedProfile.price)} / شهر{selectedProfile.ppnRate ? <span className="ml-1 text-[11px] font-normal text-muted-foreground">(شامل الضريبة {selectedProfile.ppnRate}%)</span> : null}</span>
                    </div>
                    {selectedProfile.description && (
                      <p className="pt-2 border-t border-border text-muted-foreground/80 text-xs">{selectedProfile.description}</p>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* ID Card Section */}
            <div className="space-y-4">
              <p className="text-[11px] font-bold text-brand-500 flex items-center gap-2">
                <span className="w-8 h-[1px] bg-gradient-to-r from-brand-500 to-transparent"></span>
                وثائق الهوية (مطلوبة)
              </p>

              {/* KTP Number */}
              <div>
                <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-1.5">
                  <CreditCard className="w-3.5 h-3.5 text-brand-500" />
                  رقم الهوية <span className="text-pink-500">*</span>
                </label>
                <input
                  type="text"
                  placeholder="رقم الهوية"
                  value={formData.idCardNumber}
                  onChange={(e) => setFormData({ ...formData, idCardNumber: sanitizeIntegerInput(e.target.value).slice(0, 20) })}
                  maxLength={20}
                  required
                  className="w-full px-3 py-2.5 text-sm bg-card border border-border rounded-xl text-white placeholder-muted-foreground/40 focus:border-brand-500 focus:ring-1 focus:ring-brand-500/50 focus: transition outline-none font-mono tracking-widest"
                />
              </div>

              {/* KTP Photo */}
              <div>
                <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-1.5">
                  <Camera className="w-3.5 h-3.5 text-brand-500" />
                  صورة الهوية <span className="text-pink-500">*</span>
                </label>
                <CameraPhotoInput
                  photoUrl={idCardPhoto} previewFile={previewFile}
                  onRemove={() => { setPreviewFile(undefined); setIdCardPhoto(''); }}
                  uploading={uploadingPhoto}
                  onUploadFile={async (file) => {
                    setUploadingPhoto(true);
                    try {
                      const fd = new FormData();
                      fd.append('file', file);
                      const res = await fetch('/api/public/upload-registration', { method: 'POST', body: fd });
                      const data = await res.json();
                      if (data.success) {
                        setPreviewFile(file);
                        setIdCardPhoto(data.url);
                        return data.url;
                      }
                      addToast({ type: 'error', title: 'فشل رفع الصورة', description: data.error || 'تعذر رفع صورة الهوية' });
                      return null;
                    } catch {
                      addToast({ type: 'error', title: 'فشل رفع الصورة', description: 'تعذر رفع صورة الهوية' });
                      return null;
                    } finally {
                      setUploadingPhoto(false);
                    }
                  }}
                  onGpsCapture={(lat, lng) => setFormData(prev => ({ ...prev, latitude: lat, longitude: lng }))}
                  theme="dark"
                  hint="JPG/PNG/WebP, بحد أقصى 3MB"
                  previewClassName="h-32"
                />
              </div>
            </div>

            {/* Notes */}
            <div>
              <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-1.5">
                <FileText className="w-3.5 h-3.5 text-brand-500" />
                ملاحظات اختيارية
              </label>
              <textarea
                placeholder="ملاحظات أو طلبات خاصة"
                value={formData.notes}
                onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                className="w-full px-3 py-2.5 text-sm bg-card border border-border rounded-xl text-white placeholder-muted-foreground/40 focus:border-brand-500 focus:ring-1 focus:ring-brand-500/50 focus: transition outline-none resize-none"
                rows={2}
              />
            </div>

            {/* Referral Code */}
            <div>
              <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-1.5">
                <Gift className="w-3.5 h-3.5 text-brand-500" />
                كود الدعوة (اختياري)
              </label>
              <input
                type="text"
                placeholder="أدخل رمز الإحالة (إن وجد)"
                value={formData.referralCode}
                onChange={(e) => setFormData({ ...formData, referralCode: e.target.value.toUpperCase() })}
                maxLength={10}
                className="w-full px-3 py-2.5 text-sm bg-card border border-border rounded-xl text-white placeholder-muted-foreground/40 focus:border-brand-500 focus:ring-1 focus:ring-brand-500/50 focus: transition outline-none font-mono"
              />
              {formData.referralCode && (
                <p className="text-[11px] text-green-500 mt-1 flex items-center gap-1">
                  <CheckCircle className="w-3 h-3" /> سيتم إضافة مكافأة الرصيد بعد التفعيل!
                </p>
              )}
            </div>

            {/* Submit Button */}
            <button
              type="submit"
              disabled={submitting || loading || profileLoadError || !profiles.some(p => p.id === formData.profileId)}
              className="w-full flex items-center justify-center gap-2 px-4 py-3 bg-primary hover:bg-primary disabled:from-gray-600 disabled:to-gray-600 text-white text-sm font-bold rounded-xl transition duration-300 disabled:shadow-none"
            >
              {submitting ? (
                <><Loader2 className="w-4 h-4 animate-spin" />جارٍ الإرسال...</>
              ) : (
                <><UserPlus className="w-4 h-4" />إرسال طلب الاشتراك</>
              )}
            </button>

            <p className="text-[11px] text-center text-muted-foreground/60">
              بإرسال الطلب فإنك توافق على شروط الخدمة
            </p>
          </form>
        </div>

        {/* Footer */}
        <p className="mt-6 text-center text-xs text-muted-foreground/50">
          Powered by <span className="text-brand-500">{poweredBy}</span>
        </p>
      </div>

      <MapPicker
        isOpen={mapPickerOpen}
        onClose={() => setMapPickerOpen(false)}
        onSelect={(lat, lng) => {
          setFormData({ ...formData, latitude: lat, longitude: lng });
          setMapPickerOpen(false);
        }}
        initialLat={formData.latitude || undefined}
        initialLng={formData.longitude || undefined}
      />
    </div>
  );
}

export default function DaftarPage() {
  return (
    <CyberToastProvider>
      <DaftarPageInner />
    </CyberToastProvider>
  );
}
