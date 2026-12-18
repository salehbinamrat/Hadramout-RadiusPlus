'use client';

import { HadramoutBrand } from '@/components/HadramoutBrand';

import { useState, useEffect } from 'react';
import Image from 'next/image';
import { useTranslation } from '@/hooks/useTranslation';
import { Building2, Mail, Phone, MapPin, Globe, Save, Loader2, RotateCcw, Upload, ImageIcon, X as XIcon } from 'lucide-react';
import { useToast } from '@/components/cyberpunk/CyberToast';
import { useAppStore } from '@/lib/store';
import { setCurrentTimezone } from '@/lib/timezone';
import { apiAdmin } from '@/lib/api';
import { useApiQuery, useQueryClient, buildQueryKey } from '@/lib/api/hooks';
import { AdminBackgroundGlow } from '@/components/AdminBackgroundGlow';
import type { Company } from '@/types/api';
import { NumberInput } from '@/components/ui/number-input';
import { waitForServicesBack } from '@/lib/wait-for-services';

interface BankAccount {
  bankName: string;
  accountNumber: string;
  accountName: string;
}

interface CompanySettings {
  id?: string;
  name: string;
  email: string;
  phone: string;
  address: string;
  baseUrl: string;
  timezone: string;
  bankAccounts: BankAccount[];
  poweredBy: string;
  customerIdPrefix: string;
  speedtestUrl: string;
  footerAdmin: string;
  footerCustomer: string;
  footerTechnician: string;
  footerAgent: string;
  invoiceGenerateDays: number;
  logo?: string;
}

type CompanySettingsResponse = Company & {
  bankAccounts?: BankAccount[];
  poweredBy?: string;
  customerIdPrefix?: string;
  speedtestUrl?: string | null;
  footerAdmin?: string;
  footerCustomer?: string;
  footerTechnician?: string;
  footerAgent?: string;
  invoiceGenerateDays?: number;
};

interface LogoUploadResponse {
  success: boolean;
  url?: string;
  error?: string;
}

interface RestartServicesResponse {
  success: boolean;
  autoRestarted?: boolean;
  message?: string;
  error?: string;
}

export default function CompanySettingsPage() {
  const { t } = useTranslation();
  const { setCompany } = useAppStore();
  const { addToast } = useToast();
  const queryClient = useQueryClient();
  const { data: companyData, isLoading: loading } = useApiQuery<CompanySettingsResponse>('/api/company', { staleTime: 300000 });
  const [settings, setSettings] = useState<CompanySettings>({
    name: '',
    email: '',
    phone: '',
    address: '',
    baseUrl: '',
    timezone: 'Asia/Aden',
    bankAccounts: [],
    poweredBy: 'حضرموت راديوس',
    customerIdPrefix: '',
    speedtestUrl: '',
    footerAdmin: '',
    footerCustomer: '',
    footerTechnician: '',
    footerAgent: '',
    invoiceGenerateDays: 7,
    logo: '',
  });
  const [initialTimezone, setInitialTimezone] = useState('Asia/Aden');
  const [saving, setSaving] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);

  useEffect(() => {
    if (companyData) {
      setSettings({
        id: companyData.id || '',
        name: companyData.name || '',
        email: companyData.email || '',
        phone: companyData.phone || '',
        address: companyData.address || '',
        baseUrl: companyData.baseUrl || '',
        timezone: companyData.timezone || 'Asia/Aden',
        bankAccounts: companyData.bankAccounts || [],
        poweredBy: companyData.poweredBy || 'حضرموت راديوس',
        customerIdPrefix: companyData.customerIdPrefix || '',
        speedtestUrl: companyData.speedtestUrl || '',
        footerAdmin: companyData.footerAdmin || '',
        footerCustomer: companyData.footerCustomer || '',
        footerTechnician: companyData.footerTechnician || '',
        footerAgent: companyData.footerAgent || '',
        invoiceGenerateDays: companyData.invoiceGenerateDays || 7,
        logo: companyData.logo || '',
      });
      setInitialTimezone(companyData.timezone || 'Asia/Aden');
    }
  }, [companyData]);

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingLogo(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const data = await apiAdmin<LogoUploadResponse>('/api/upload/logo', { method: 'POST', body: form });
      if (data.success) {
        setSettings(prev => ({ ...prev, logo: data.url }));
        setCompany({ logo: data.url });
        addToast({ type: 'success', title: 'تم رفع الشعار', description: 'سيظهر الشعار بعد حفظ الإعدادات.', duration: 3000 });
      } else {
        addToast({ type: 'error', title: 'فشل الرفع', description: data.error || 'تعذر رفع الشعار.', duration: 4000 });
      }
    } catch (error: unknown) {
      addToast({ type: 'error', title: 'فشل الرفع', description: error instanceof Error ? error.message : 'حدث خطأ أثناء الرفع.', duration: 4000 });
    } finally {
      setUploadingLogo(false);
      e.target.value = '';
    }
  };

  const timezoneChanged = settings.timezone !== initialTimezone;

  const handleRestartServices = async () => {
    setRestarting(true);
    try {
      const restartResult = await apiAdmin<RestartServicesResponse>('/api/settings/restart-services', {
        method: 'POST',
        // 'app': cron, frontend and backend, the processes that load the timezone.
        body: JSON.stringify({ services: 'app', delay: 2000 })
      });

      if (restartResult.success) {
        if (restartResult.autoRestarted) {
          addToast({ type: 'success', title: t('settings.servicesRestarting') || 'Services Restarting', description: t('settings.waitingServices') || 'Waiting for the services to come back...', duration: 6000 });
          // Reload only once both apps answer again; a fixed timer hit nginx's 502 mid-restart.
          const outcome = await waitForServicesBack();
          if (outcome === 'ready') {
            addToast({ type: 'success', title: t('settings.servicesBack') || 'Services are back', description: t('settings.pageReloading') || 'Reloading the page...', duration: 2000 });
            setTimeout(() => { window.location.reload(); }, 800);
          } else {
            addToast({ type: 'error', title: t('settings.restartTimeoutTitle') || 'Services not back yet', description: t('settings.restartTimeout') || 'They did not answer within 2 minutes. Check "pm2 status" on the server, then reload this page.', duration: 12000 });
          }
        } else {
          addToast({ type: 'success', title: 'Timezone Updated! ', description: t('settings.timezoneApplied') || 'Timezone applied. Page will reload.', duration: 4000 });
          setTimeout(() => { window.location.reload(); }, 4000);
        }
      } else {
        addToast({
          type: 'warning',
          title: 'Auto Restart Not Available',
          description: `${restartResult.message || ''} ${t('settings.restartManually') || 'Please restart manually: pm2 restart all'}`,
          duration: 8000
        });
      }
    } catch (error: unknown) {
      console.error('Restart error:', error);
      addToast({
        type: 'error',
        title: 'Restart Failed',
        description: t('settings.autoRestartFailed') || 'Auto restart failed. Please restart manually.',
        duration: 8000
      });
    } finally {
      setRestarting(false);
    }
  };

  const handleSaveAndRestart = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);

    try {
      await apiAdmin('/api/company', {
        method: 'POST',
        body: JSON.stringify(settings)
      });

      setCompany({
        name: settings.name,
        email: settings.email,
        phone: settings.phone,
        address: settings.address,
        baseUrl: settings.baseUrl,
        timezone: settings.timezone,
        poweredBy: settings.poweredBy,
        logo: settings.logo,
      });
      setCurrentTimezone(settings.timezone);
      setInitialTimezone(settings.timezone);

      setSaving(false);
      queryClient.invalidateQueries({ queryKey: buildQueryKey('/api/company') });
      await handleRestartServices();
    } catch (error: unknown) {
      setSaving(false);
      addToast({ type: 'error', title: t('common.error'), description: error instanceof Error ? error.message : t('settings.saveSettingsFailed') });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);

    try {
      await apiAdmin('/api/company', {
        method: 'POST',
        body: JSON.stringify(settings)
      });

      // Update global store with new settings (including timezone)
      setCompany({
        name: settings.name,
        email: settings.email,
        phone: settings.phone,
        address: settings.address,
        baseUrl: settings.baseUrl,
        timezone: settings.timezone,
        poweredBy: settings.poweredBy,
        logo: settings.logo,
      });

      setCurrentTimezone(settings.timezone);
      setInitialTimezone(settings.timezone);

      queryClient.invalidateQueries({ queryKey: buildQueryKey('/api/company') });
      addToast({ type: 'success', title: t('common.success'), description: t('settings.companySaved'), duration: 2000 });
    } catch (error: unknown) {
      addToast({ type: 'error', title: t('common.error'), description: error instanceof Error ? error.message : t('settings.saveSettingsFailed') });
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <Loader2 className="w-12 h-12 animate-spin text-brand-500 dark:text-brand-500 relative z-10" />
      </div>
    );
  }

  return (
    <div className="bg-background relative">
      <AdminBackgroundGlow />
      <div className="relative z-10 space-y-6">
        <div className="space-y-3">
          {/* Header */}
          <div>
            <h1 className="text-[1.375rem] sm:text-2xl font-bold text-foreground flex items-center gap-3 tracking-tight">
              <span aria-hidden className="ao-gradient-primary hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white shadow-sm sm:inline-flex"><Building2 className="h-5 w-5" /></span>
              <span>{t('settings.companySettings')}</span>
            </h1>
            <p className="text-xs sm:text-sm text-muted-foreground mt-1">{t('settings.manageCompanyInfo')}</p>
          </div>

          {/* Form */}
          <form onSubmit={handleSubmit} className="ao-card p-3">
            <div className="space-y-3">
              {/* شعار الشركة */}
              <div>
                <label className="flex items-center gap-1.5 text-[11px] font-medium text-foreground mb-1">
                  <ImageIcon className="w-3 h-3" />
                  شعار الشركة
                </label>
                <div className="flex items-center gap-3">
                  {settings.logo ? (
                    <div className="relative group">
                      <Image unoptimized
                        src={settings.logo}
                        alt="Logo"
                        width={220}
                        height={120}
                        className="w-20 h-20 object-contain rounded-lg border border-border bg-card p-1"
                      />
                      <button
                        type="button"
                        onClick={() => { setSettings(prev => ({ ...prev, logo: '' })); setCompany({ logo: '' }); }}
                        className="absolute -top-1.5 -right-1.5 w-5 h-5 bg-red-500 hover:bg-red-600 rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                      >
                        <XIcon className="w-3 h-3 text-white" />
                      </button>
                    </div>
                  ) : (
                    <div className="w-20 h-20 rounded-lg border-2 border-dashed border-border bg-card flex items-center justify-center text-muted-foreground">
                      <ImageIcon className="w-5 h-5" />
                    </div>
                  )}
                  <div className="flex-1">
                    <label className="cursor-pointer">
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/jpg,image/svg+xml,image/webp,image/avif,image/gif"
                        className="hidden"
                        onChange={handleLogoUpload}
                        disabled={uploadingLogo}
                      />
                      <div className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-border rounded-lg bg-card hover:bg-accent transition-colors cursor-pointer">
                        {uploadingLogo ? (
                          <><Loader2 className="w-3 h-3 animate-spin" /> Uploading...</>
                        ) : (
                          <><Upload className="w-3 h-3" /> Upload Logo</>
                        )}
                      </div>
                    </label>
                    <p className="text-[11px] text-muted-foreground mt-1">PNG, JPG, SVG, WebP, AVIF, GIF · بحد أقصى 2 ميغابايت</p>
                  </div>
                </div>
              </div>

              {/* Nama Perusahaan */}
              <div>
                <label className="flex items-center gap-1.5 text-[11px] font-medium text-foreground mb-1">
                  <Building2 className="w-3 h-3" />
                  اسم الشبكة أو الشركة
                </label>
                <input
                  type="text"
                  value={settings.name}
                  onChange={(e) => setSettings({ ...settings, name: e.target.value })}
                  className="w-full px-2.5 py-1.5 text-sm border border-border rounded-lg bg-card focus:ring-1 focus:ring-ring focus:border-primary"
                  placeholder="مثال: نجم نت"
                  required
                />
                <p className="mt-1 text-xs text-muted-foreground">يظهر هذا الاسم منفصلاً عن هوية النظام الثابتة ولا يغيرها.</p>
                <div className="mt-2 rounded-lg border border-border p-3 text-foreground"><HadramoutBrand companyName={settings.name} compact /></div>
              </div>

              {/* Email & Phone - 2 columns on desktop */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="flex items-center gap-1.5 text-[11px] font-medium text-foreground mb-1">
                    <Mail className="w-3 h-3" />
                    Email
                  </label>
                  <input
                    type="email"
                    value={settings.email}
                    onChange={(e) => setSettings({ ...settings, email: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-sm border border-border rounded-lg bg-card focus:ring-1 focus:ring-ring focus:border-primary"
                    placeholder="info@company.com"
                    required
                  />
                </div>
                <div>
                  <label className="flex items-center gap-1.5 text-[11px] font-medium text-foreground mb-1">
                    <Phone className="w-3 h-3" />
                    {t('settings.phone')}
                  </label>
                  <input
                    type="tel"
                    value={settings.phone}
                    onChange={(e) => setSettings({ ...settings, phone: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-sm border border-border rounded-lg bg-card focus:ring-1 focus:ring-ring focus:border-primary"
                    placeholder="+967 7XX XXX XXX"
                    required
                  />
                </div>
              </div>

              {/* Alamat */}
              <div>
                <label className="flex items-center gap-1.5 text-[11px] font-medium text-foreground mb-1">
                  <MapPin className="w-3 h-3" />
                  {t('settings.address')}
                </label>
                <textarea
                  value={settings.address}
                  onChange={(e) => setSettings({ ...settings, address: e.target.value })}
                  className="w-full px-2.5 py-1.5 text-sm border border-border rounded-lg bg-card focus:ring-1 focus:ring-ring focus:border-primary"
                  rows={2}
                  placeholder="العنوان الكامل للشركة"
                  required
                />
              </div>

              {/* Base URL */}
              <div>
                <label className="flex items-center gap-1.5 text-[11px] font-medium text-foreground mb-1">
                  <Globe className="w-3 h-3" />
                  Base URL
                </label>
                <input
                  type="url"
                  value={settings.baseUrl}
                  onChange={(e) => setSettings({ ...settings, baseUrl: e.target.value })}
                  className="w-full px-2.5 py-1.5 text-sm border border-border rounded-lg bg-card focus:ring-1 focus:ring-ring focus:border-primary"
                  placeholder="https://billing.domain.com"
                  required
                />
                <p className="mt-1 text-[11px] text-muted-foreground">{t('settings.baseUrlHelp')}</p>
              </div>

              {/* Speedtest server */}
              <div>
                <label className="flex items-center gap-1.5 text-[11px] font-medium text-foreground mb-1">
                  URL Speedtest (server terdekat)
                </label>
                <input
                  type="url"
                  value={settings.speedtestUrl}
                  onChange={(e) => setSettings({ ...settings, speedtestUrl: e.target.value })}
                  className="w-full px-2.5 py-1.5 text-sm border border-border rounded-lg bg-card focus:ring-1 focus:ring-ring focus:border-primary"
                  placeholder="https://speedtest.domain.com"
                />
                <p className="mt-1 text-[11px] text-muted-foreground">تفتح صفحة اختبار السرعة للمشترك هذا الرابط (مثل خادم OpenSpeedTest محلي في شبكتك لقياس السرعة بدقة). اتركه فارغًا لاستخدام openspeedtest.com.</p>
              </div>

              {/* Invoice Generate Days */}
              <div>
                <label className="flex items-center gap-1.5 text-[11px] font-medium text-foreground mb-1">
                  {t('settings.invoiceGenerateDays')}
                </label>
                <NumberInput
                  type="number"
                  min="1"
                  max="30"
                  value={settings.invoiceGenerateDays}
                  onChange={(e) => setSettings({ ...settings, invoiceGenerateDays: parseInt(e.target.value) || 7 })}
                  className="w-full px-2.5 py-1.5 text-sm border border-border rounded-lg bg-card focus:ring-1 focus:ring-ring focus:border-primary"
                  placeholder="7"
                  required
                />
                <p className="mt-1 text-[11px] text-muted-foreground">{t('settings.invoiceGenerateDaysHelp')}</p>
              </div>

              {/* Prefix ID Pelanggan */}
              <div>
                <label className="flex items-center gap-1.5 text-[11px] font-medium text-foreground mb-1">
                  Prefix ID المشترك
                </label>
                <input
                  type="text"
                  value={settings.customerIdPrefix}
                  onChange={(e) => setSettings({ ...settings, customerIdPrefix: e.target.value.toUpperCase().replace(/[^A-Z0-9\-]/g, '').slice(0, 8) })}
                  className="w-full px-2.5 py-1.5 text-sm border border-border rounded-lg bg-card focus:ring-1 focus:ring-ring focus:border-primary"
                  placeholder="مثال: HR- أو ISP"
                  maxLength={8}
                />
                <p className="mt-1 text-[11px] text-muted-foreground">البادئة (حروف إنجليزية وأرقام) التي تُضاف قبل معرّف المشترك الجديد. اتركها فارغة لإلغاء البادئة. مثال: البادئة "HR-" ← يصبح المعرف HR-XXXXXXXX</p>
              </div>

              {/* Powered By / Support by Invoice */}
              <div>
                <label className="flex items-center gap-1.5 text-[11px] font-medium text-foreground mb-1">
                  Powered By (Footer Invoice)
                </label>
                <input
                  type="text"
                  value={settings.poweredBy}
                  onChange={(e) => setSettings({ ...settings, poweredBy: e.target.value })}
                  className="w-full px-2.5 py-1.5 text-sm border border-border rounded-lg bg-card focus:ring-1 focus:ring-ring focus:border-primary"
                  placeholder="مثال: حضرموت راديوس"
                  maxLength={100}
                />
                <p className="mt-1 text-[11px] text-muted-foreground">يظهر هذا النص في تذييل الفاتورة كـ «بدعم من ...». اتركه فارغًا لإخفائه.</p>
              </div>

              {/* Timezone */}
              <div>
                <label className="flex items-center gap-1.5 text-[11px] font-medium text-foreground mb-1">
                  المنطقة الزمنية
                </label>
                <select
                  value="Asia/Aden" 
                  onChange={(e) => setSettings({ ...settings, timezone: e.target.value })}
                  className="w-full px-2.5 py-1.5 text-sm border border-border rounded-lg bg-card focus:ring-1 focus:ring-ring focus:border-primary"
                  required
                >
                  <option value="Asia/Aden">توقيت عدن وحضرموت (UTC+3)</option>
                </select>
                <div className="mt-1.5 p-2 bg-warning/10 border border-warning/30 rounded-lg">
                  <p className="text-[11px] text-warning">
                    <strong>{t('settings.timezoneWarningTitle')}</strong> {t('settings.timezoneWarning1')}
                  </p>
                  <ul className="mt-1 ml-4 text-[11px] text-warning/80 list-disc space-y-0.5">
                    <li>{t('settings.timezoneWarning1')}</li>
                    <li>{t('settings.timezoneWarning2')}</li>
                    <li>{t('settings.timezoneWarning3')}</li>
                    <li>{t('settings.timezoneWarning4')}</li>
                    <li>{t('settings.timezoneWarning5')}</li>
                  </ul>
                </div>
              </div>

              {/* Submit Buttons */}
              <div className="pt-2 flex flex-col sm:flex-row gap-2">
                <button
                  type="submit"
                  disabled={saving || restarting}
                  className="flex items-center justify-center gap-1.5 px-4 py-1.5 ao-gradient-primary hover:brightness-110 text-white text-xs font-medium rounded-xl transition-colors disabled:opacity-50"
                >
                  {saving ? (
                    <>
                      <Loader2 className="w-3 h-3 animate-spin" />
                      {t('settings.saving')}
                    </>
                  ) : (
                    <>
                      <Save className="w-3 h-3" />
                      {t('settings.saveSettings')}
                    </>
                  )}
                </button>

                {/* Save & Restart Button - only show when timezone changed */}
                {timezoneChanged && (
                  <button
                    type="button"
                    onClick={handleSaveAndRestart}
                    disabled={saving || restarting}
                    className="flex items-center justify-center gap-1.5 px-4 py-1.5 ao-gradient-primary hover:brightness-110 text-white text-xs font-medium rounded-xl transition-colors disabled:opacity-50"
                  >
                    {restarting ? (
                      <>
                        <Loader2 className="w-3 h-3 animate-spin" />
                        {t('settings.restarting')}
                      </>
                    ) : (
                      <>
                        <RotateCcw className="w-3 h-3" />
                        {t('settings.saveAndRestart')}
                      </>
                    )}
                  </button>
                )}
              </div>

              {/* Timezone change indicator */}
              {timezoneChanged && (
                <div className="mt-2 p-2 bg-warning/10 border border-warning/30 rounded-lg">
                  <p className="text-[11px] text-warning">
                    {t('settings.timezoneChangedNote')}
                  </p>
                </div>
              )}
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
