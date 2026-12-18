'use client';

import { HadramoutBrand } from '@/components/HadramoutBrand';
import { sanitizeHtml } from '@/lib/sanitize-html';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { LoginLogo } from '@/components/auth/LoginLogo';
import { useTranslation } from '@/hooks/useTranslation';
import { apiAdmin, ApiError } from '@/lib/api';
import { User, Lock, Loader2, Wrench, AlertCircle } from 'lucide-react';

export default function TechnicianLoginPage() {
  const { t: _t } = useTranslation();
  const router = useRouter();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [companyName, setCompanyName] = useState('حضرموت رايدوس');
  const [footerText, setFooterText] = useState('');
  const [companyLogo, setCompanyLogo] = useState<string | null>(null);
  const [brandLoaded, setBrandLoaded] = useState(false);

  useEffect(() => {
    fetch('/api/public/company')
      .then(res => res.json())
      .then(data => {
        if (data.success && data.company.name) {
          setCompanyName(data.company.name);
        }
        if (data.success && data.company.logo) {
          setCompanyLogo(data.company.logo);
        }
        if (data.success && data.company.footerTechnician) {
          setFooterText(data.company.footerTechnician);
        } else if (data.success && data.company.poweredBy) {
          setFooterText(`بدعم من ${data.company.poweredBy}`);
        }
      })
      .catch(() => {})
      .finally(() => setBrandLoaded(true));
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      await apiAdmin('/api/technician/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });

      router.push('/technician/dashboard');
    } catch (error) {
      if (error instanceof ApiError) {
        setError(error.message || 'تعذر تسجيل الدخول');
      } else {
        setError('حدث خطأ. يرجى المحاولة مجددًا.');
      }
    } finally {
      setLoading(false);
    }
  };

  if (!brandLoaded) {
    return <div className="min-h-dvh bg-background" />;
  }

  return (
    <div className="min-h-dvh flex flex-col lg:flex-row bg-background">
      {/* -- Mobile Brand Header (mobile only) -- */}
      <div className="lg:hidden bg-brand-600 px-6 pt-10 pb-8 relative overflow-hidden flex-shrink-0">
        <div className="absolute top-[-50px] right-[-50px] w-40 h-40 bg-white/10 rounded-full pointer-events-none" />
        <div className="absolute bottom-[-30px] left-[-30px] w-28 h-28 bg-white/5 rounded-full pointer-events-none" />
        <div className="relative z-10">
          <span className="text-xs font-semibold text-blue-200">بوابة الفنيين</span>
          <h1 className="text-3xl font-extrabold text-white mt-1 leading-tight">
            <HadramoutBrand companyName={companyName} />
          </h1>
          <p className="text-sm text-blue-100/80 mt-2 leading-relaxed">
            بوابة الفنيين الميدانيين لاستلام التذاكر والتوثيق والتسجيل من الموقع.
          </p>
          <div className="flex flex-wrap gap-2 mt-4">
            {['تذاكر العمل', 'الصور الميدانية', 'الوقت الفعلي'].map(f => (
              <span key={f} className="text-xs font-medium bg-white/20 text-white px-3 py-1 rounded-full">{f}</span>
            ))}
          </div>
        </div>
      </div>
      {/* -- Left Panel: Login Form -- */}
      <div className="flex items-start justify-center w-full lg:w-[430px] lg:min-h-dvh bg-card border-r border-border shadow-lg px-4 pt-6 pb-6 sm:px-8 sm:pt-10 lg:pt-14 sm:pb-10 flex-shrink-0">
        <div className="w-full max-w-[320px]">

          <LoginLogo src={companyLogo} alt={companyName} fallbackIcon={Wrench} />
           <div className="my-3 min-w-0 text-center text-foreground"><HadramoutBrand companyName={companyName} compact /></div>

          {/* Subtitle */}
          <p className="text-center text-sm text-primary dark:text-[#a5b4fc] font-semibold mb-6">
            بوابة الفنيين
          </p>

          {/* Error */}
          {error && (
            <div className="mb-4 p-3 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-700/50 rounded-xl flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
              <p className="text-xs text-red-600 dark:text-red-400 font-medium">{error}</p>
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-4">
            <div className="flex rounded-xl overflow-hidden border border-border focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/15 transition">
              <div className="bg-primary px-4 flex items-center justify-center flex-shrink-0">
                <User className="w-5 h-5 text-white" />
              </div>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="أدخل اسم المستخدم"
                required
                autoComplete="username"
                className="flex-1 px-4 py-3 text-sm bg-card text-foreground placeholder:text-muted-foreground/70 focus:bg-card focus:outline-none transition-colors"
              />
            </div>

            <div className="flex rounded-xl overflow-hidden border border-border focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/15 transition">
              <div className="bg-primary px-4 flex items-center justify-center flex-shrink-0">
                <Lock className="w-5 h-5 text-white" />
              </div>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="أدخل كلمة المرور"
                required
                autoComplete="current-password"
                className="flex-1 px-4 py-3 text-sm bg-card text-foreground placeholder:text-muted-foreground/70 focus:bg-card focus:outline-none transition-colors"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 ao-gradient-primary hover:brightness-110 disabled:opacity-50 text-white text-sm font-semibold rounded-xl transition shadow-sm flex items-center justify-center gap-2"
            >
              {loading ? (
                <><Loader2 className="w-4 h-4 animate-spin" />جارٍ المعالجة...</>
              ) : (
                <><Wrench className="w-4 h-4" />تسجيل الدخول</>
              )}
            </button>
          </form>

          {/* Footer */}
          <p className="text-center text-xs text-gray-400 dark:text-slate-500 mt-8">{footerText}</p>
        </div>
      </div>

      {/* -- Right Panel: Brand Info -- */}
      <div className="hidden lg:flex flex-1 salfanet-featured bg-background items-center justify-center px-12 py-8 relative overflow-hidden">

        <div className="max-w-[calc(100%-2rem)] sm:max-w-lg w-full relative z-10">
          <div className="mb-2">
            <span className="text-xs font-semibold text-primary dark:text-[#a5b4fc]">بوابة الفنيين</span>
          </div>
          <h1 className="text-3xl sm:text-4xl md:text-5xl font-extrabold leading-tight mb-1 text-foreground">
            <HadramoutBrand companyName={companyName} />
          </h1>
          <div className="mb-4 h-1.5 w-28 rounded-full bg-blue-600" />
          <p className="text-base text-muted-foreground mb-8 leading-relaxed">
            بوابة الفنيين الميدانيين لاستلام تذاكر العمل وتوثيق التركيب وتسجيل المشتركين من الموقع.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-8">
            <div className="bg-card rounded-2xl p-4 shadow-sm border border-border text-center">
              <div className="w-10 h-10 bg-primary/10 rounded-xl flex items-center justify-center mx-auto mb-3">
                <svg className="w-5 h-5 text-primary dark:text-[#a5b4fc]" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" /></svg>
              </div>
              <p className="text-sm font-bold text-foreground mb-1">تذاكر العمل</p>
              <p className="text-xs text-muted-foreground leading-snug">استلام تذاكر الأعطال ومعالجتها</p>
            </div>
            <div className="bg-card rounded-2xl p-4 shadow-sm border border-border text-center">
              <div className="w-10 h-10 bg-cyan-100 dark:bg-cyan-900/40 rounded-xl flex items-center justify-center mx-auto mb-3">
                <svg className="w-5 h-5 text-cyan-600 dark:text-cyan-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" /></svg>
              </div>
              <p className="text-sm font-bold text-foreground mb-1">الصور الميدانية</p>
              <p className="text-xs text-muted-foreground leading-snug">توثيق التركيب باستخدام الكاميرا</p>
            </div>
            <div className="bg-card rounded-2xl p-4 shadow-sm border border-border text-center">
              <div className="w-10 h-10 bg-green-100 dark:bg-green-900/40 rounded-xl flex items-center justify-center mx-auto mb-3">
                <svg className="w-5 h-5 text-green-600 dark:text-green-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" /></svg>
              </div>
              <p className="text-sm font-bold text-foreground mb-1">الوقت الفعلي</p>
              <p className="text-xs text-muted-foreground leading-snug">تحديث الحالة مباشرة في النظام</p>
            </div>
          </div>

          <div className="space-y-3">
            {[
              { color: 'bg-blue-500', text: 'إدارة التذاكر — استلام تذاكر الأعطال ومعالجتها وإغلاقها' },
              { color: 'bg-cyan-500', text: 'صور التوثيق — رفع صور التركيب والهوية من كاميرا الهاتف' },
              { color: 'bg-green-500', text: 'تسجيل المشتركين — تسجيل المشتركين الجدد ميدانيًا' },
            ].map((item, i) => (
              <div key={i} className="flex items-center gap-3 bg-white/70 dark:bg-slate-800/60 rounded-xl px-4 py-3 border border-gray-100 dark:border-slate-700/50">
                <span className={`w-2 h-2 rounded-full flex-shrink-0 ${item.color}`} />
                <p className="text-sm text-slate-700 dark:text-slate-300" dangerouslySetInnerHTML={{ __html: sanitizeHtml(item.text) }} />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

