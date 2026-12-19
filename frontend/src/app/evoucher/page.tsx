'use client';
import { showError, showWarning } from '@/lib/sweetalert';
import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { Wifi, ShoppingCart, Loader2, CheckCircle, Zap, Clock, Phone, User, Mail, Bell } from 'lucide-react';
import { formatCurrency } from '@/lib/utils';

interface Profile {
  id: string;
  name: string;
  sellingPrice: number;
  speed: string;
  validityValue: number;
  validityUnit: string;
  eVoucherAccess: boolean;
}

export default function EVoucherPage() {
  const router = useRouter();
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const [purchasing, setPurchasing] = useState(false);
  // Keep a single key for retries on this form, including a lost response.
  const attempt = useRef<{ payload: string; key: string } | null>(null);
  const busy = useRef(false);
  const [selectedProfile, setSelectedProfile] = useState<Profile | null>(null);
  const [formData, setFormData] = useState({ name: '', phone: '', email: '', notificationMethod: 'both' });
  const [poweredBy, setPoweredBy] = useState('حضرموت راديوس');

  useEffect(() => { loadProfiles(); loadCompanySettings(); }, []);

  const loadCompanySettings = async () => {
    try {
      const res = await fetch('/api/company/info');
      if (res.ok) {
        const data = await res.json();
        const company = data.data || data;
        if (company.poweredBy) setPoweredBy(company.poweredBy);
      }
    } catch (error) { console.error('Load company error:', error); }
  };

  const loadProfiles = async () => {
    try {
      const res = await fetch('/api/evoucher/profiles', {cache:'no-store'});
      if (res.ok) {
        const data = await res.json();
        setProfiles(data.profiles || []);
      }
    } catch (error) { console.error('Load profiles error:', error); }
    finally { setLoading(false); }
  };

  const handlePurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProfile) { await showWarning('يرجى اختيار الباقة أولًا'); return; }

    if (busy.current) return;
    busy.current = true;
    setPurchasing(true);
    try {
      const order = {
        profileId: selectedProfile.id, expectedSellingPrice: selectedProfile.sellingPrice,
        customerName: formData.name.trim(), customerPhone: formData.phone.trim(),
        customerEmail: formData.email.trim(), notificationMethod: formData.notificationMethod,
        quantity: 1,
      };
      const payload = JSON.stringify(order);
      if (attempt.current?.payload !== payload) {
        const key = Array.from(crypto.getRandomValues(new Uint8Array(32)),
          byte => byte.toString(16).padStart(2, '0')).join('');
        attempt.current = { payload, key };
      }
      const res = await fetch('/api/evoucher/purchase', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...order, requestKey: attempt.current.key }),
      });
      const data = await res.json();
      if (res.ok) router.push(data.order.paymentLink);
      else {
        if (res.status === 409 || res.status === 403 || res.status === 404) {
          attempt.current = null;
          setSelectedProfile(null);
          await loadProfiles();
        }
        await showError(data.error || 'تعذر إنشاء الطلب');
      }
    } catch (_error) {
      await showError('لم يصل تأكيد الطلب. أعد المحاولة بنفس البيانات لاستعادة الطلب.');
    } finally { busy.current = false; setPurchasing(false); }
  };

  const formatValidity = (value: number, unit: string) => {
    const unitMap: { [key: string]: string } = { MINUTES: 'دقيقة', HOURS: 'ساعة', DAYS: 'يوم', MONTHS: 'شهر' };
    return `${value} ${unitMap[unit] || unit}`;
  };

  if (loading) {
    return (
      <div dir="rtl" className="min-h-dvh bg-muted flex items-center justify-center relative overflow-hidden">
        <Loader2 className="w-6 h-6 animate-spin text-primary relative z-10" />
      </div>
    );
  }

  return (
    <div dir="rtl" className="min-h-dvh bg-muted flex flex-col p-4 relative overflow-hidden">

      {/* Header */}
      <div className="max-w-5xl mx-auto px-4 mb-5 relative z-10">
        {/* Title Section */}
        <div className="text-center">
          <div className="inline-flex items-center justify-center w-14 h-14 bg-card border border-border rounded-xl  mb-3 backdrop-blur-md">
            <Wifi className="w-7 h-7 text-primary" />
          </div>
          <h1 className="salfanet-page-title">شراء كرت واي فاي</h1>
          <p className="text-sm text-muted-foreground tracking-wide">اختر الباقة المناسبة لاحتياجك</p>
        </div>
      </div>

      {/* Content */}
      <div className="max-w-5xl mx-auto px-4 relative z-10">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Packages */}
          <div className="lg:col-span-2">
            <h2 className="text-base font-bold mb-4 flex items-center gap-2 text-foreground">
              <Zap className="w-5 h-5 text-primary" />
              الباقات المتاحة
            </h2>

            {profiles.length === 0 ? (
              <div className="bg-card backdrop-blur-md border-2 border-dashed border-border rounded-lg p-6 text-center">
                <Wifi className="w-8 h-8 text-primary/60 mx-auto mb-2" />
                <p className="text-sm text-muted-foreground">لا توجد باقات متاحة حاليًا</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {profiles.map((profile) => (
                  <div
                    key={profile.id}
                    onClick={() => { if (!busy.current) setSelectedProfile(profile); }}
                    className={`bg-card rounded-lg p-4 cursor-pointer transition ${
                      selectedProfile?.id === profile.id
                        ? 'border border-brand-500 '
                        : 'border border-border hover:border-brand-500/50'
                    }`}
                  >
                    <div className="flex justify-between items-start mb-3">
                      <div className="flex-1">
                        <span className="inline-flex items-center gap-1 px-2 py-1 bg-brand-500/10 text-primary border border-brand-500/50 text-[11px] font-semibold rounded-md mb-2 ">
                          <Clock className="w-3 h-3" />
                          {formatValidity(profile.validityValue, profile.validityUnit)}
                        </span>
                        <h3 className="text-base font-bold text-foreground line-clamp-1 mb-1 ">{profile.name}</h3>
                        <div className="flex items-center text-xs text-muted-foreground mt-1">
                          <Wifi className="w-3.5 h-3.5 me-1 text-primary" />
                          <bdi dir="ltr">{profile.speed}</bdi>
                        </div>
                      </div>
                      {selectedProfile?.id === profile.id && (
                        <CheckCircle className="w-5 h-5 text-primary" />
                      )}
                    </div>
                    <div className="pt-3 border-t border-border flex justify-between items-center">
                      <div>
                        <p className="text-[11px] text-muted-foreground font-medium">السعر</p>
                        <p className="text-base font-bold text-primary">{formatCurrency(profile.sellingPrice)}</p>
                      </div>
                      <button type="button" disabled={purchasing} aria-pressed={selectedProfile?.id === profile.id} aria-label={`اختيار ${profile.name}`} className={`min-h-11 px-3 py-1.5 text-xs font-bold rounded-md transition ${
                        selectedProfile?.id === profile.id
                          ? 'bg-brand-500 text-white '
                          : 'border border-brand-500/50 text-primary hover:border-brand-500 hover:bg-brand-500/10'
                      }`}>
                        {selectedProfile?.id === profile.id ? 'مختار' : 'اختيار'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Order Form */}
          <div>
            <div className="bg-card border border-border rounded-lg  sticky top-4">
              <div className="p-4 border-b-2 border-border">
                <h3 className="flex items-center gap-2 text-base font-bold text-primary">
                  <ShoppingCart className="w-5 h-5 text-primary" />
                  ملخص الطلب
                </h3>
              </div>
              <div className="p-4 space-y-4">
                {selectedProfile ? (
                  <div className="bg-primary/10 border border-border rounded-lg p-3 ">
                    <p className="text-xs font-bold text-primary mb-2">الباقة المختارة</p>
                    <p className="text-base font-bold text-foreground mb-1 ">{selectedProfile.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {formatValidity(selectedProfile.validityValue, selectedProfile.validityUnit)}
                    </p>
                    <div className="pt-3 mt-3 border-t-2 border-border flex justify-between items-baseline">
                      <span className="text-xs text-primary font-semibold">الإجمالي المستحق</span>
                      <span className="text-xl font-bold text-primary">{formatCurrency(selectedProfile.sellingPrice)}</span>
                    </div>
                  </div>
                ) : (
                  <div className="bg-card/50 border-2 border-dashed border-border rounded-lg p-5 text-center">
                    <Wifi className="w-8 h-8 text-primary/60 mx-auto mb-2" />
                    <p className="text-sm text-muted-foreground font-medium">اختر الباقة أولًا</p>
                  </div>
                )}

                <form onSubmit={handlePurchase} className="space-y-4">
                  <div>
                    <label className="flex items-center gap-1.5 text-xs font-semibold text-primary mb-2">
                      <User className="w-3.5 h-3.5 text-primary" /> الاسم الكامل *
                    </label>
                    <input
                      type="text" aria-label="الاسم الكامل" disabled={purchasing}
                      value={formData.name}
                      onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                      required
                      placeholder="أدخل اسمك الكامل"
                      className="w-full px-3 py-2 text-sm border border-border rounded-lg bg-card/50 text-foreground placeholder:text-muted-foreground/40 focus:ring-2 focus:ring-brand-500 focus:border-brand-500 transition"
                    />
                  </div>

                  <div>
                    <label className="flex items-center gap-1.5 text-xs font-semibold text-primary mb-2">
                      <Bell className="w-3.5 h-3.5 text-primary" /> إرسال رمز الكرت عبر
                    </label>
                    <div className="space-y-1.5">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="radio" name="delivery" disabled={purchasing}
                          value="whatsapp"
                          checked={formData.notificationMethod === 'whatsapp'}
                          onChange={(e) => setFormData({ ...formData, notificationMethod: e.target.value })}
                          className="w-3.5 h-3.5 text-primary focus:ring-2 focus:ring-brand-500"
                        />
                        <span className="text-xs text-muted-foreground">واتساب فقط</span>
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="radio" name="delivery" disabled={purchasing}
                          value="email"
                          checked={formData.notificationMethod === 'email'}
                          onChange={(e) => setFormData({ ...formData, notificationMethod: e.target.value })}
                          className="w-3.5 h-3.5 text-primary focus:ring-2 focus:ring-brand-500"
                        />
                        <span className="text-xs text-muted-foreground">البريد الإلكتروني فقط</span>
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="radio" name="delivery" disabled={purchasing}
                          value="both"
                          checked={formData.notificationMethod === 'both'}
                          onChange={(e) => setFormData({ ...formData, notificationMethod: e.target.value })}
                          className="w-3.5 h-3.5 text-primary focus:ring-2 focus:ring-brand-500"
                        />
                        <span className="text-xs text-muted-foreground">واتساب والبريد الإلكتروني</span>
                      </label>
                    </div>
                  </div>

                  {(formData.notificationMethod === 'whatsapp' || formData.notificationMethod === 'both') && (
                    <div>
                      <label className="flex items-center gap-1.5 text-xs font-semibold text-primary mb-2">
                        <Phone className="w-3.5 h-3.5 text-primary" /> رقم الواتساب *
                      </label>
                      <input
                        type="tel" dir="ltr" aria-label="رقم الواتساب" disabled={purchasing}
                        value={formData.phone}
                        onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                        required
                        placeholder="+967 7XX XXX XXX"
                        className="w-full px-3 py-2 text-sm border border-border rounded-lg bg-card/50 text-foreground placeholder:text-muted-foreground/40 focus:ring-2 focus:ring-brand-500 focus:border-brand-500 transition"
                      />
                    </div>
                  )}

                  {(formData.notificationMethod === 'email' || formData.notificationMethod === 'both') && (
                    <div>
                      <label className="flex items-center gap-1.5 text-xs font-semibold text-primary mb-2">
                        <Mail className="w-3.5 h-3.5 text-primary" /> البريد الإلكتروني *
                      </label>
                      <input
                        type="email" dir="ltr" aria-label="البريد الإلكتروني" disabled={purchasing}
                        value={formData.email}
                        onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                        required
                        placeholder="name@example.com"
                        className="w-full px-3 py-2 text-sm border border-border rounded-lg bg-card/50 text-foreground placeholder:text-muted-foreground/40 focus:ring-2 focus:ring-brand-500 focus:border-brand-500 transition"
                      />
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={!selectedProfile || purchasing}
                    className="w-full flex items-center justify-center gap-2 px-4 py-3 bg-brand-500 hover:bg-brand-500/90 disabled:bg-primary/10 disabled:cursor-not-allowed disabled:shadow-none disabled:text-muted-foreground/40 text-white font-bold rounded-lg transition text-sm"
                  >
                    {purchasing ? (
                      <><Loader2 className="w-5 h-5 animate-spin" />جاري المعالجة...</>
                    ) : (
                      <><ShoppingCart className="w-5 h-5" />اشتر الآن</>
                    )}
                  </button>

                  <p className="text-xs text-center text-muted-foreground font-medium">
                    بالمتابعة توافق على الشروط والأحكام
                  </p>
                </form>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Footer */}
      <div className="mt-8 py-4 border-t border-primary/30">
        <p className="text-center text-[11px] text-gray-500">بدعم من {poweredBy}</p>
      </div>
    </div>
  );
}
