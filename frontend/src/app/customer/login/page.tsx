'use client';

import { HadramoutBrand } from '@/components/HadramoutBrand';
import { sanitizeHtml } from '@/lib/sanitize-html';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { LoginLogo } from '@/components/auth/LoginLogo';
import { Shield, Smartphone, Lock, ArrowRight, Loader2, ChevronLeft, Wifi, AlertCircle, Download } from 'lucide-react';
import { ThemeSwitcher } from '@/components/ao';
import { useApkRelease } from '@/hooks/useApkRelease';

function customerDestination() {
  const params = new URLSearchParams(window.location.search);
  const id = params.get('invoiceId');
  if (params.get('from') === 'invoices' && id && /^[a-zA-Z0-9_-]{1,128}$/.test(id)) {
    return '/customer/invoices?' + new URLSearchParams({ invoiceId: id });
  }
  return params.get('from') === 'isolated' ? '/isolated' : '/customer';
}

export default function CustomerLoginPage() {
  const router = useRouter();
  const [step, setStep] = useState<'phone' | 'otp'>('phone');
  const apk = useApkRelease('customer');
  const [identifier, setIdentifier] = useState('');
  const [passwordMode, setPasswordMode] = useState(false);
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [expiresIn, setExpiresIn] = useState(5);
  const [companyName, setCompanyName] = useState('حضرموت رايدوس');
  const [companyLogo, setCompanyLogo] = useState<string | null>(null);
  const [footerText, setFooterText] = useState('');
  const [brandLoaded, setBrandLoaded] = useState(false);

  useEffect(() => {
    // If already logged in as customer, redirect to customer portal
    const existingToken = localStorage.getItem('customer_token');
    if (existingToken && new URLSearchParams(window.location.search).get('from') !== 'isolated') {
      router.replace(customerDestination());
      return;
    }

    fetch('/api/public/company')
      .then(res => res.json())
      .then(data => {
        if (data.success && data.company.name) {
          setCompanyName(data.company.name);
        }
        if (data.success && data.company.logo) {
          setCompanyLogo(data.company.logo);
        }
        if (data.success && data.company.footerCustomer) {
          setFooterText(data.company.footerCustomer);
        } else if (data.success && data.company.poweredBy) {
          setFooterText(`بدعم من ${data.company.poweredBy}`);
        }
      })
      .catch(err => console.error('Load company name error:', err))
      .finally(() => setBrandLoaded(true));
  }, [router]);

  const handleSendOTP = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    try {
      const checkRes = await fetch('/api/customer/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier, ...(passwordMode ? { password } : {}) }),
      });

      const checkData = await checkRes.json();

      if (!checkData.success) {
        setError(checkData.error || 'الرقم غير مسجل');
        setLoading(false);
        return;
      }

      if (!checkData.requireOTP) {
        setPassword('');
        localStorage.setItem('customer_token', checkData.token);
        localStorage.setItem('customer_user', JSON.stringify(checkData.user));
        router.push(customerDestination());
        return;
      }

      const userPhone = checkData.user?.phone || identifier;

      const res = await fetch('/api/customer/auth/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: userPhone }),
      });

      const data = await res.json();

      if (data.success) {
        setPhone(userPhone);
        setExpiresIn(data.expiresIn || 5);
        setStep('otp');
      } else {
        setError(data.error || 'تعذر إرسال رمز التحقق. قد تكون خدمة واتساب غير متاحة حاليًا.');
      }
    } catch (err: unknown) {
      console.error('Login error:', err);
      setError('حدث خطأ. يرجى المحاولة مجددًا.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOTP = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    try {
      const res = await fetch('/api/customer/auth/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone, otpCode: otp }),
      });

      const data = await res.json();

      if (data.success) {
        localStorage.setItem('customer_token', data.token);
        localStorage.setItem('customer_user', JSON.stringify(data.user));
        router.push(customerDestination());
      } else {
        setError(data.error || 'رمز التحقق غير صحيح');
      }
    } catch (_err: unknown) {
      setError('حدث خطأ. يرجى المحاولة مجددًا.');
    } finally {
      setLoading(false);
    }
  };

  const handleBack = () => {
    setStep('phone');
    setOtp('');
    setError('');
  };

  if (!brandLoaded) {
    return <div className="min-h-dvh bg-background" />;
  }

  return (
    <div className="min-h-dvh flex flex-col lg:flex-row bg-background transition-colors duration-300">
      {/* ── Mobile Brand Header (mobile only) ── */}
      <div className="lg:hidden bg-brand-600 px-6 pt-10 pb-8 relative overflow-hidden flex-shrink-0">
        <div className="absolute top-[-50px] right-[-50px] w-40 h-40 bg-white/10 rounded-full pointer-events-none" />
        <div className="absolute bottom-[-30px] left-[-30px] w-28 h-28 bg-white/5 rounded-full pointer-events-none" />
        <div className="relative z-10">
          <span className="text-xs font-semibold text-cyan-100">بوابة المشتركين</span>
          <h1 className="text-3xl font-extrabold text-white mt-1 leading-tight">
            <HadramoutBrand companyName={companyName} />
          </h1>
          <p className="text-sm text-blue-100/80 mt-2 leading-relaxed">
            راجع فواتيرك وادفع إلكترونيًا وتابع حالة اشتراك الإنترنت في أي وقت.
          </p>
          <div className="flex flex-wrap gap-2 mt-4">
            {['الفواتير الإلكترونية', 'دفع سهل', 'إشعارات واتساب'].map(f => (
              <span key={f} className="text-xs font-medium bg-white/20 text-white px-3 py-1 rounded-full">{f}</span>
            ))}
          </div>
        </div>
      </div>
      {/* ── Left Panel: Login Form ── */}
      <div className="flex items-start justify-center w-full lg:w-[430px] lg:min-h-dvh bg-card border-r border-border shadow-lg px-4 pt-6 pb-6 sm:px-8 sm:pt-10 lg:pt-14 sm:pb-10 flex-shrink-0 relative">

        {/* Theme Toggle: di pojok kanan atas agar tidak menggeser formulir,
            dan menunya terbuka ke kiri di dalam layar */}
        <div className="absolute right-3 top-3 z-20 sm:right-4 sm:top-4">
          <ThemeSwitcher />
        </div>

        <div className="w-full max-w-[320px]">

          <LoginLogo src={companyLogo} alt={companyName} fallbackIcon={Shield} />
           <div className="my-3 min-w-0 text-center text-foreground"><HadramoutBrand companyName={companyName} compact /></div>

          {/* Subtitle */}
          <p className="text-center text-sm text-primary font-semibold mb-6">
            {step === 'otp' ? 'التحقق من رمز OTP' : 'بوابة المشتركين'}
          </p>

          {/* Error */}
          {error && (
            <div className="mb-4 p-3 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-700/50 rounded-xl flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
              <p className="text-xs text-red-600 dark:text-red-400 font-medium">{error}</p>
            </div>
          )}

          {step === 'phone' ? (
            <form onSubmit={handleSendOTP} className="space-y-4">
              <div className="flex rounded-xl overflow-hidden border border-border focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20 transition">
                <div className="bg-primary px-4 flex items-center justify-center flex-shrink-0">
                  <Smartphone className="w-5 h-5 text-white" />
                </div>
                <input
                  type="text"
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  className="flex-1 px-4 py-3 text-sm bg-muted text-foreground placeholder:text-muted-foreground focus:bg-input focus:outline-none transition-colors"
                  placeholder={passwordMode ? "اسم مستخدم المشترك" : "+967 7XX XXX XXX أو معرف المشترك"}
                  disabled={loading}
                />
              </div>
              <p className="text-xs text-gray-400 dark:text-slate-500 -mt-1">
                {passwordMode ? "استخدم كلمة مرور حساب المشترك إذا كان OTP معطلًا." : "رقم واتساب المسجل بصيغته الدولية أو معرف المشترك."}
              </p>

              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={passwordMode} disabled={loading} onChange={e=>{setPasswordMode(e.target.checked);setPassword('');setError('');}}/> الدخول باسم المستخدم وكلمة المرور (عند تعطيل OTP)</label>
              {passwordMode && <input aria-label="كلمة المرور" type="password" autoComplete="current-password" required dir="ltr" className="w-full rounded-xl border border-border bg-card p-3" disabled={loading} value={password} onChange={e=>setPassword(e.target.value)}/>}
              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 ao-gradient-primary hover:brightness-110 disabled:opacity-50 text-white text-sm font-semibold rounded-xl transition shadow-sm flex items-center justify-center gap-2"
              >
                {loading ? (
                  <><Loader2 className="w-4 h-4 animate-spin" />جارٍ المعالجة...</>
                ) : (
                  <>تسجيل الدخول<ArrowRight className="w-4 h-4" /></>
                )}
              </button>


            </form>
          ) : (
            <form onSubmit={handleVerifyOTP} className="space-y-4">
              <div className="flex rounded-xl overflow-hidden border border-border focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20 transition">
                <div className="bg-primary px-4 flex items-center justify-center flex-shrink-0">
                  <Lock className="w-5 h-5 text-white" />
                </div>
                <input
                  type="text"
                  required
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').substring(0, 6))}
                  className="flex-1 px-4 py-4 text-center text-xl font-mono tracking-widest bg-muted text-foreground placeholder:text-muted-foreground focus:bg-input focus:outline-none transition-colors"
                  placeholder="000000"
                  maxLength={6}
                  disabled={loading}
                  autoFocus
                />
              </div>
              <p className="text-xs text-center text-gray-400 dark:text-slate-500">
                أُرسل الرمز إلى <strong className="text-primary">{identifier}</strong>
                <br />صالح لمدة {expiresIn} دقيقة
              </p>

              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={handleBack}
                  disabled={loading}
                  className="flex-1 py-3 bg-muted hover:bg-muted/80 disabled:opacity-50 text-foreground text-sm font-semibold rounded-lg transition flex items-center justify-center gap-2"
                >
                  <ChevronLeft className="w-4 h-4" />رجوع
                </button>
                <button
                  type="submit"
                  disabled={loading || otp.length !== 6}
                  className="flex-[2] py-3 ao-gradient-primary hover:brightness-110 disabled:opacity-50 text-white text-sm font-semibold rounded-xl transition flex items-center justify-center gap-2"
                >
                  {loading ? <><Loader2 className="w-4 h-4 animate-spin" />جارٍ التحقق...</> : 'تحقق'}
                </button>
              </div>

              <button
                type="button"
                onClick={() => { setStep('phone'); setOtp(''); setError(''); }}
                disabled={loading}
                className="w-full text-xs text-muted-foreground hover:text-primary transition-colors"
              >
                إعادة إرسال الرمز
              </button>
            </form>
          )}

          {/* Register Buttons */}
          {step === 'phone' && (
            <div className="mt-5 pt-4 border-t border-gray-100 dark:border-slate-700">
              <p className="text-xs text-center text-muted-foreground mb-3 font-medium">تسجيل جديد</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => router.push('/daftar')}
                  className="py-2.5 px-3 bg-muted hover:bg-primary/5 border border-border text-foreground text-xs font-medium rounded-lg transition"
                >
                  تسجيل مشترك
                </button>
                <button
                  type="button"
                  onClick={() => router.push('/agent')}
                  className="py-2.5 px-3 bg-muted hover:bg-primary/5 border border-border text-foreground text-xs font-medium rounded-lg transition"
                >
                  تسجيل موزع
                </button>
              </div>
              <button
                type="button"
                onClick={() => router.push('/evoucher')}
                className="w-full mt-3 py-2.5 bg-muted hover:bg-primary/5 border border-border text-muted-foreground text-xs font-medium rounded-lg transition flex items-center justify-center gap-2"
              >
                <Wifi className="w-4 h-4" />
                شراء كرت WiFi
              </button>
            </div>
          )}

          {/* App Download */}
          {apk && (
            <a
              href={apk.url}
              className="mt-5 flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg border border-primary/30 bg-primary/5 hover:bg-primary/10 text-primary text-xs font-semibold transition"
            >
              <Download className="w-4 h-4" />
              تنزيل تطبيق Android
            </a>
          )}

          {/* Footer */}
          <p className="text-center text-xs text-muted-foreground mt-6">{footerText}</p>
        </div>
      </div>

      {/* ── Right Panel: Brand Info ── */}
      <div className="hidden lg:flex flex-1 salfanet-featured bg-background items-center justify-center px-12 py-8 relative overflow-hidden">

        <div className="max-w-[calc(100%-2rem)] sm:max-w-lg w-full relative z-10">
          <div className="mb-2">
            <span className="text-xs font-semibold text-primary">بوابة المشتركين</span>
          </div>
          <h1 className="text-3xl sm:text-4xl md:text-5xl font-extrabold leading-tight mb-1 text-foreground">
            <HadramoutBrand companyName={companyName} />
          </h1>
          <div className="mb-4 h-1.5 w-28 rounded-full bg-cyan-500" />
              <p className="text-base text-muted-foreground mb-8 leading-relaxed">
            بوابة الخدمة الذاتية لمشتركي الإنترنت. راجع فواتيرك وادفع إلكترونيًا وتابع حالة اشتراك الإنترنت في أي وقت.
          </p>

          <div className="grid grid-cols-3 gap-4 mb-8">
            <div className="bg-card rounded-2xl p-4 shadow-sm border border-border text-center">
              <div className="w-10 h-10 bg-cyan-100 dark:bg-cyan-900/40 rounded-xl flex items-center justify-center mx-auto mb-3">
                <svg className="w-5 h-5 text-cyan-600 dark:text-cyan-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
              </div>
              <p className="text-sm font-bold text-foreground mb-1">الفواتير الإلكترونية</p>
              <p className="text-xs text-muted-foreground leading-snug">عرض الفواتير وتنزيلها في أي وقت</p>
            </div>
            <div className="bg-card rounded-2xl p-4 shadow-sm border border-border text-center">
              <div className="w-10 h-10 bg-primary/10 rounded-xl flex items-center justify-center mx-auto mb-3">
                <svg className="w-5 h-5 text-primary dark:text-[#a5b4fc]" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z" /></svg>
              </div>
              <p className="text-sm font-bold text-foreground mb-1">دفع سهل</p>
              <p className="text-xs text-muted-foreground leading-snug">QRIS والمصارف ونقاط البيع</p>
            </div>
            <div className="bg-card rounded-2xl p-4 shadow-sm border border-border text-center">
              <div className="w-10 h-10 bg-green-100 dark:bg-green-900/40 rounded-xl flex items-center justify-center mx-auto mb-3">
                <svg className="w-5 h-5 text-green-600 dark:text-green-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" /></svg>
              </div>
              <p className="text-sm font-bold text-foreground mb-1">إشعارات واتساب</p>
              <p className="text-xs text-muted-foreground leading-snug">تذكيرات تلقائية عبر واتساب</p>
            </div>
          </div>

          <div className="space-y-3">
            {[
              { color: 'bg-primary', text: 'الفواتير الرقمية — تنزيل الفواتير الشهرية وطباعتها بسهولة' },
              { color: 'bg-blue-500', text: 'سجل المدفوعات — متابعة جميع المعاملات في أي وقت' },
              { color: 'bg-green-500', text: 'الخدمة الذاتية — إدارة حسابك دون الحاجة إلى الاتصال' },
            ].map((item, i) => (
                <div key={i} className="flex items-center gap-3 bg-card/70 rounded-xl px-4 py-3 border border-border/60">
                <span className={`w-2 h-2 rounded-full flex-shrink-0 ${item.color}`} />
                <p className="text-sm text-foreground/80" dangerouslySetInnerHTML={{ __html: sanitizeHtml(item.text) }} />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
