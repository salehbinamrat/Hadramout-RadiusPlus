'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { User, Wifi, Receipt, Loader2, ExternalLink, Edit2, X, Check, Package, Zap, FileText, MessageSquare, Gift, Banknote, RefreshCw, Upload, Gauge, CalendarClock } from 'lucide-react';
import { StatusPill } from '@/components/ao';
import { useToast } from '@/components/cyberpunk/CyberToast';

// Force dynamic rendering
export const dynamic = 'force-dynamic';
import { CyberCard } from '@/components/cyberpunk';
import { formatWIB, nowWIB } from '@/lib/timezone';
import { formatCurrency } from '@/lib/utils';
import { deviceAccess, readCustomerProfile } from './device-access';
import { apiCustomer, ApiError } from '@/lib/api';
import { canPayOnline, canSubmitProof, isOpenInvoice, withOldestFirst, type InvoiceActions } from '@/lib/customer-invoice';
import PromoBannerSlider from '@/components/customer/PromoBannerSlider';

// Arabic display labels for the customer dashboard
const translations: Record<string, string> = {
  'auth.logout': 'تسجيل الخروج',
  'common.name': 'الاسم',
  'common.phone': 'الهاتف',
  'common.status': 'الحالة',
  'common.save': 'حفظ',
  'common.edit': 'تعديل',
  'auth.username': 'اسم المستخدم',
  'customer.accountInfo': 'بيانات الحساب',
  'customer.package': 'الباقة',
  'customer.speed': 'السرعة',
  'customer.expired': 'منتهية الصلاحية',
  'customer.active': 'نشط',
  'customer.expiredDate': 'تاريخ انتهاء الصلاحية',
  'customer.daysLeft': 'أيام متبقية',
  'customer.changePackage': 'تغيير الباقة',
  'customer.depositBalance': 'الرصيد المودع',
  'customer.currentBalance': 'الرصيد الحالي',
  'customer.packagePrice': 'سعر الباقة',
  'customer.lowBalanceWarning': 'الرصيد غير كافٍ للتجديد التلقائي!',
  'customer.autoRenewal': 'التجديد التلقائي',
  'customer.autoRenewalInfo': 'تُجدد الباقة تلقائيًا عند انتهاء صلاحيتها',
  'customer.topUpDirect': 'شحن مباشر (تلقائي)',
  'customer.requestManual': 'طلب يدوي',
  'customer.whatsappAdmin': 'واتساب الإدارة',
  'customer.ontWifi': 'ONT / WiFi',
  'customer.ontNotFound': 'لم يُعثر على جهاز ONT أو لم يتصل بعد',
  'customer.model': 'الطراز',
  'customer.serialNumber': 'الرقم التسلسلي',
  'customer.ontStatus': 'حالة ONT',
  'customer.connected': 'متصل',
  'customer.disconnected': 'غير متصل',
  'customer.ipPppoe': 'عنوان IP لـ PPPoE',
  'customer.softwareVer': 'إصدار البرنامج',
  'customer.rxPower': 'قدرة الاستقبال RX',
  'customer.temperature': 'درجة الحرارة',
  'customer.uptime': 'مدة التشغيل',
  'customer.deviceId': 'معرف الجهاز',
  'customer.connectedDevices': 'الأجهزة المتصلة',
  'customer.wifiSettings': 'إعدادات WiFi',
  'customer.deviceConnected': 'جهاز',
  'customer.wifiName': 'اسم WiFi (SSID)',
  'customer.wifiNamePlaceholder': 'أدخل اسم WiFi',
  'customer.wifiPassword': 'كلمة مرور WiFi',
  'customer.wifiPasswordPlaceholder': '8 أحرف على الأقل',
  'customer.securityModeNote': 'الأمان: WPA2-PSK/WPA3',
  'customer.ssid': 'SSID',
  'customer.connectedDevicesTitle': 'الأجهزة المتصلة',
  'customer.unknownDevice': 'جهاز غير معروف',
  'customer.online': 'متصل',
  'customer.offline': 'غير متصل',
  'customer.invoices': 'الفواتير',
  'customer.noInvoices': 'لا توجد فواتير',
  'customer.paid': 'مسددة',
  'customer.cancelled': 'ملغاة',
  'customer.overdue': 'متأخرة',
  'customer.unpaid': 'غير مسددة',
  'customer.dueDate': 'تاريخ الاستحقاق',
  'customer.payNow': 'ادفع الآن',
  'customer.processing': 'جارٍ المعالجة',
  'customer.generateLink': 'إنشاء رابط',
  'customer.noGatewayAvailable': 'بوابة الدفع غير متاحة. تواصل مع الإدارة للشحن اليدوي.',
  'customer.failedGeneratePaymentLink': 'تعذر إنشاء رابط الدفع',
  'customer.failedContactServer': 'تعذر الاتصال بالخادم',
  'customer.ssidRequired': 'اسم الشبكة SSID مطلوب',
  'customer.passwordLength': 'كلمة المرور من 8 إلى 63 حرفًا',
  'customer.deviceNotFound': 'لم يُعثر على الجهاز',
  'customer.wifiUpdateSuccess': 'تم تحديث WiFi',
  'customer.failedUpdateWifi': 'تعذر تحديث WiFi',
};

const t = (key: string) => translations[key] || key;

interface CustomerUser {
  id: string;
  username: string;
  name: string;
  phone: string;
  email: string | null;
  status: string;
  expiredAt: Date;
  balance?: number;
  autoRenewal?: boolean;
  customerId?: string | null;
  profile: {
    name: string;
    downloadSpeed: number;
    uploadSpeed: number;
    price?: number;
  };
}

interface Invoice extends InvoiceActions {
  id: string;
  invoiceNumber: string;
  amount: number;
  status: string;
  dueDate: string;
  paidAt: string | null;
  paymentLink: string | null;
  paymentToken: string | null;
}

interface ConnectedDevice {
  associatedDevice?: string;
  hostname?: string;
  macAddress?: string;
  ipAddress?: string;
  signalStrength?: string;
}

interface PaymentGatewayInfo {
  provider: string;
  [key: string]: unknown;
}

interface WlanConfig {
  index: number;
  ssid?: string;
  enabled?: boolean;
  band?: string;
  [key: string]: unknown;
}

export default function CustomerDashboard() {
  const router = useRouter();
  const { addToast } = useToast();
  const toast = (type: 'success'|'error'|'info'|'warning', title: string, desc?: string) =>
    addToast({ type, title, description: desc, duration: type === 'error' ? 8000 : 5000 });
  const [user, setUser] = useState<CustomerUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [oldest, setOldest] = useState<Invoice | null>(null);
  const [ontDevice, setOntDevice] = useState<{
    _id?: string;
    manufacturer?: string;
    model?: string;
    status?: string;
    signalStrength?: { rxPower?: string | number };
    connectedHosts?: ConnectedDevice[];
    wlanConfigs?: WlanConfig[];
  } | null>(null);
  const [access, setAccess] = useState(deviceAccess);
  const [loadingOnt, setLoadingOnt] = useState(true);
  const [editingWifi, setEditingWifi] = useState<number | null>(null); // WLAN index being edited
  const [wifiForm, setWifiForm] = useState({ ssid: '', password: '' });
  const [updatingWifi, setUpdatingWifi] = useState(false);
  const [_companyName, setCompanyName] = useState('حضرموت راديوس');
  const [connectedDevices, setConnectedDevices] = useState<ConnectedDevice[]>([]);
  const [generatingPayment, setGeneratingPayment] = useState<string | null>(null);
  const [paymentGateways, setPaymentGateways] = useState<PaymentGatewayInfo[]>([]);
  const [manualPayModal, setManualPayModal] = useState<{id: string; invoiceNumber: string; amount: number} | null>(null);
  const [manualForm, setManualForm] = useState({ bankName: '', accountName: '', notes: '', file: null as File | null });
  const [submittingManual, setSubmittingManual] = useState(false);
  const [adminBankAccounts, setAdminBankAccounts] = useState<{bankName: string; accountNumber: string; accountName: string}[]>([]);
  const [selectedAdminBank, setSelectedAdminBank] = useState<{bankName: string; accountNumber: string; accountName: string} | null>(null);

  useEffect(() => {
    loadCompanyName();
    loadUserData();
    loadInvoices();
    loadPaymentGateways();

    // Auto-refresh invoices when user comes back from another page
    const handleVisibilityChange = () => {
      if (!document.hidden) {
        loadInvoices();
      }
    };

    // Auto-refresh when admin makes changes (payment confirmed, etc.)
    const handleAdminUpdate = () => {
      loadInvoices();
      loadUserData();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('customer-data-refresh', handleAdminUpdate);

    // Poll invoices every 30s so new transactions appear automatically
    const interval = setInterval(() => {
      loadInvoices();
    }, 30_000);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('customer-data-refresh', handleAdminUpdate);
      clearInterval(interval);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  const loadPaymentGateways = async () => {
    try {
      const res = await fetch('/api/public/payment-gateways');
      const data = await res.json();
      if (data.success) {
        setPaymentGateways(data.gateways || []);
      }
    } catch (error) {
      console.error('Load payment gateways error:', error);
    }
  };

  const handleRegeneratePayment = async (invoiceId: string, _invoiceNumber: string) => {
    if (paymentGateways.length === 0) {
      toast('warning', 'بوابة الدفع غير متاحة', t('customer.noGatewayAvailable'));
      return;
    }

    // Use first available gateway
    const gateway = paymentGateways[0].provider;
    
    setGeneratingPayment(invoiceId);

    try {
      const data = await apiCustomer<{ success: boolean; error?: string; paymentUrl?: string }>('/api/customer/invoice/regenerate-payment', {
        method: 'POST',
        body: JSON.stringify({ invoiceId, gateway })
      });

      if (data.success && data.paymentUrl) {
        // Refresh invoices to update payment link
        await loadInvoices();
        
        // Open payment URL
        window.open(data.paymentUrl, '_blank', 'noopener,noreferrer');
      } else {
        toast('error', 'فشل', data.error || t('customer.failedGeneratePaymentLink'));
      }
    } catch (error) {
      console.error('Regenerate payment error:', error);
      if (error instanceof ApiError) toast('error', 'فشل', error.message);
      else toast('error', 'فشل', t('customer.failedContactServer'));
    } finally {
      setGeneratingPayment(null);
    }
  };

  const loadCompanyName = async () => {
    try {
      const [pubRes, infoRes] = await Promise.all([
        fetch('/api/public/company'),
        fetch('/api/company/info'),
      ]);
      const pubData = await pubRes.json();
      if (pubData.success && pubData.company?.name) setCompanyName(pubData.company.name);
      const infoData = await infoRes.json();
      if (infoData.success && Array.isArray(infoData.data?.bankAccounts)) {
        setAdminBankAccounts(infoData.data.bankAccounts);
      }
    } catch (error) { console.error('Load company info error:', error); }
  };

  const loadUserData = async () => {
    const token = localStorage.getItem('customer_token');
    if (!token) { router.push('/customer/login'); return; }

    try {
      const data = await readCustomerProfile<CustomerUser>();
      const grant = deviceAccess(data);
      setAccess(grant);
      if (grant.available) void loadOntDevice();
      else { setOntDevice(null); setConnectedDevices([]); setLoadingOnt(false); }

      if (data.success) {
        setUser(data.user);
        localStorage.setItem('customer_user', JSON.stringify(data.user));
      } else {
        localStorage.removeItem('customer_token');
        localStorage.removeItem('customer_user');
        router.push('/customer/login');
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        localStorage.removeItem('customer_token');
        localStorage.removeItem('customer_user');
        router.push('/customer/login');
        return;
      }
      setAccess(deviceAccess());
      const userData = localStorage.getItem('customer_user');
      if (userData) { try { setUser(JSON.parse(userData)); } catch (_e) { router.push('/customer/login'); } }
      else router.push('/customer/login');
    } finally { setLoading(false); }
  };

  const loadInvoices = async () => {
    const token = localStorage.getItem('customer_token');
    if (!token) return;
    try {
      const data = await apiCustomer<{ success: boolean; data?: { invoices?: Invoice[]; oldestOpenInvoice?: Invoice | null } }>('/api/customer/invoices');
      if (data.success) {
        setInvoices(data.data?.invoices || []);
        setOldest(data.data?.oldestOpenInvoice ?? null);
      }
    } catch (error) { console.error('Load invoices error:', error); }
  };

  const handleSubmitManual = async () => {
    if (!manualPayModal) return;
    const token = localStorage.getItem('customer_token');
    if (!token) { router.push('/customer/login'); return; }
    setSubmittingManual(true);
    const finalBankName = selectedAdminBank ? selectedAdminBank.bankName : manualForm.bankName.trim();
    try {
      const body = new FormData();
      body.append('expectedAmount', String(manualPayModal.amount));
      body.append('bankName', finalBankName);
      body.append('accountName', manualForm.accountName.trim());
      if (manualForm.notes.trim()) body.append('notes', manualForm.notes.trim());
      if (manualForm.file) body.append('file', manualForm.file);
      const data = await apiCustomer<{ success: boolean; error?: string }>(`/api/customer/invoices/${manualPayModal.id}/manual-payment`, {
        method: 'POST',
        body,
      });
      if (data.success) {
        toast('success', 'تم إرسال إثبات التحويل', 'ستؤكد الإدارة دفعتك خلال 24 ساعة');
        setManualPayModal(null);
        setManualForm({ bankName: '', accountName: '', notes: '', file: null });
        setSelectedAdminBank(null);
        loadInvoices();
      } else {
        toast('error', 'فشل', data.error || 'تعذر إرسال إثبات التحويل');
      }
    } catch (error) {
      if (error instanceof ApiError) toast('error', 'فشل', error.message);
      else toast('error', 'خطأ', 'حدث خطأ. يرجى المحاولة مجددًا.');
    } finally {
      setSubmittingManual(false);
    }
  };

  const loadOntDevice = async () => {
    const token = localStorage.getItem('customer_token');
    if (!token) return;
    try {
      const wifiData = await apiCustomer<{ success: boolean; reason?: string; device?: { _id?: string; manufacturer?: string; model?: string; status?: string; signalStrength?: { rxPower?: string | number }; connectedHosts?: ConnectedDevice[]; wlanConfigs?: WlanConfig[] } }>('/api/customer/wifi');
      if (wifiData.success && wifiData.device) {
        setOntDevice(wifiData.device);
        setConnectedDevices(wifiData.device.connectedHosts || []);
      } else if (wifiData.reason === 'not_configured') {
        // GenieACS not set up - silently skip, no device info available
      }
    } catch (_error) { 
      // Silently ignore - WiFi info is non-critical for dashboard
    }
    finally { setLoadingOnt(false); }
  };


  const handleUpdateWifi = async () => {
    if (!access.available) return;
    if (!wifiForm.ssid) { 
      toast('warning', 'حقل مطلوب', t('customer.ssidRequired'));
      return; 
    }
    
    if (wifiForm.password && (wifiForm.password.length < 8 || wifiForm.password.length > 63)) {
      toast('warning', 'كلمة مرور غير صالحة', t('customer.passwordLength'));
      return;
    }

    if (!ontDevice?._id) {
      toast('error', 'فشل', t('customer.deviceNotFound'));
      return;
    }

    setUpdatingWifi(true);
    try {
      const data = await apiCustomer<{ success: boolean; error?: string }>('/api/customer/wifi', {
        method: 'POST',
        body: JSON.stringify({
          deviceId: ontDevice._id,
          wlanIndex: editingWifi ?? 1,
          ssid: wifiForm.ssid,
          password: wifiForm.password,
        }),
      });
      if (data.success) {
        toast('success', 'تم تحديث WiFi', t('customer.wifiUpdateSuccess'));
        setEditingWifi(null);
        setWifiForm({ ssid: '', password: '' });
        setTimeout(() => loadOntDevice(), 3000);
      } else {
        toast('error', 'فشل', data.error || t('customer.failedUpdateWifi'));
      }
    } catch (error) { 
      if (error instanceof ApiError) toast('error', 'فشل', error.message || t('customer.failedUpdateWifi'));
      else toast('error', 'فشل', t('customer.failedUpdateWifi'));
    } finally { 
      setUpdatingWifi(false); 
    }
  };

  const _handleLogout = () => {
    localStorage.removeItem('customer_token');
    localStorage.removeItem('customer_user');
    router.push('/customer/login');
  };

  if (loading) return <div className="min-h-dvh flex items-center justify-center"><Loader2 className="w-6 h-6 animate-spin text-primary" /></div>;
  if (!user) return null;

  const openInvoices = withOldestFirst(invoices, oldest).filter(isOpenInvoice);
  const expiredDate = new Date(user.expiredAt);
  const isExpired = expiredDate < nowWIB();
  const daysLeft = Math.ceil((expiredDate.getTime() - nowWIB().getTime()) / (1000 * 60 * 60 * 24));

  return (
    <div className="salfanet-workspace p-3 lg:p-6 w-full space-y-4">
      {/* -- Hero Status Card ------------------------------------------- */}
      <section className="ao-hero ao-card p-5 sm:p-6 [&>*]:relative">
        <div className="flex items-start justify-between gap-3 min-w-0">
          <div className="min-w-0">
            <p className="text-sm text-muted-foreground">مرحبًا بك،</p>
            <h1 className="mt-0.5 truncate text-[1.5rem] font-bold leading-tight tracking-tight text-foreground sm:text-[1.75rem]">{user.name}</h1>
            <p className="text-xs text-muted-foreground font-mono">@{user.username}</p>
          </div>
          {isExpired
            ? <StatusPill tone="red">منتهية الصلاحية</StatusPill>
            : user.status === 'active'
            ? <StatusPill tone="emerald">نشط</StatusPill>
            : user.status === 'isolated'
            ? <StatusPill tone="amber">معزول</StatusPill>
            : <StatusPill tone="slate">{user.status}</StatusPill>
          }
        </div>
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="flex items-center gap-3 rounded-2xl border border-border bg-card/70 p-3">
            <span className="ao-tone-blue ao-tone-icon flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"><Package className="h-5 w-5" /></span>
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground">الباقة النشطة</p>
              <p className="truncate text-sm font-semibold text-foreground">{user.profile.name}</p>
            </div>
          </div>
          <div className="flex items-center gap-3 rounded-2xl border border-border bg-card/70 p-3">
            <span className={`${isExpired ? 'ao-tone-red' : daysLeft <= 7 ? 'ao-tone-amber' : 'ao-tone-emerald'} ao-tone-icon flex h-10 w-10 shrink-0 items-center justify-center rounded-xl`}><CalendarClock className="h-5 w-5" /></span>
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground">صالحة حتى {formatWIB(user.expiredAt, 'd MMM yyyy')}</p>
              <p className={`text-sm font-semibold ${isExpired ? 'text-red-600 dark:text-red-400' : 'text-foreground'}`}>
                {isExpired ? 'انتهت الصلاحية' : daysLeft <= 0 ? 'تنتهي اليوم' : `الأيام المتبقية: ${daysLeft}`}
              </p>
            </div>
          </div>
        </div>
        <div className="mt-4 flex gap-2">
          <button
            onClick={() => router.push('/customer/renewal')}
            className="ao-focus ao-gradient-primary flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl text-sm font-semibold text-white shadow-sm transition hover:brightness-110"
          >
            <RefreshCw className="h-4 w-4" />
            تجديد
          </button>
          <button
            onClick={() => router.push('/customer/invoices')}
            className="ao-focus flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border border-border bg-card text-sm font-semibold text-foreground transition-colors hover:border-primary/40 hover:text-primary"
          >
            <FileText className="h-4 w-4" />
            الفواتير
          </button>
        </div>
      </section>

      {/* -- Pending Invoice Alert --------------------------------------- */}
      {openInvoices.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm font-semibold text-foreground px-1">الفواتير غير المسددة</p>
          {openInvoices.slice(0, 3).map(invoice => (
            <div key={invoice.id} className={`ao-stat rounded-2xl p-3 flex items-center gap-3 ${invoice.status === 'OVERDUE' ? 'ao-tone-red' : 'ao-tone-amber'}`}>
              <div className={`p-2 rounded-lg flex-shrink-0 ${invoice.status === 'OVERDUE' ? 'bg-destructive/20' : 'bg-warning/20'}`}>
                <Receipt className={`w-4 h-4 ${invoice.status === 'OVERDUE' ? 'text-destructive' : 'text-warning'}`} />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-xs font-bold text-foreground font-mono">{invoice.invoiceNumber}</p>
                <p className="text-[11px] text-muted-foreground">{formatCurrency(invoice.amount)} · الاستحقاق: {formatWIB(invoice.dueDate, 'd MMM')}</p>
              </div>
              <div className="flex flex-col gap-1 flex-shrink-0">
                {invoice.manualPaymentStatus === 'pending' ? (
                  <span className="text-[11px] text-warning font-medium">بانتظار التأكيد...</span>
                ) : !canPayOnline(invoice) && !canSubmitProof(invoice) ? (
                  <span className="text-[11px] text-muted-foreground">الدفع غير متاح حاليًا</span>
                ) : (
                  <>
                    {canPayOnline(invoice) && (invoice.paymentLink && !invoice.paymentLink.includes('localhost') ? (
                      <button onClick={() => window.open(invoice.paymentLink ?? undefined, '_blank', 'noopener,noreferrer')}
                        className="px-3 py-2.5 min-h-[40px] ao-gradient-primary text-white text-xs font-semibold rounded-xl flex items-center gap-1">
                        دفع <ExternalLink className="w-3 h-3" />
                      </button>
                    ) : (
                      <button onClick={() => handleRegeneratePayment(invoice.id, invoice.invoiceNumber)}
                        disabled={generatingPayment === invoice.id}
                        className="px-3 py-2.5 min-h-[40px] bg-amber-500 text-amber-950 text-xs font-semibold rounded-xl flex items-center gap-1 disabled:opacity-50">
                        {generatingPayment === invoice.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <Zap className="w-3 h-3" />}
                        إنشاء رابط
                      </button>
                    ))}
                    {canSubmitProof(invoice) && <button onClick={() => setManualPayModal({ id: invoice.id, invoiceNumber: invoice.invoiceNumber, amount: invoice.amount })}
                      className="px-3 py-2.5 min-h-[40px] border border-border bg-card text-foreground text-xs font-semibold rounded-xl flex items-center gap-1 hover:border-primary/40">
                      <Banknote className="w-3 h-3" /> إثبات الدفع
                    </button>}
                  </>
                )}
              </div>
            </div>
          ))}
          {openInvoices.length > 3 && (
            <button onClick={() => router.push('/customer/invoices')} className="w-full text-center text-xs text-primary py-1 hover:underline">
              عرض جميع الفواتير
            </button>
          )}
        </div>
      )}

      {/* -- Promo Banner Slider ------------------------------------------ */}
      <PromoBannerSlider />

      {/* -- Quick Actions Grid ------------------------------------------ */}
      <div>
        <p className="text-sm font-semibold text-foreground mb-2 px-1">القائمة السريعة</p>
        <div className="grid grid-cols-4 lg:grid-cols-8 gap-2">
          {([
            { name: 'السجل',      href: '/customer/history',       icon: Receipt,       color: 'text-primary',  bg: 'bg-primary/10 border-border' },
            { name: 'WiFi',         href: '/customer/wifi',          icon: Wifi,          color: 'text-blue-600 dark:text-blue-400',    bg: 'bg-blue-500/10 border-blue-500/30' },
            { name: 'اختبار السرعة',   href: '/customer/speedtest',     icon: Gauge,         color: 'text-cyan-700 dark:text-cyan-300',    bg: 'bg-cyan-500/10 border-cyan-500/30' },
            { name: 'الدعم',      href: '/customer/tickets',       icon: MessageSquare, color: 'text-yellow-600 dark:text-yellow-400',  bg: 'bg-yellow-500/10 border-yellow-500/30' },
            { name: 'ترقية الباقة',      href: '/customer/upgrade',       icon: Package,       color: 'text-orange-600 dark:text-orange-400',  bg: 'bg-orange-500/10 border-orange-500/30' },
            { name: 'دعوة الأصدقاء',   href: '/customer/referral',      icon: Gift,          color: 'text-pink-400',    bg: 'bg-pink-500/10 border-pink-500/30' },
            { name: 'الملف الشخصي',       href: '/customer/profile',       icon: User,          color: 'text-slate-400',   bg: 'bg-slate-500/10 border-slate-500/30' },
          ] as const).filter(item => item.href !== '/customer/wifi' || access.available).map(({ name, href, icon: Icon, color, bg }) => (
            <button
              key={href}
              onClick={() => router.push(href)}
              className={`flex flex-col items-center justify-center gap-2 py-3 px-2 min-h-[80px] rounded-xl border transition active:scale-95 ${bg}`}
            >
              <Icon className={`w-5 h-5 shrink-0 ${color}`} />
              <span className={`text-[11px] font-bold text-center leading-tight break-words ${color}`}>{name}</span>
            </button>
          ))}
        </div>
      </div>

      {/* -- ONT/WiFi + All Invoices (desktop 2-col) --------------------- */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        {/* ONT/WiFi Card */}
        <CyberCard className="p-4">
          <div className="flex items-center justify-between gap-2 min-w-0 mb-3 min-w-0">
            <div className="flex items-center gap-2">
              <div className="p-2 bg-accent/20 rounded-lg border border-accent/30 flex items-center justify-center">
                <Wifi className="w-4 h-4 text-accent" />
              </div>
              <h2 className="text-[15px] font-semibold text-foreground">{t('customer.ontWifi')}</h2>
            </div>
            {access.available && ontDevice && (
              <button onClick={() => router.push('/customer/wifi')} className="text-[11px] text-primary hover:underline">التفاصيل</button>
            )}
          </div>
          
          {!access.available ? <p className="text-sm text-muted-foreground">{access.reason}</p> : loadingOnt ? <div className="text-center py-4"><Loader2 className="w-5 h-5 animate-spin mx-auto text-accent" /></div>
          : !ontDevice ? <div className="text-center py-4 text-muted-foreground text-xs"><Wifi className="w-8 h-8 mx-auto mb-1 opacity-30" /><p>{t('customer.ontNotFound')}</p></div>
          : (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                <div className="bg-muted/20 rounded-lg p-2"><span className="text-muted-foreground block text-xs font-medium">{t('customer.model')}</span><span className="font-medium text-foreground text-xs">{ontDevice.manufacturer} {ontDevice.model}</span></div>
                <div className="bg-muted/20 rounded-lg p-2"><span className="text-muted-foreground block text-xs font-medium">{t('customer.ontStatus')}</span>
                  <span className={`text-xs font-bold ${ontDevice.status === 'Online' ? 'text-success' : 'text-destructive'}`}>{ontDevice.status === 'Online' ? 'متصل' : ontDevice.status === 'Offline' ? 'غير متصل' : ontDevice.status}</span>
                </div>
                <div className="bg-muted/20 rounded-lg p-2"><span className="text-muted-foreground block text-xs font-medium">{t('customer.rxPower')}</span><span className="text-xs text-red-700 dark:text-red-300">{ontDevice.signalStrength?.rxPower || '-'}</span></div>
                <div className="bg-muted/20 rounded-lg p-2"><span className="text-muted-foreground block text-xs font-medium">{t('customer.connectedDevices')}</span><span className="text-xs font-bold text-primary">{Array.isArray(ontDevice.connectedHosts) ? ontDevice.connectedHosts.length : 0}</span></div>
              </div>
              
              {/* WiFi SSIDs */}
              {ontDevice.wlanConfigs && ontDevice.wlanConfigs.length > 0 && (
                <div className="pt-2 border-t border-accent/20 space-y-2">
                  <span className="text-xs font-semibold text-primary">{t('customer.wifiSettings')}</span>
                  {ontDevice.wlanConfigs.map((wlan: WlanConfig) => {
                    const isEditing = editingWifi === wlan.index;
                    const wlanDevices = connectedDevices.filter((d: ConnectedDevice) => d.associatedDevice === String(wlan.index));
                    return (
                      <div key={wlan.index} className="rounded-lg border border-accent/20 bg-accent/5 p-2 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-1.5">
                            <Wifi className="w-3 h-3 text-accent" />
                            <span className="text-[11px] font-bold text-foreground truncate max-w-[130px]">{wlan.ssid || '(لا يوجد SSID)'}</span>
                            <span className={`text-[11px] px-1.5 py-0.5 rounded font-bold ${wlan.enabled ? 'bg-success/20 text-success' : 'bg-muted text-muted-foreground'}`}>{wlan.band || (wlan.index >= 5 ? '5GHz' : '2.4GHz')}</span>
                          </div>
                          {!isEditing && (
                            <button onClick={() => { setEditingWifi(wlan.index); setWifiForm({ ssid: wlan.ssid || '', password: '' }); }} className="text-[11px] text-primary flex items-center gap-0.5 shrink-0">
                              <Edit2 className="w-2.5 h-2.5" />{t('common.edit')}
                            </button>
                          )}
                        </div>
                        {isEditing && (
                          <div className="space-y-1.5 pt-1">
                            <div>
                              <label className="text-[11px] text-muted-foreground mb-0.5 block">{t('customer.wifiName')}</label>
                              <input type="text" value={wifiForm.ssid} onChange={(e) => setWifiForm({ ...wifiForm, ssid: e.target.value })} className="w-full px-2 py-1 text-xs border rounded focus:ring-2 focus:ring-blue-500 focus:outline-none" placeholder={t('customer.wifiNamePlaceholder')} autoComplete="off" />
                            </div>
                            <div>
                              <label className="text-[11px] text-muted-foreground mb-0.5 block">{t('customer.wifiPassword')}</label>
                              <input type="text" value={wifiForm.password} onChange={(e) => setWifiForm({ ...wifiForm, password: e.target.value })} className="w-full px-2 py-1 text-xs border rounded focus:ring-2 focus:ring-blue-500 focus:outline-none" placeholder={t('customer.wifiPasswordPlaceholder')} autoComplete="off" />
                              <p className="text-[11px] text-muted-foreground mt-0.5">{t('customer.securityModeNote')}</p>
                            </div>
                            <div className="flex gap-1">
                              <button onClick={handleUpdateWifi} disabled={updatingWifi} className="flex-1 px-2 py-1 ao-gradient-primary text-white text-[11px] rounded disabled:opacity-50 flex items-center justify-center gap-1">
                                {updatingWifi ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}{t('common.save')}
                              </button>
                              <button onClick={() => { setEditingWifi(null); setWifiForm({ ssid: '', password: '' }); }} className="px-2 py-1 border text-[11px] rounded" aria-label="إلغاء"><X className="w-3 h-3" /></button>
                            </div>
                          </div>
                        )}
                        {wlanDevices.length > 0 && (
                          <div className="pt-1 border-t border-border/50 space-y-1">
                            <p className="text-[11px] text-muted-foreground">الأجهزة المتصلة: {wlanDevices.length}</p>
                            {wlanDevices.map((device: ConnectedDevice, idx: number) => (
                              <div key={idx} className="flex items-center gap-2 bg-muted/50 rounded px-2 py-1">
                                <div className="w-1.5 h-1.5 rounded-full bg-green-500 shrink-0" />
                                <div className="flex-1 min-w-0">
                                  <p className="text-[11px] font-medium truncate">{device.hostname && device.hostname !== '-' ? device.hostname : device.macAddress}</p>
                                  <p className="text-[11px] text-muted-foreground font-mono truncate">{device.ipAddress && device.ipAddress !== '-' ? device.ipAddress : device.macAddress}</p>
                                </div>
                                {device.signalStrength && device.signalStrength !== '-' && <span className="text-[11px] text-muted-foreground shrink-0">{device.signalStrength}</span>}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </CyberCard>

        {/* All Invoices Card */}
        <CyberCard className="p-4">
          <div className="flex items-center justify-between gap-2 min-w-0 mb-3 min-w-0">
            <div className="flex items-center gap-2">
              <div className="p-2 bg-success/20 rounded-lg border border-success/30 flex items-center justify-center">
                <Receipt className="w-4 h-4 text-success" />
              </div>
              <h2 className="text-[15px] font-semibold text-foreground">{t('customer.invoices')}</h2>
            </div>
            <button onClick={() => router.push('/customer/invoices')} className="text-[11px] text-primary hover:underline">الكل</button>
          </div>
          
          {invoices.length === 0 ? <div className="text-center py-4 text-muted-foreground text-xs"><Receipt className="w-8 h-8 mx-auto mb-1 opacity-30" /><p>{t('customer.noInvoices')}</p></div>
          : (
            <div className="space-y-2">
              {invoices.slice(0, 5).map((invoice) => {
                const isPaid = invoice.status === 'PAID';
                const isPending = invoice.status === 'PENDING';
                const isOverdue = invoice.status === 'OVERDUE';
                const isCancelled = invoice.status === 'CANCELLED';
                return (
                  <div key={invoice.id} className="border border-border/30 rounded-xl p-2.5 bg-card/60">
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between mb-0.5">
                          <p className="font-mono text-xs font-semibold text-foreground truncate">{invoice.invoiceNumber}</p>
                          {isPaid ? <span className="px-1.5 py-0.5 bg-success/20 text-success text-[11px] rounded-full font-bold flex-shrink-0">مسددة</span>
                          : isCancelled ? <span className="px-1.5 py-0.5 bg-muted text-muted-foreground text-[11px] rounded-full font-bold flex-shrink-0">ملغاة</span>
                          : isOverdue ? <span className="px-1.5 py-0.5 bg-destructive/20 text-destructive text-[11px] rounded-full font-bold flex-shrink-0">متأخرة</span>
                          : <span className="px-1.5 py-0.5 bg-warning/20 text-warning text-[11px] rounded-full font-bold flex-shrink-0">غير مسددة</span>}
                        </div>
                        <div className="flex items-center justify-between">
                          <p className="text-[11px] text-muted-foreground">الاستحقاق: {formatWIB(invoice.dueDate, 'd MMM yyyy')}</p>
                          <p className="text-xs font-bold text-foreground">{formatCurrency(invoice.amount)}</p>
                        </div>
                      </div>
                      {!isPaid && !isCancelled && invoice.manualPaymentStatus !== 'pending' && (isPending || isOverdue) && (
                        <div className="flex flex-col gap-1 ml-1 flex-shrink-0">
                          {canPayOnline(invoice) && (invoice.paymentLink && !invoice.paymentLink.includes('localhost') ? (
                            <button onClick={() => window.open(invoice.paymentLink ?? undefined, '_blank', 'noopener,noreferrer')} className="px-2.5 py-2 min-h-[36px] ao-gradient-primary text-white text-[11px] font-bold rounded-lg flex items-center gap-0.5">
                              دفع <ExternalLink className="w-3 h-3" />
                            </button>
                          ) : (
                            <button onClick={() => handleRegeneratePayment(invoice.id, invoice.invoiceNumber)} disabled={generatingPayment === invoice.id} className="px-2.5 py-2 min-h-[36px] bg-yellow-500 text-black text-[11px] font-bold rounded-lg disabled:opacity-50">
                              {generatingPayment === invoice.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <Zap className="w-3 h-3" />}
                            </button>
                          ))}
                          {canSubmitProof(invoice) && <button onClick={() => setManualPayModal({ id: invoice.id, invoiceNumber: invoice.invoiceNumber, amount: invoice.amount })} className="px-2.5 py-2 min-h-[36px] ao-gradient-primary text-white text-[11px] font-bold rounded-xl">
                            <Banknote className="w-3 h-3" />
                          </button>}
                        </div>
                      )}
                      {!isPaid && !isCancelled && invoice.manualPaymentStatus === 'pending' && (
                        <span className="text-[11px] text-warning font-medium ml-1">بانتظار التأكيد...</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CyberCard>
      </div>

      {/* Manual Payment Proof Modal */}
      {manualPayModal && (
        <div className="fixed inset-0 bg-slate-950/45 dark:bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center z-50 pb-20 sm:pb-0 px-4 pt-4">
          <div className="bg-card border border-primary/30 rounded-2xl w-full max-w-md max-h-[80vh] overflow-y-auto ">
            <div className="p-5">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="text-sm font-bold text-foreground">إرسال إثبات التحويل</h3>
                  <p className="text-[11px] text-muted-foreground mt-0.5">{manualPayModal.invoiceNumber} - {formatCurrency(manualPayModal.amount)}</p>
                </div>
                <button onClick={() => setManualPayModal(null)} className="p-1.5 rounded-lg bg-muted/20 hover:bg-muted/40 border border-border/50" aria-label="إغلاق">
                  <X className="w-4 h-4 text-muted-foreground" />
                </button>
              </div>
              <div className="space-y-3">
                {/* Admin bank account selector */}
                <div>
                  <label className="text-xs font-bold text-foreground mb-1.5 block">التحويل إلى الحساب *</label>
                  {adminBankAccounts.length > 0 ? (
                    <div className="space-y-2">
                      {adminBankAccounts.map((acc, i) => (
                        <button
                          key={i}
                          type="button"
                          onClick={() => {
                            setSelectedAdminBank(acc === selectedAdminBank ? null : acc);
                            setManualForm(f => ({ ...f, bankName: acc === selectedAdminBank ? '' : acc.bankName }));
                          }}
                          className={`w-full flex items-center justify-between p-3 rounded-xl border-2 transition text-left ${
                            selectedAdminBank === acc
                              ? 'border-cyan-400 bg-cyan-500/10'
                              : 'border-border/40 bg-muted/10 hover:border-cyan-500/40'
                          }`}
                        >
                          <div>
                            <p className="text-xs font-bold text-foreground">{acc.bankName}</p>
                            <p className="font-mono text-sm text-cyan-700 dark:text-cyan-300 tracking-wider mt-0.5">{acc.accountNumber}</p>
                            <p className="text-[11px] text-muted-foreground mt-0.5">باسم {acc.accountName}</p>
                          </div>
                          {selectedAdminBank === acc && <Check className="w-4 h-4 text-cyan-600 dark:text-cyan-400 flex-shrink-0" />}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <input type="text" placeholder="اسم البنك أو المحفظة" value={manualForm.bankName} onChange={e => setManualForm(f => ({ ...f, bankName: e.target.value }))} className="w-full px-3 py-2 bg-muted/20 border border-border/50 rounded-lg text-xs text-foreground placeholder-muted-foreground focus:outline-none focus:border-primary/60" />
                  )}
                </div>
                <div>
                  <label className="text-xs font-bold text-foreground mb-1.5 block">اسم المرسل *</label>
                  <input type="text" placeholder="الاسم المطابق للحساب" value={manualForm.accountName} onChange={e => setManualForm(f => ({ ...f, accountName: e.target.value }))} className="w-full px-3 py-2 bg-muted/20 border border-border/50 rounded-lg text-xs text-foreground placeholder-muted-foreground focus:outline-none focus:border-primary/60" />
                </div>
                <div>
                  <label className="text-xs font-bold text-foreground mb-1.5 block">ملاحظات <span className="text-muted-foreground font-normal">(اختياري)</span></label>
                  <textarea placeholder="ملاحظات إضافية..." value={manualForm.notes} onChange={e => setManualForm(f => ({ ...f, notes: e.target.value }))} rows={2} className="w-full px-3 py-2 bg-muted/20 border border-border/50 rounded-lg text-xs text-foreground placeholder-muted-foreground focus:outline-none focus:border-primary/60 resize-none" />
                </div>
                <div>
                  <label className="text-xs font-bold text-foreground mb-1.5 block">إثبات التحويل *</label>
                  <input type="file" accept="image/*" onChange={e => setManualForm(f => ({ ...f, file: e.target.files?.[0] ?? null }))} className="w-full text-xs text-muted-foreground file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-bold file:bg-primary/20 file:text-primary hover:file:bg-primary/30 cursor-pointer" />
                  {manualForm.file && <p className="text-[11px] text-success mt-1 flex items-center gap-1"><Check className="w-3 h-3" /> {manualForm.file.name}</p>}
                </div>
              </div>
              <div className="flex gap-2 mt-4">
                <button onClick={() => { setManualPayModal(null); setManualForm({ bankName: '', accountName: '', notes: '', file: null }); setSelectedAdminBank(null); }} className="flex-1 py-2.5 bg-muted/20 hover:bg-muted/30 border border-border/50 rounded-lg text-xs font-bold text-muted-foreground transition-colors">
                  إلغاء
                </button>
                <button onClick={handleSubmitManual} disabled={submittingManual || !(selectedAdminBank || manualForm.bankName.trim()) || !manualForm.accountName.trim() || !manualForm.file} className="flex-1 py-2.5 bg-primary/20 hover:bg-primary/30 border border-primary/40 rounded-lg text-xs font-bold text-primary transition-colors disabled:opacity-50 flex items-center justify-center gap-1.5">
                  {submittingManual ? <><Loader2 className="w-3.5 h-3.5 animate-spin" />جارٍ الإرسال...</> : <><Upload className="w-3.5 h-3.5" />إرسال الإثبات</>}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}


