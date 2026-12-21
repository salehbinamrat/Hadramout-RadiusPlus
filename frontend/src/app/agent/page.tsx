'use client';

import { HadramoutBrand } from '@/components/HadramoutBrand';
import { sanitizeHtml } from '@/lib/sanitize-html';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { LoginLogo } from '@/components/auth/LoginLogo';
import { LogIn, Phone, Loader2, Shield, Ticket, MessageCircle, Lock, ChevronLeft, ArrowRight } from 'lucide-react';
import { showError } from '@/lib/sweetalert';
import { useTranslation } from '@/hooks/useTranslation';
import { clearAgentSession } from '@/lib/api/agent-session';
import { apiAgent, ApiError } from '@/lib/api';
import { normalizeCompanyWhatsApp } from '@/lib/customer-support-whatsapp';

export default function AgentLoginPage() {
  const router = useRouter();
  const { t } = useTranslation();
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [challengeId, setChallengeId] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [step, setStep] = useState<'phone' | 'otp'>('phone');
  const [otp, setOtp] = useState('');
  const [otpPhone, setOtpPhone] = useState('');
  const [expiresIn, setExpiresIn] = useState(5);
  const [companyPhone, setCompanyPhone] = useState('');
  const [poweredBy, setPoweredBy] = useState('');
  const [companyLogo, setCompanyLogo] = useState<string | null>(null);
  const [companyName, setCompanyName] = useState('');
  const [brandLoaded, setBrandLoaded] = useState(false);

  useEffect(() => {
    fetch('/api/public/company', { cache: 'no-store' })
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (data?.success && data.company) {
          if (data.company.logo) setCompanyLogo(data.company.logo);
          if (data.company.name) setCompanyName(data.company.name);
          if (data.company.footerAgent) {
            setPoweredBy(data.company.footerAgent);
          }
          setCompanyPhone(normalizeCompanyWhatsApp(data.company.phone) || '');
        }
      })
      .catch(() => {})
      .finally(() => setBrandLoaded(true));
  }, []);

  const completeLogin = (data: { success: boolean; agent?: { id: string } }) => {
    if (!data.success || !data.agent?.id) throw new Error('Invalid login response');
    setChallengeId('');
    setOtp('');
    clearAgentSession(true);
    router.replace('/agent/dashboard');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const data = await apiAgent<{ agent: { id: string; name: string; phone: string }; success: boolean; requireOTP?: boolean; challengeId?: string; phone?: string; expiresIn?: number; error?: string }>(
        '/api/agent/login',
        {
          method: 'POST',
          body: JSON.stringify({ phone, password }),
        },
      );

      setPassword('');
      if (data.requireOTP) {
        if (!data.challengeId) throw new Error('Missing challenge');
        setChallengeId(data.challengeId);
        setOtpPhone(data.phone || phone);
        setExpiresIn(data.expiresIn || 5);
        setStep('otp');
        return;
      }

      completeLogin(data);
    } catch (error) {
      if (error instanceof ApiError) {
        setError(error.message || t('agent.portal.errors.loginFailed'));
        await showError(error.message || t('agent.portal.errors.loginFailed'));
      } else {
        setError(t('agent.portal.errors.tryAgain'));
        await showError(t('agent.portal.errors.tryAgain'));
      }
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOTP = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const data = await apiAgent<{ agent: { id: string; name: string; phone: string; email?: string }; success: boolean; error?: string }>(
        '/api/agent/verify-otp',
        {
          method: 'POST',
          body: JSON.stringify({ phone: otpPhone, otpCode: otp, challengeId }),
        },
      );

      completeLogin(data);
    } catch (error) {
      if (error instanceof ApiError) {
        setError(error.message || 'رمز التحقق غير صحيح');
      } else {
        setError('حدث خطأ. يرجى المحاولة مجددًا.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleBack = () => {
    setStep('phone');
    setChallengeId('');
    setOtp('');
    setError('');
  };

  if (!brandLoaded) {
    return <div className="min-h-dvh bg-background" />;
  }

  return (
    <div className="min-h-dvh flex flex-col lg:flex-row bg-background">
      {/* ── Mobile Brand Header (mobile only) ── */}
      <div className="lg:hidden bg-indigo-600 px-6 pt-10 pb-8 relative overflow-hidden flex-shrink-0">
        <div className="absolute top-[-50px] right-[-50px] w-40 h-40 bg-white/10 rounded-full pointer-events-none" />
        <div className="absolute bottom-[-30px] left-[-30px] w-28 h-28 bg-white/5 rounded-full pointer-events-none" />
        <div className="relative z-10">
          <span className="text-xs font-semibold text-indigo-200">بوابة الموزعين</span>
          <h1 className="text-3xl font-extrabold text-white mt-1 leading-tight">
            <HadramoutBrand companyName={companyName} />
          </h1>
          <p className="text-sm text-indigo-100/80 mt-2 leading-relaxed">
            أدر مبيعات الكروت وتابع العمولات وسجل المشتركين في منطقتك.
          </p>
          <div className="flex flex-wrap gap-2 mt-4">
            {['العمولات المباشرة', 'كروت Hotspot', 'ملخص المبيعات'].map(f => (
              <span key={f} className="text-xs font-medium bg-white/20 text-white px-3 py-1 rounded-full">{f}</span>
            ))}
          </div>
        </div>
      </div>
      {/* ── Left Panel: Login Form ── */}
      <div className="flex items-start justify-center w-full lg:w-[430px] lg:min-h-dvh bg-card border-r border-border shadow-lg px-4 pt-6 pb-6 sm:px-8 sm:pt-10 lg:pt-14 sm:pb-10 flex-shrink-0">
        <div className="w-full max-w-[320px]">

          <LoginLogo src={companyLogo} alt={companyName} fallbackIcon={Ticket} />
           <div className="my-3 min-w-0 text-center text-foreground"><HadramoutBrand companyName={companyName} compact /></div>

          {/* Subtitle */}
          <p className="text-center text-sm text-indigo-600 dark:text-indigo-400 font-semibold mb-6">
            {step === 'otp' ? 'التحقق من رمز OTP' : t('agent.portal.loginSubtitle')}
          </p>

          {/* Error */}
          {error && (
            <div className="mb-4 p-3 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-700/50 rounded-xl">
              <p className="text-xs text-red-600 dark:text-red-400 font-medium flex items-center gap-2">
                <Shield className="w-4 h-4 flex-shrink-0" />{error}
              </p>
            </div>
          )}

          {step === 'phone' ? (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="flex rounded-lg overflow-hidden border border-gray-300 dark:border-slate-600 focus-within:border-indigo-500 dark:focus-within:border-indigo-400 focus-within:ring-2 focus-within:ring-indigo-200 dark:focus-within:ring-indigo-800/50 transition">
              <div className="bg-indigo-600 px-4 flex items-center justify-center flex-shrink-0">
                <Phone className="w-5 h-5 text-white" />
              </div>
              <input
                type="tel" dir="ltr" autoComplete="username" aria-label="رقم الهاتف"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+967 7XX XXX XXX"
                required
                className="flex-1 px-4 py-3 text-sm bg-blue-50 dark:bg-slate-900 text-gray-900 dark:text-slate-100 placeholder:text-gray-400 dark:placeholder:text-slate-500 focus:bg-white dark:focus:bg-slate-800 focus:outline-none transition-colors"
              />
            </div>

            <div className="flex rounded-lg overflow-hidden border border-gray-300 dark:border-slate-600 focus-within:ring-2 focus-within:ring-indigo-400">
              <div className="bg-indigo-600 px-4 flex items-center justify-center"><Lock className="w-5 h-5 text-white" /></div>
              <input type="password" required minLength={12} maxLength={72} autoComplete="current-password"
                value={password} onChange={e => setPassword(e.target.value)} placeholder="كلمة المرور" aria-label="كلمة المرور"
                className="min-w-0 flex-1 px-4 py-3 text-sm bg-blue-50 dark:bg-slate-900 focus:outline-none" />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 ao-gradient-primary hover:brightness-110 disabled:opacity-50 text-white text-sm font-semibold rounded-xl transition shadow-sm flex items-center justify-center gap-2"
            >
              {loading ? (
                <><Loader2 className="w-4 h-4 animate-spin" />{t('agent.portal.loggingIn')}</>
              ) : (
                <><LogIn className="w-4 h-4" />{t('agent.portal.login')}</>
              )}
            </button>
          </form>
          ) : (
          <form onSubmit={handleVerifyOTP} className="space-y-4">
            <div className="flex rounded-lg overflow-hidden border border-gray-300 dark:border-slate-600 focus-within:border-indigo-500 dark:focus-within:border-indigo-400 focus-within:ring-2 focus-within:ring-indigo-200 dark:focus-within:ring-indigo-800/50 transition">
              <div className="bg-indigo-600 px-4 flex items-center justify-center flex-shrink-0">
                <Lock className="w-5 h-5 text-white" />
              </div>
              <input
                type="text"
                required
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').substring(0, 6))}
                className="flex-1 px-4 py-4 text-center text-xl font-mono tracking-widest bg-blue-50 dark:bg-slate-900 text-gray-900 dark:text-slate-100 placeholder:text-gray-400 dark:placeholder:text-slate-500 focus:bg-white dark:focus:bg-slate-800 focus:outline-none transition-colors"
                placeholder="000000"
                maxLength={6}
                disabled={loading}
                autoFocus
              />
            </div>
            <p className="text-xs text-center text-gray-400 dark:text-slate-500">
              أُرسل الرمز إلى <strong className="text-indigo-600 dark:text-indigo-400">{phone}</strong>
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
                {loading ? <><Loader2 className="w-4 h-4 animate-spin" />جارٍ التحقق...</> : <>تحقق<ArrowRight className="w-4 h-4" /></>}
              </button>
            </div>

          </form>
          )}

          {/* WhatsApp contact */}
          {step === 'phone' && companyPhone && (
            <div className="mt-5 pt-4 border-t border-border text-center">
              <p className="text-xs text-muted-foreground mb-2">{t('agent.portal.notRegistered')}</p>
              <a
                href={`https://wa.me/${companyPhone}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-sm text-emerald-600 dark:text-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300 font-medium transition-colors"
              >
                <MessageCircle className="w-4 h-4" />
                {t('agent.portal.contactAdmin')}
              </a>
            </div>
          )}

          {/* Footer */}
          {step === 'phone' && <p className="text-center text-xs text-muted-foreground/70 mt-8">{poweredBy}</p>}
        </div>
      </div>

      {/* ── Right Panel: Brand Info ── */}
      <div className="hidden lg:flex flex-1 bg-gradient-to-br from-slate-100 via-white to-violet-50 dark:from-slate-950 dark:via-slate-900 dark:to-slate-900 items-center justify-center px-12 py-8 relative overflow-hidden">

        <div className="max-w-[calc(100%-2rem)] sm:max-w-lg w-full relative z-10">
          <div className="mb-2">
            <span className="text-xs font-semibold text-indigo-500 dark:text-indigo-400">بوابة الموزعين</span>
          </div>
          <h1 className="text-3xl sm:text-4xl md:text-5xl font-extrabold leading-tight mb-1 text-foreground">
            <HadramoutBrand companyName={companyName} />
          </h1>
          <div className="mb-4 h-1.5 w-28 rounded-full bg-indigo-600" />
          <p className="text-base text-muted-foreground mb-8 leading-relaxed">
            بوابة الموزعين الرسمية لإدارة مبيعات الكروت ومتابعة العمولات وتسجيل المشتركين الجدد في منطقتك.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-8">
            <div className="bg-card rounded-2xl p-4 shadow-sm border border-border text-center">
              <div className="w-10 h-10 bg-indigo-100 dark:bg-indigo-900/40 rounded-xl flex items-center justify-center mx-auto mb-3">
                <svg className="w-5 h-5 text-indigo-600 dark:text-indigo-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
              </div>
              <p className="text-sm font-bold text-foreground mb-1">العمولات المباشرة</p>
              <p className="text-xs text-muted-foreground leading-snug">متابعة العمولات مباشرةً</p>
            </div>
            <div className="bg-card rounded-2xl p-4 shadow-sm border border-border text-center">
              <div className="w-10 h-10 bg-violet-100 dark:bg-violet-900/40 rounded-xl flex items-center justify-center mx-auto mb-3">
                <svg className="w-5 h-5 text-violet-600 dark:text-primary" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 5v2m0 4v2m0 4v2M5 5a2 2 0 00-2 2v3a2 2 0 110 4v3a2 2 0 002 2h14a2 2 0 002-2v-3a2 2 0 110-4V7a2 2 0 00-2-2H5z" /></svg>
              </div>
              <p className="text-sm font-bold text-foreground mb-1">كروت Hotspot</p>
              <p className="text-xs text-muted-foreground leading-snug">بيع الكروت بسعر الموزع</p>
            </div>
            <div className="bg-card rounded-2xl p-4 shadow-sm border border-border text-center">
              <div className="w-10 h-10 bg-purple-100 dark:bg-purple-900/40 rounded-xl flex items-center justify-center mx-auto mb-3">
                <svg className="w-5 h-5 text-purple-600 dark:text-primary" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" /></svg>
              </div>
              <p className="text-sm font-bold text-foreground mb-1">ملخص المبيعات</p>
              <p className="text-xs text-muted-foreground leading-snug">تقارير يومية وشهرية</p>
            </div>
          </div>

          <div className="space-y-3">
            {[
              { color: 'bg-indigo-500', text: 'رصيد الموزع — إدارة الإيداعات لشراء الكروت' },
              { color: 'bg-violet-500', text: 'إدارة الكروت — طباعة الكروت وتوزيعها على المشتركين' },
              { color: 'bg-purple-500', text: 'متابعة المشتركين — متابعة المسجلين عبر حسابك' },
            ].map((item, i) => (
              <div key={i} className="flex items-center gap-3 bg-card/70 rounded-xl px-4 py-3 border border-border">
                <span className={`w-2 h-2 rounded-full flex-shrink-0 ${item.color}`} />
                <p className="text-sm text-muted-foreground" dangerouslySetInnerHTML={{ __html: sanitizeHtml(item.text) }} />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
