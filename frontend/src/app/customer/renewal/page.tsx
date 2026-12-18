'use client';

import { useCallback, useEffect, useRef, useState , useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { Package, CreditCard, Banknote, Loader2, CheckCircle, AlertCircle, ChevronRight, X, Check, Building2, Upload, Clock, Zap, Info, ChevronLeft } from 'lucide-react';
import { CyberCard, CyberButton } from '@/components/cyberpunk';
import { useToast } from '@/components/cyberpunk/CyberToast';
import { formatWIB, isExpiredWIB } from '@/lib/timezone';
import { useApiQuery, useQueryClient, buildQueryKey } from '@/lib/api/hooks';
import { apiCustomer } from '@/lib/api';

export const dynamic = 'force-dynamic';

interface AdminBankAccount {
  bankName: string;
  accountNumber: string;
  accountName: string;
}

interface UserInfo {
  id: string;
  name: string;
  username: string;
  phone: string;
  status: string;
  expiredAt: string | null;
  profile: PackageOption;
}

interface PackageOption {
  id: string;
  name: string;
  downloadSpeed: number;
  uploadSpeed: number;
  price: number;
  displayPrice?: number; // sudah termasuk PPN bila ada
  ppnRate?: number;
}

interface PaymentGateway {
  id: string;
  name: string;
  provider: string;
}

interface CreatedInvoice {
  id: string;
  invoiceNumber: string;
  amount: number;
  dueDate: string;
  paymentLink: string | null;
  newExpiredDate: string;
}

type MeResponse = Partial<UserInfo> & { user?: UserInfo };
type PackagesResponse = { success: boolean; packages: PackageOption[] };
type GatewaysResponse = { success: boolean; gateways: PaymentGateway[] };
type RenewalResponse = { success: boolean; error?: string };
type CompanyInfoResponse = { success: boolean; data?: { bankAccounts: AdminBankAccount[] } };

type Step = 'select' | 'payment-choice' | 'online-pay' | 'offline-pay' | 'success';

export default function RenewalPage() {
  const router = useRouter();
  const { addToast } = useToast();
  const toast = useCallback((type: 'success' | 'error' | 'info' | 'warning', title: string, desc?: string) => {
    addToast({ type, title, description: desc, duration: type === 'error' ? 8000 : 5000 });
  }, [addToast]);

  const queryClient = useQueryClient();

  const [selectedPackageId, setSelectedPackageId] = useState('');
  const [creating, setCreating] = useState(false);
  const [createdInvoice, setCreatedInvoice] = useState<CreatedInvoice | null>(null);
  const [step, setStep] = useState<Step>('select');
  const [selectedGateway, setSelectedGateway] = useState('');
  const [processingGateway, setProcessingGateway] = useState(false);

  // Admin bank accounts
  const [selectedAdminBank, setSelectedAdminBank] = useState<AdminBankAccount | null>(null);

  // Manual payment state
  const [bankName, setBankName] = useState('');
  const [customBank, setCustomBank] = useState('');
  const [accountName, setAccountName] = useState('');
  const [paymentNotes, setPaymentNotes] = useState('');
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [proofPreviewUrl, setProofPreviewUrl] = useState<string | null>(null);
  const [submittingManual, setSubmittingManual] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const formatCurrency = (n: number) =>
    `${Math.round(Number(n) || 0).toLocaleString('en-US')} ر.ي`;

  // Redirect to login if no customer token
  useEffect(() => {
    const token = localStorage.getItem('customer_token');
    if (!token) { router.push('/customer/login'); return; }
  }, [router]);

  // Customer profile
  const { data: meData, isLoading: meLoading } = useApiQuery<MeResponse>(
    '/api/customer/me',
    { mode: 'customer', staleTime: 60000, queryOptions: { refetchOnWindowFocus: true } },
  );

  // Available packages
  const { data: pkgData, isLoading: pkgLoading, error: pkgError, refetch: refetchPackages } = useApiQuery<PackagesResponse>(
    '/api/customer/packages',
    { mode: 'customer', staleTime: 60000 },
  );

  // Payment gateways (public endpoint)
  const { data: gwData, isLoading: gwLoading } = useApiQuery<GatewaysResponse>(
    '/api/public/payment-gateways',
    { staleTime: 300000 },
  );

  // Renewal data
  const { data: renewData, isLoading: renewLoading } = useApiQuery<RenewalResponse>(
    '/api/customer/renewal',
    { mode: 'customer', staleTime: 30000, refetchInterval: 30000, queryOptions: { refetchOnWindowFocus: true } },
  );

  // Company info (public endpoint)
  const { data: companyData, isLoading: companyLoading } = useApiQuery<CompanyInfoResponse>(
    '/api/company/info',
    { staleTime: 300000 },
  );

  const loading = meLoading || pkgLoading || gwLoading || renewLoading || companyLoading;

  const user: UserInfo | null = meData ? (meData.user || (meData.id ? (meData as UserInfo) : null)) : null;
  const packages = pkgData?.packages || [];
  const paymentGateways = useMemo(() => gwData?.gateways || [], [gwData?.gateways]);
  const adminBankAccounts = companyData?.data?.bankAccounts || [];
  const canRenew = renewData ? renewData.success !== false : null;
  const cantRenewReason = renewData?.error || '';

  useEffect(() => {
    if (user?.profile?.id && !selectedPackageId) {
      setSelectedPackageId(user.profile.id);
    }
  }, [user, selectedPackageId]);

  useEffect(() => {
    if (paymentGateways.length > 0 && !selectedGateway) {
      setSelectedGateway(paymentGateways[0].provider);
    }
  }, [paymentGateways, selectedGateway]);

  const handleCreateRenewal = async () => {
    if (!selectedPackageId) return;
    setCreating(true);
    try {
      const data = await apiCustomer<{ success: boolean; invoice?: CreatedInvoice; error?: string }>(
        '/api/customer/renewal',
        {
          method: 'POST',
          body: JSON.stringify({ newProfileId: selectedPackageId !== user?.profile?.id ? selectedPackageId : undefined }),
        },
      );
      if (data.success && data.invoice) {
        setCreatedInvoice(data.invoice);
        setStep('payment-choice');
        queryClient.invalidateQueries({ queryKey: buildQueryKey('/api/customer/renewal') });
      } else {
        toast('error', 'فشل', data.error || 'تعذر إنشاء فاتورة التجديد');
      }
    } catch {
      toast('error', 'فشل', 'حدث خطأ. يرجى المحاولة مجددًا.');
    } finally {
      setCreating(false);
    }
  };

  const handleConfirmGateway = async () => {
    if (!createdInvoice || !selectedGateway) return;
    setProcessingGateway(true);
    try {
      const data = await apiCustomer<{ success: boolean; paymentUrl?: string; error?: string }>(
        '/api/customer/invoice/regenerate-payment',
        {
          method: 'POST',
          body: JSON.stringify({ invoiceId: createdInvoice.id, gateway: selectedGateway }),
        },
      );
      if (data.success && data.paymentUrl) {
        window.open(data.paymentUrl, '_blank', 'noopener,noreferrer');
        setStep('success');
        queryClient.invalidateQueries({ queryKey: buildQueryKey('/api/customer/renewal') });
      } else if (createdInvoice.paymentLink) {
        window.open(createdInvoice.paymentLink, '_blank', 'noopener,noreferrer');
        setStep('success');
      } else {
        toast('error', 'فشل', data.error || 'تعذر إنشاء رابط الدفع');
      }
    } catch {
      if (createdInvoice.paymentLink) {
        window.open(createdInvoice.paymentLink, '_blank', 'noopener,noreferrer');
        setStep('success');
      } else {
        toast('error', 'فشل', 'حدث خطأ');
      }
    } finally {
      setProcessingGateway(false);
    }
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (proofPreviewUrl) URL.revokeObjectURL(proofPreviewUrl);
    setProofFile(file);
    setProofPreviewUrl(URL.createObjectURL(file));
  };

  const handleSubmitManual = async () => {
    if (!createdInvoice) return;
    const finalBank = customBank.trim() || bankName;
    if (!finalBank) { toast('warning', 'حقل إلزامي', 'اختر أو أدخل طريقة الدفع أو اسم مصرف المرسل'); return; }
    if (!accountName.trim()) { toast('warning', 'حقل إلزامي', 'أدخل الاسم الكامل للمرسل'); return; }
    if (!proofFile) { toast('warning', 'إثبات التحويل', 'يلزم رفع إثبات التحويل'); return; }

    setSubmittingManual(true);
    const formData = new FormData();
    formData.append('bankName', finalBank);
    formData.append('accountName', accountName.trim());
    if (paymentNotes.trim()) formData.append('notes', paymentNotes.trim());
    formData.append('file', proofFile);
    try {
      const data = await apiCustomer<{ success: boolean; error?: string }>(
        `/api/customer/invoices/${createdInvoice.id}/manual-payment`,
        {
          method: 'POST',
          body: formData,
        },
      );
      if (data.success) {
        toast('success', 'نجاح', 'أُرسل إثبات التحويل. بانتظار تأكيد الإدارة.');
        setStep('success');
        queryClient.invalidateQueries({ queryKey: buildQueryKey('/api/customer/renewal') });
      } else {
        toast('error', 'فشل', data.error || 'تعذر إرسال الدفع. يرجى المحاولة مجددًا.');
      }
    } catch {
      toast('error', 'فشل', 'حدث خطأ. يرجى المحاولة مجددًا.');
    } finally {
      setSubmittingManual(false);
    }
  };

  const selectedPkg = packages.find(p => p.id === selectedPackageId) || user?.profile;
  const isExpired = user?.expiredAt ? isExpiredWIB(user.expiredAt) : false;
  const daysLeft = user?.expiredAt
    ? Math.ceil((new Date(user.expiredAt).getTime() - Date.now()) / 86400000)
    : null;

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="w-6 h-6 animate-spin text-primary " />
      </div>
    );
  }

  return (
    <div className="p-3 lg:p-6 space-y-4 w-full">
      {/* Header */}
      <div className="flex items-center gap-3">
        <button onClick={() => step === 'select' ? router.push('/customer') : setStep('select')} className="p-2 rounded-xl hover:bg-muted/20 border border-border/40 transition" aria-label="السابق">
          <ChevronLeft className="w-4 h-4" />
        </button>
        <div>
          <h1 className="text-lg font-bold text-primary">تجديد الاشتراك</h1>
          <p className="text-xs text-accent mt-0.5">جدد باقة الإنترنت الخاصة بك</p>
        </div>
      </div>

      {/* Current Account Info */}
      {user && (
        <CyberCard className="p-4 bg-card border border-primary/30 ">
          <div className="flex items-center gap-2 mb-3">
            <div className="p-1.5 bg-primary/20 rounded-lg border border-primary/30 flex items-center justify-center">
              <Package className="w-3.5 h-3.5 text-primary" />
            </div>
            <span className="text-xs font-bold text-primary">معلومات الاشتراك</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <span className="text-muted-foreground block text-[11px] font-bold">اسم المستخدم</span>
              <span className="font-mono text-foreground">{user.username}</span>
            </div>
            <div>
              <span className="text-muted-foreground block text-[11px] font-bold">الباقة الحالية</span>
              <span className="font-medium text-foreground">{user.profile?.name}</span>
            </div>
            <div>
              <span className="text-muted-foreground block text-[11px] font-bold">الحالة</span>
              {isExpired
                ? <span className="px-2 py-0.5 bg-destructive/20 text-destructive text-[11px] font-bold rounded border border-destructive/40">منتهي الصلاحية</span>
                : <span className="px-2 py-0.5 bg-success/20 text-success text-[11px] font-bold rounded border border-success/40">نشط</span>
              }
            </div>
            <div>
              <span className="text-muted-foreground block text-[11px] font-bold">صالح حتى</span>
              <span className={`font-medium ${isExpired ? 'text-destructive' : 'text-foreground'}`}>
                {user.expiredAt ? formatWIB(user.expiredAt, 'd MMM yyyy') : '-'}
                {daysLeft !== null && !isExpired && (
                  <span className="text-muted-foreground ml-1 text-[11px]">({daysLeft} يوم متبقٍ)</span>
                )}
              </span>
            </div>
          </div>
        </CyberCard>
      )}

      {/* Cannot renew warning */}
      {canRenew === false && (
        <CyberCard className="p-4 bg-card border border-warning/30">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-warning flex-shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-bold text-warning">التجديد غير متاح</p>
              <p className="text-xs text-muted-foreground mt-1">{cantRenewReason}</p>
            </div>
          </div>
        </CyberCard>
      )}

      {/* STEP: Select Package */}
      {step === 'select' && canRenew !== false && (
        <div className="space-y-4">
          <CyberCard className="p-4 bg-card border border-cyan-500/30">
            <div className="flex items-center gap-2 mb-3">
              <div className="p-1.5 bg-cyan-500/20 rounded-lg border border-cyan-500/30 flex items-center justify-center">
                <Zap className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
              </div>
              <span className="text-xs font-bold text-cyan-600 dark:text-cyan-400">اختر الباقة</span>
            </div>
            <div className="space-y-2">
              {pkgError ? (
                <div className="text-center py-4">
                  <p className="text-xs text-destructive mb-2">تعذر تحميل قائمة الباقات</p>
                  <button onClick={() => refetchPackages()} className="text-xs font-semibold text-destructive underline">إعادة المحاولة</button>
                </div>
              ) : packages.length === 0 ? (
                <p className="text-xs text-muted-foreground text-center py-4">لا توجد باقات متاحة</p>
              ) : (
                packages.map(pkg => (
                  <button
                    key={pkg.id}
                    onClick={() => setSelectedPackageId(pkg.id)}
                    className={`w-full flex items-center justify-between p-3 rounded-xl border-2 transition text-left ${
                      selectedPackageId === pkg.id
                        ? 'border-cyan-400 bg-cyan-500/10'
                        : 'border-border/40 bg-muted/10 hover:border-cyan-500/40'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div className="p-1.5 bg-muted dark:bg-slate-800 rounded-lg border border-border/30 flex items-center justify-center">
                        <Package className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <p className="text-sm font-bold text-foreground">{pkg.name}</p>
                          {pkg.id === user?.profile?.id && (
                            <span className="px-1.5 py-0.5 bg-primary/20 text-primary text-[11px] font-bold rounded border border-primary/30">الباقة الحالية</span>
                          )}
                        </div>
                        <p className="text-[11px] text-muted-foreground">{pkg.downloadSpeed}/{pkg.uploadSpeed} Mbps</p>
                      </div>
                    </div>
                    <div className="text-right">
                      <p className="text-sm font-bold text-foreground">{formatCurrency(pkg.displayPrice ?? pkg.price)}</p>
                      <p className="text-[11px] text-muted-foreground">/شهر</p>
                    </div>
                    {selectedPackageId === pkg.id && <Check className="w-4 h-4 text-cyan-600 dark:text-cyan-400 ml-2" />}
                  </button>
                ))
              )}
            </div>
          </CyberCard>

          {/* Summary */}
          {selectedPkg && (
            <CyberCard className="p-4 bg-card border border-success/20">
              <div className="flex items-center gap-2 mb-3">
                <Info className="w-3.5 h-3.5 text-success" />
                <span className="text-xs font-bold text-success">ملخص التجديد</span>
              </div>
              <div className="space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">الباقة</span>
                  <span className="font-medium text-foreground">{selectedPkg.name}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">السعر</span>
                  <span className="font-bold text-foreground">{formatCurrency(selectedPkg.displayPrice ?? selectedPkg.price)}{selectedPkg.ppnRate ? <span className="ml-1 text-[11px] font-normal text-muted-foreground">(termasuk PPN {selectedPkg.ppnRate}%)</span> : null}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">التجديد</span>
                  <span className="text-foreground">+30 يومًا</span>
                </div>
                {user?.expiredAt && (
                  <div className="flex justify-between pt-1 border-t border-border/30">
                    <span className="text-muted-foreground">صالح حتى (تقديريًا)</span>
                    <span className="font-bold text-success">
                      {formatWIB(new Date(user.expiredAt) > new Date()
                        ? new Date(new Date(user.expiredAt).getTime() + 30 * 86400000)
                        : new Date(Date.now() + 30 * 86400000), 'd MMM yyyy')}
                    </span>
                  </div>
                )}
              </div>
            </CyberCard>
          )}

          <CyberButton
            onClick={handleCreateRenewal}
            disabled={!selectedPackageId || creating}
            className="w-full"
            variant="cyan"
          >
            {creating ? (
              <><Loader2 className="w-4 h-4 animate-spin" /> جارٍ إنشاء الفاتورة...</>
            ) : (
              <><Zap className="w-4 h-4" /> جدد الآن</>
            )}
          </CyberButton>

          <p className="text-[11px] text-muted-foreground text-center">
            ستُنشأ الفاتورة، وبعد ذلك يمكنك اختيار طريقة الدفع
          </p>
        </div>
      )}

      {/* STEP: Payment Choice */}
      {step === 'payment-choice' && createdInvoice && (
        <div className="space-y-4">
          <CyberCard className="p-4 bg-card border border-success/30">
            <div className="flex items-center gap-2 mb-2">
              <CheckCircle className="w-4 h-4 text-success" />
              <span className="text-xs font-bold text-success">تم إنشاء الفاتورة بنجاح</span>
            </div>
            <div className="space-y-1 text-xs">
              <div className="flex justify-between">
                <span className="text-muted-foreground">رقم الفاتورة</span>
                <span className="font-mono font-bold text-foreground">{createdInvoice.invoiceNumber}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">المبلغ</span>
                <span className="font-bold text-foreground">{formatCurrency(createdInvoice.amount)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">الصلاحية الجديدة حتى</span>
                <span className="font-bold text-success">{formatWIB(createdInvoice.newExpiredDate, 'd MMM yyyy')}</span>
              </div>
            </div>
          </CyberCard>

          <div className="space-y-3">
            <p className="text-xs font-bold text-foreground">اختر طريقة الدفع</p>
            <button
              onClick={() => paymentGateways.length > 0 ? setStep('online-pay') : (createdInvoice.paymentLink ? window.open(createdInvoice.paymentLink, '_blank') : toast('warning', 'غير متاح', 'لم تتم تهيئة بوابة الدفع'))}
              className="w-full flex items-center gap-3 p-4 bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-500/40 rounded-xl transition text-left"
            >
              <div className="p-2 bg-cyan-500/20 rounded-lg border border-cyan-500/30 flex items-center justify-center"><CreditCard className="w-5 h-5 text-cyan-600 dark:text-cyan-400" /></div>
              <div className="flex-1">
                <p className="text-sm font-bold text-foreground">الدفع الإلكتروني</p>
                <p className="text-[11px] text-muted-foreground">بوابات الدفع (Midtrans وXendit وغيرها)</p>
              </div>
              <ChevronRight className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
            </button>
            <button
              onClick={() => setStep('offline-pay')}
              className="w-full flex items-center gap-3 p-4 bg-primary/10 hover:bg-primary/10 border border-border rounded-xl transition text-left"
            >
              <div className="p-2 bg-primary/10 rounded-lg border border-border flex items-center justify-center"><Building2 className="w-5 h-5 text-primary" /></div>
              <div className="flex-1">
                <p className="text-sm font-bold text-foreground">تحويل يدوي</p>
                <p className="text-[11px] text-muted-foreground">ارفع إثبات التحويل وانتظر تأكيد الإدارة</p>
              </div>
              <ChevronRight className="w-4 h-4 text-primary" />
            </button>
          </div>
        </div>
      )}

      {/* STEP: Online Payment */}
      {step === 'online-pay' && createdInvoice && (
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <button onClick={() => setStep('payment-choice')} className="p-1.5 rounded-lg border border-border/40 hover:bg-muted/20 transition" aria-label="السابق">
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span className="text-sm font-bold text-foreground">اختر بوابة الدفع</span>
          </div>
          <div className="space-y-2">
            {paymentGateways.map(gw => (
              <button
                key={gw.id}
                onClick={() => setSelectedGateway(gw.provider)}
                className={`w-full flex items-center justify-between p-3.5 rounded-xl border-2 transition ${
                  selectedGateway === gw.provider ? 'border-cyan-400 bg-cyan-500/10' : 'border-border/40 bg-muted/10 hover:border-cyan-500/40'
                }`}
              >
                <div className="flex items-center gap-3">
                  <div className="p-1.5 bg-muted dark:bg-slate-800 rounded-lg border border-border/30 flex items-center justify-center"><CreditCard className="w-4 h-4 text-cyan-600 dark:text-cyan-400" /></div>
                  <div className="text-left">
                    <p className="text-sm font-bold text-foreground">{gw.name}</p>
                    <p className="text-[11px] text-muted-foreground capitalize">{gw.provider}</p>
                  </div>
                </div>
                {selectedGateway === gw.provider && <Check className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />}
              </button>
            ))}
          </div>
          <CyberButton onClick={handleConfirmGateway} disabled={!selectedGateway || processingGateway} className="w-full" variant="cyan">
            {processingGateway ? <><Loader2 className="w-4 h-4 animate-spin" /> جارٍ المعالجة...</> : <><CreditCard className="w-4 h-4" /> ادفع الآن</>}
          </CyberButton>
          <p className="text-[11px] text-muted-foreground text-center">سيُعاد توجيهك إلى صفحة بوابة الدفع</p>
        </div>
      )}

      {/* STEP: Manual Payment */}
      {step === 'offline-pay' && createdInvoice && (
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <button onClick={() => setStep('payment-choice')} className="p-1.5 rounded-lg border border-border/40 hover:bg-muted/20 transition" aria-label="السابق">
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span className="text-sm font-bold text-foreground">رفع إثبات التحويل</span>
          </div>

          {/* Admin Bank Accounts - transfer destination */}
          {adminBankAccounts.length > 0 && (
            <CyberCard className="p-4 bg-card border border-cyan-500/30">
              <div className="flex items-center gap-2 mb-3">
                <div className="p-1.5 bg-cyan-500/20 rounded-lg border border-cyan-500/30">
                  <Building2 className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
                </div>
                <span className="text-xs font-bold text-cyan-600 dark:text-cyan-400">وجهة التحويل</span>
              </div>
              <p className="text-[11px] text-muted-foreground mb-3">يرجى التحويل إلى أحد الحسابات التالية:</p>
              <div className="space-y-2">
                {adminBankAccounts.map((acc, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setSelectedAdminBank(acc === selectedAdminBank ? null : acc)}
                    className={`w-full flex items-center justify-between p-3 rounded-xl border-2 transition text-left ${
                      selectedAdminBank === acc
                        ? 'border-cyan-400 bg-cyan-500/10'
                        : 'border-border/40 bg-muted/10 hover:border-cyan-500/30'
                    }`}
                  >
                    <div>
                      <p className="text-xs font-bold text-foreground">{acc.bankName}</p>
                      <p className="text-sm font-mono font-bold text-cyan-700 dark:text-cyan-300 mt-0.5">{acc.accountNumber}</p>
                      <p className="text-[11px] text-muted-foreground">{acc.accountName}</p>
                    </div>
                    {selectedAdminBank === acc && <Check className="w-4 h-4 text-cyan-600 dark:text-cyan-400 flex-shrink-0" />}
                  </button>
                ))}
              </div>
            </CyberCard>
          )}

          <CyberCard className="p-4 bg-card border border-border space-y-3">
            {/* Bank Sender Name */}
            <div>
              <label className="text-[11px] font-bold text-muted-foreground block mb-1.5">طريقة الدفع / مصرف المرسل *</label>
              <input type="text" placeholder="اسم المصرف / طريقة التحويل (مثل BCA أو GoPay)"
                value={customBank || bankName} onChange={e => { setCustomBank(e.target.value); setBankName(''); }}
                className="w-full px-3 py-2 text-xs border border-border rounded-lg bg-muted/20 focus:outline-none focus:border-cyan-500/60" />
            </div>

            {/* Account Name */}
            <div>
              <label className="text-[11px] font-bold text-muted-foreground block mb-1.5">اسم المرسل *</label>
              <input type="text" placeholder="الاسم الكامل المطابق للحساب"
                value={accountName} onChange={e => setAccountName(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-border rounded-lg bg-muted/20 focus:outline-none focus:border-cyan-500/60" />
            </div>

            {/* Notes */}
            <div>
              <label className="text-[11px] font-bold text-muted-foreground block mb-1.5">ملاحظات (اختياري)</label>
              <input type="text" placeholder="مثال: تحويل عبر تطبيق مصرف BCA"
                value={paymentNotes} onChange={e => setPaymentNotes(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-border rounded-lg bg-muted/20 focus:outline-none focus:border-cyan-500/60" />
            </div>

            {/* Proof Upload */}
            <div>
              <label className="text-[11px] font-bold text-muted-foreground block mb-1.5">إثبات التحويل *</label>
              <input type="file" ref={fileInputRef} onChange={handleFileSelect} accept="image/*" className="hidden" />
              {proofPreviewUrl ? (
                <div className="relative">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={proofPreviewUrl} alt="إثبات التحويل" className="w-full max-h-48 object-contain rounded-lg border border-border" loading="lazy" />
                  <button onClick={() => { setProofFile(null); if (proofPreviewUrl) URL.revokeObjectURL(proofPreviewUrl); setProofPreviewUrl(null); }}
                    className="absolute top-2 right-2 p-1 bg-red-500/80 rounded-full hover:bg-red-500" aria-label="إغلاق">
                    <X className="w-3 h-3 text-white" />
                  </button>
                </div>
              ) : (
                <button type="button" onClick={() => fileInputRef.current?.click()}
                  className="w-full flex flex-col items-center gap-2 p-6 border-2 border-dashed border-border rounded-xl hover:border-purple-400 hover:bg-primary/10 transition">
                  <Upload className="w-6 h-6 text-primary" />
                  <span className="text-xs text-muted-foreground">اضغط لرفع صورة إثبات التحويل</span>
                  <span className="text-[11px] text-muted-foreground/60">JPG، PNG، WebP (5 MB كحد أقصى)</span>
                </button>
              )}
            </div>

            <CyberButton onClick={handleSubmitManual} disabled={submittingManual} className="w-full" variant="purple">
              {submittingManual ? <><Loader2 className="w-4 h-4 animate-spin" /> جارٍ الإرسال...</> : <><Banknote className="w-4 h-4" /> إرسال إثبات التحويل</>}
            </CyberButton>
            <p className="text-[11px] text-muted-foreground text-center">ستؤكد الإدارة الدفع خلال 24 ساعة</p>
          </CyberCard>
        </div>
      )}

      {/* STEP: Success */}
      {step === 'success' && (
        <CyberCard className="p-6 bg-card border border-success/40 text-center ">
          <div className="w-16 h-16 mx-auto mb-4 rounded-full bg-success/20 border border-success/40 flex items-center justify-center ">
            <CheckCircle className="w-8 h-8 text-success" />
          </div>
          <h3 className="text-base font-bold text-foreground mb-2">تم إرسال الدفع!</h3>
          <p className="text-xs text-muted-foreground mb-1">
            {createdInvoice ? `الفاتورة ${createdInvoice.invoiceNumber}` : 'فاتورة التجديد'} قيد المعالجة.
          </p>
          <p className="text-[11px] text-muted-foreground mb-4">
            سيُجدد اشتراكك بعد تأكيد الدفع.
          </p>
          <div className="space-y-2">
            <CyberButton onClick={() => router.push('/customer/history')} className="w-full" variant="cyan" size="sm">
              <Clock className="w-3.5 h-3.5" /> عرض سجل المدفوعات
            </CyberButton>
            <CyberButton onClick={() => router.push('/customer')} className="w-full" variant="ghost" size="sm">
              العودة إلى الرئيسية
            </CyberButton>
          </div>
        </CyberCard>
      )}
    </div>
  );
}
