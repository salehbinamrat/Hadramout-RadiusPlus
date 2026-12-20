'use client';
import { showSuccess, showError, showConfirm } from '@/lib/sweetalert';
import { useTranslation } from '@/hooks/useTranslation';
import { apiAgent, ApiError } from '@/lib/api';
import { priceGapNotice, type HistoricalGaps } from '@/lib/agent-report-prices';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import {
  TrendingUp,
  Calendar,
  Ticket,
  Zap,
  Check,
  X as CloseIcon,
  Wallet,
  Plus,
  RefreshCcw,
  Copy,
} from 'lucide-react';
import { StatCard } from '@/components/ao';
import { NumberInput } from '@/components/ui/number-input';

interface AgentData {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  balance: number;
  minBalance: number;
  lastLogin?: string | null;
  voucherStock?: number;
}
interface AgentPeriod extends HistoricalGaps {
  count: number;
  income: number;
  total: number;
  unestablishedCount: number;
}

interface DashboardStats {
  today: AgentPeriod & {
    incompleteVouchers?: Array<{
      id: string;
      code: string;
      sellingPrice: number | null;
      resellerFee: number | null;
      missingCost: boolean;
    }>;
  };
  currentMonth: AgentPeriod;
  allTime: AgentPeriod;
  waiting: number;
  used: number;
}

interface Deposit {
  id: string;
  amount: number;
  status: string;
  paymentGateway: string | null;
  paymentUrl: string | null;
  paidAt: string | null;
  expiredAt: string | null;
  createdAt: string;
}

interface Profile {
  id: string;
  name: string;
  costPrice: number;
  resellerFee: number;
  sellingPrice: number;
  downloadSpeed: number;
  uploadSpeed: number;
  validityValue: number;
  validityUnit: string;
}

interface VoucherQuote {
  accrualPoint?: 'SALE'|'ACTIVATION'|'ASSIGNMENT';
  commissionBps?:number;
  allocation?:{own:number};
  id: string;
  agentId: string;
  routerId: string;
  profileId: string;
  profileName: string;
  version: string;
  quantity: number;
  sellingPrice: number;
  costPrice: number;
  margin: number;
  resellerFee: number;
  totalCost: number;
  balance: number;
  minBalance: number;
  remaining: number;
  deficit: number;
  eligible: boolean;
}

interface Voucher {
  id: string;
  code: string;
  batchCode: string;
  status: string;
  profileName: string;
  sellingPrice: number | null;
  resellerFee: number | null;
  routerName: string | null;
  firstLoginAt: string | null;
  expiresAt: string | null;
  createdAt: string;
}

interface AdminBankAccount {
  bankName: string;
  accountNumber: string;
  accountName: string;
}

export default function AgentDashboardPage() {
  const router = useRouter();
  const { t } = useTranslation();
  const [loading, setLoading] = useState(true);
  const [agent, setAgent] = useState<AgentData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [vouchers, setVouchers] = useState<Voucher[]>([]);
  const [_deposits, setDeposits] = useState<Deposit[]>([]);
  const [generating, setGenerating] = useState(false);
  const [selectedProfile, setSelectedProfile] = useState<string>('');
  const [quantity, setQuantity] = useState(1);
  const [generatedVouchers, setGeneratedVouchers] = useState<Voucher[]>([]);
  const [receipt, setReceipt] = useState<{batchCode: string; cost: number; newBalance: number; replayed: boolean} | null>(null);
  const [showVouchersModal, setShowVouchersModal] = useState(false);
  const [codeLength, setCodeLength] = useState(6);
  const [codeType, setCodeType] = useState('alpha-upper');
  const [voucherPrefix, setVoucherPrefix] = useState('');

  const [offer, setOffer] = useState<VoucherQuote | null>(null);
  const [quoteError, setQuoteError] = useState('');
  const [quoteRevision, setQuoteRevision] = useState(0);
  const quote = offer?.profileId === selectedProfile && offer.quantity === quantity && offer.agentId === agent?.id
    ? offer : null;

  function refreshQuote() {
    setOffer(null);
    setQuoteRevision(previous => previous + 1);
  }

  useEffect(() => {
    setOffer(null);
    setQuoteError('');
    if (!selectedProfile || !agent?.id) return;
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 500) {
      setQuoteError('اختر عددًا صحيحًا من 1 إلى 500 كرت.');
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const params = new URLSearchParams({ profileId: selectedProfile, quantity: String(quantity) });
      try {
        const { quote: current } = await apiAgent<{ quote: VoucherQuote }>(
          `/api/agent/generate-voucher?${params}`,
          { signal: controller.signal, cache: 'no-store' },
        );
        if (controller.signal.aborted) return;
        if (!current?.id || !current.routerId || !current.version || !current.profileName ||
            current.agentId !== agent.id || current.quantity !== quantity || current.profileId !== selectedProfile ||
            typeof current.eligible !== 'boolean' || ![current.sellingPrice, current.costPrice, current.margin,
              current.resellerFee, current.totalCost, current.balance, current.minBalance, current.remaining,
              current.deficit].every(Number.isSafeInteger)) {
          throw new Error('لم يصل عرض السعر المطلوب.');
        }
        setOffer(current);
      } catch (error) {
        if (!controller.signal.aborted) setQuoteError(error instanceof ApiError ? error.message : 'تعذر تحميل عرض السعر.');
      }
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [selectedProfile, quantity, agent?.id, quoteRevision]);

  // Deposit functionality
  const [showDepositModal, setShowDepositModal] = useState(false);
  const [depositAmount, setDepositAmount] = useState('');
  const [depositGateway, setDepositGateway] = useState('');
  const [depositPaymentMethod, setDepositPaymentMethod] = useState('');
  const [creatingDeposit, setCreatingDeposit] = useState(false);
  const [paymentGateways, setPaymentGateways] = useState<{ provider: string; name: string }[]>([]);
  const [paymentMethods, setPaymentMethods] = useState<{ code: string; name: string; totalFee?: number; iconUrl?: string }[]>([]);
  const [loadingMethods, setLoadingMethods] = useState(false);
  const [depositMode, setDepositMode] = useState<'gateway' | 'manual'>('gateway');
  const [manualDepositNote, setManualDepositNote] = useState('');
  const [creatingManualDeposit, setCreatingManualDeposit] = useState(false);
  const [adminBankAccounts, setAdminBankAccounts] = useState<AdminBankAccount[]>([]);
  const [selectedAdminBankKey, setSelectedAdminBankKey] = useState('');
  const [senderAccountName, setSenderAccountName] = useState('');
  const [senderAccountNumber, setSenderAccountNumber] = useState('');
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [proofPreviewUrl, setProofPreviewUrl] = useState<string | null>(null);
  const [uploadingProof, setUploadingProof] = useState(false);

  // WhatsApp functionality
  const [selectedVouchers, setSelectedVouchers] = useState<string[]>([]);
  const [_showWhatsAppDialog, setShowWhatsAppDialog] = useState(false);
  const [whatsappPhone, setWhatsappPhone] = useState('');
  const [_sendingWhatsApp, setSendingWhatsApp] = useState(false);

  // Filter & Pagination
  const [filterStatus, setFilterStatus] = useState('');
  const [filterProfile, setFilterProfile] = useState('');
  const [searchCode, setSearchCode] = useState('');
  const [_currentPage, setCurrentPage] = useState(1);
  const [_pagination, setPagination] = useState({ page: 1, limit: 20, total: 0, totalPages: 0 });

  useEffect(() => {
    const agentDataStr = localStorage.getItem('agentData');
    if (!agentDataStr) {
      router.push('/agent');
      return;
    }

    const agentData = JSON.parse(agentDataStr);
    setAgent(agentData);
    loadDashboard();
    loadAdminBankAccounts();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  // Auto-load payment methods when modal is open and both gateway + amount are valid
  useEffect(() => {
    if (showDepositModal && depositMode === 'gateway' && depositGateway) {
      const parsed = parseInt(depositAmount);
      if (!isNaN(parsed) && parsed >= 10000) {
        loadPaymentMethods(depositGateway, parsed);
      } else {
        setPaymentMethods([]);
        setDepositPaymentMethod('');
      }
    }
  }, [showDepositModal, depositMode, depositGateway, depositAmount]);

  const loadAdminBankAccounts = async () => {
    try {
      const res = await fetch('/api/company/info');
      const data = await res.json();
      const accounts = (data?.data?.bankAccounts || []) as AdminBankAccount[];
      setAdminBankAccounts(accounts);
      if (accounts.length > 0) {
        const firstKey = `${accounts[0].bankName}|${accounts[0].accountNumber}|${accounts[0].accountName}`;
        setSelectedAdminBankKey(firstKey);
      }
    } catch {
      setAdminBankAccounts([]);
    }
  };

  const loadDashboard = async (page = 1, status = '', profileId = '', search = '') => {
    try {
      setLoadError(null);
      const token = localStorage.getItem('agentToken');
      if (!token) { router.push('/agent'); return; }
      const params = new URLSearchParams({
        page: page.toString(),
        limit: '20',
      });
      if (status) params.append('status', status);
      if (profileId) params.append('profileId', profileId);
      if (search) params.append('search', search);

      const data = await apiAgent<{
        agent: AgentData;
        stats: typeof stats;
        profiles: Profile[];
        vouchers: Voucher[];
        deposits: Deposit[];
        paymentGateways: { provider: string; name: string }[];
        pagination: typeof _pagination;
      }>(`/api/agent/dashboard?${params.toString()}`);

      setAgent(data.agent);
      setStats(data.stats ?? null);
      setProfiles(data.profiles || []);
      setVouchers(data.vouchers || []);
      setDeposits(data.deposits || []);
      setPaymentGateways(data.paymentGateways || []);
      setPagination(data.pagination || { page: 1, limit: 20, total: 0, totalPages: 0 });
      if (data.paymentGateways && data.paymentGateways.length > 0) {
        setDepositGateway(data.paymentGateways[0].provider);
      }
      setSelectedProfile(current => data.profiles?.some(p => p.id === current) ? current : data.profiles?.[0]?.id || '');
    } catch (error) {
      console.error('Load dashboard error:', error);
      setLoadError(error instanceof Error ? error.message : 'تعذر تحميل لوحة التحكم');
    } finally {
      setLoading(false);
    }
  };

  const _handleFilter = () => {
    setCurrentPage(1);
    loadDashboard(1, filterStatus, filterProfile, searchCode);
  };

  const _handlePageChange = (newPage: number) => {
    setCurrentPage(newPage);
    loadDashboard(newPage, filterStatus, filterProfile, searchCode);
  };

  const _handleClearFilter = () => {
    setFilterStatus('');
    setFilterProfile('');
    setSearchCode('');
    setCurrentPage(1);
    loadDashboard(1, '', '', '');
  };

  const _handleLogout = () => {
    localStorage.removeItem('agentData');
    localStorage.removeItem('agentToken');
    router.push('/agent');
  };

  const _handleSelectVoucher = (voucherId: string) => {
    setSelectedVouchers(prev =>
      prev.includes(voucherId)
        ? prev.filter(id => id !== voucherId)
        : [...prev, voucherId]
    );
  };

  const _handleSelectAll = () => {
    const waitingVouchers = vouchers.filter(v => v.status === 'WAITING').map(v => v.id);
    setSelectedVouchers(waitingVouchers.length === selectedVouchers.length ? [] : waitingVouchers);
  };

  const _handleSendWhatsApp = async () => {
    if (selectedVouchers.length === 0) {
      await showError('اختر الكروت أولًا');
      return;
    }
    setShowWhatsAppDialog(true);
  };

  const _handleWhatsAppSubmit = async () => {
    if (!whatsappPhone) {
      await showError('أدخل رقم واتساب');
      return;
    }

    setSendingWhatsApp(true);
    try {
      const vouchersToSend = vouchers.filter(v => selectedVouchers.includes(v.id));

      const vouchersData = vouchersToSend.map(v => {
        const profile = profiles.find(p => p.name === v.profileName);
        return {
          code: v.code,
          profileName: v.profileName,
          price: profile?.sellingPrice || 0,
          validity: profile ? `${profile.validityValue} ${profile.validityUnit.toLowerCase()}` : '-'
        };
      });

      const data = await apiAgent<{ success: boolean; error?: string }>('/api/hotspot/voucher/send-whatsapp', {
        method: 'POST',
        body: JSON.stringify({
          phone: whatsappPhone,
          vouchers: vouchersData
        })
      });

      if (data.success) {
        await showSuccess(t('agent.portal.whatsappSentSuccess', { phone: whatsappPhone }));
        setShowWhatsAppDialog(false);
        setWhatsappPhone('');
        setSelectedVouchers([]);
      } else {
        await showError(t('common.error') + ': ' + data.error);
      }
    } catch (error) {
      console.error('Send WhatsApp error:', error);
      await showError(t('agent.portal.whatsappSentError'));
    } finally {
      setSendingWhatsApp(false);
    }
  };

  const handleGenerate = async () => {
    if (generating || !agent || !quote?.eligible) return;
    if (voucherPrefix.length >= codeLength) {
      await showError('يجب أن تكون البادئة أقصر من طول الرمز.');
      return;
    }
    setGenerating(true);
    try {
      const confirmed = await showConfirm(
        t('agent.portal.generateVoucherConfirm', {
          quantity: quote.quantity.toString(),
          profile: quote.profileName,
          cost: formatCurrency(quote.totalCost),
          balance: formatCurrency(quote.balance),
          after: formatCurrency(quote.remaining)
        }),
        t('agent.portal.generateVoucherTitle')
      );
      if (!confirmed) return;
      const data = await apiAgent<{ vouchers: Voucher[]; batchCode: string; cost: number; newBalance: number; replayed: boolean }>(
        '/api/agent/generate-voucher', {
          method: 'POST',
          body: JSON.stringify({
            agentId: agent.id, profileId: quote.profileId, quantity: quote.quantity, quote,
            codeLength, codeType, prefix: voucherPrefix,
          }),
        }
      );
      if (data.vouchers?.length !== quote.quantity || !data.batchCode || data.cost !== quote.totalCost || data.newBalance !== quote.remaining) {
        await showError('تعذّر التحقق من الإيصال. راجع كروتك أو أعد المحاولة بنفس العرض.');
        return;
      }
      setReceipt({ batchCode: data.batchCode, cost: data.cost, newBalance: data.newBalance, replayed: data.replayed });
      setGeneratedVouchers(data.vouchers);
      setShowVouchersModal(true);
      if (!data.replayed) setAgent({ ...agent, balance: data.newBalance });
      refreshQuote();
      void loadDashboard();
      await showSuccess(data.replayed ? 'تم استرجاع الدفعة السابقة دون خصم جديد.' : t('agent.portal.vouchersGeneratedSuccess', {
        count: data.vouchers.length.toString(),
        balance: formatCurrency(data.newBalance)
      }));
    } catch (error) {
      if (error instanceof ApiError && [403, 409].includes(error.status)) {
        refreshQuote();
        void loadDashboard();
      }
      await showError(error instanceof ApiError ? error.message : 'تعذّر تأكيد الإصدار. أعد المحاولة بنفس العرض لاسترجاع الدفعة.');
    } finally {
      setGenerating(false);
    }
  };

  const loadPaymentMethods = async (gateway: string, amount: number) => {
    if (!gateway || amount < 10000) {
      setPaymentMethods([]);
      setDepositPaymentMethod('');
      return;
    }
    setLoadingMethods(true);
    try {
      const data = await apiAgent<{
        success: boolean;
        methods?: { code: string; name: string; totalFee?: number; iconUrl?: string }[];
      }>(`/api/agent/deposit/payment-methods?gateway=${gateway}&amount=${amount}`);
      if (data.success) {
        setPaymentMethods(data.methods || []);
        if (data.methods && data.methods.length > 0) {
          setDepositPaymentMethod(data.methods[0].code);
        }
      } else {
        setPaymentMethods([]);
      }
    } catch {
      setPaymentMethods([]);
    } finally {
      setLoadingMethods(false);
    }
  };

  const handleCreateDeposit = async () => {
    if (!agent) return;

    if (paymentGateways.length === 0) {
      await showError(t('agent.portal.paymentGatewayNotConfigured'));
      return;
    }

    const amount = parseInt(depositAmount);
    if (isNaN(amount) || amount < 10000) {
      await showError(t('agent.portal.minimumDeposit'));
      return;
    }

    if (!depositGateway) {
      await showError(t('agent.portal.selectPaymentMethod'));
      return;
    }

    setCreatingDeposit(true);
    try {
      const data = await apiAgent<{
        success: boolean;
        error?: string;
        deposit: { paymentUrl?: string };
      }>('/api/agent/deposit/create', {
        method: 'POST',
        body: JSON.stringify({
          agentId: agent.id,
          amount,
          gateway: depositGateway,
          paymentMethod: depositPaymentMethod || undefined,
        }),
      });

      if (data.success) {
        if (data.deposit.paymentUrl) {
          window.open(data.deposit.paymentUrl, '_blank');
          await showSuccess(t('agent.portal.paymentLinkOpened'));
          setShowDepositModal(false);
          setDepositAmount('');
          setDepositPaymentMethod('');
          setPaymentMethods([]);
          setTimeout(() => loadDashboard(), 3000);
        }
      } else {
        await showError(t('common.error') + ': ' + data.error);
      }
    } catch (error) {
      if (error instanceof ApiError) {
        await showError(t('common.error') + ': ' + error.message);
      } else {
        console.error('Create deposit error:', error);
        await showError(t('agent.portal.depositCreateError'));
      }
    } finally {
      setCreatingDeposit(false);
    }
  };

  const handleCreateManualDepositRequest = async () => {
    if (!agent) return;

    const amount = parseInt(depositAmount);
    if (isNaN(amount) || amount < 10000) {
      await showError(t('agent.portal.minimumDeposit'));
      return;
    }

    if (adminBankAccounts.length === 0 || !selectedAdminBankKey) {
      await showError('حساب الإدارة المصرفي غير متاح. تواصل مع الإدارة لإضافة حساب التحويل.');
      return;
    }

    if (!senderAccountName.trim()) {
      await showError('اسم صاحب حساب المرسل مطلوب');
      return;
    }

    if (!proofFile) {
      await showError('يجب رفع إثبات التحويل');
      return;
    }

    const [targetBankName, targetBankAccountNumber, targetBankAccountName] = selectedAdminBankKey.split('|');

    setCreatingManualDeposit(true);
    try {
      setUploadingProof(true);
      const uploadForm = new FormData();
      uploadForm.append('file', proofFile);
      const uploadData = await apiAgent<{
        success: boolean;
        url?: string;
        error?: string;
      }>('/api/upload/payment-proof', {
        method: 'POST',
        body: uploadForm,
      });
      if (!uploadData.success || !uploadData.url) {
        throw new Error(uploadData.error || 'تعذر رفع إثبات التحويل');
      }
      setUploadingProof(false);

      const data = await apiAgent<{ success: boolean; error?: string }>(
        '/api/agent/deposit/manual-request',
        {
          method: 'POST',
          body: JSON.stringify({
            agentId: agent.id,
            amount,
            targetBankName,
            targetBankAccountNumber,
            targetBankAccountName,
            senderAccountName: senderAccountName.trim(),
            senderAccountNumber: senderAccountNumber.trim() || undefined,
            receiptImage: uploadData.url,
            note: manualDepositNote || undefined,
          }),
        },
      );
      if (!data.success) {
        throw new Error(data.error || 'تعذر إنشاء طلب الإيداع اليدوي');
      }

      await showSuccess('تم إرسال طلب الإيداع اليدوي إلى الإدارة');
      setShowDepositModal(false);
      setDepositAmount('');
      setDepositPaymentMethod('');
      setPaymentMethods([]);
      setManualDepositNote('');
      setSenderAccountName('');
      setSenderAccountNumber('');
      setProofFile(null);
      if (proofPreviewUrl) URL.revokeObjectURL(proofPreviewUrl);
      setProofPreviewUrl(null);
      await loadDashboard();
    } catch (error: unknown) {
      await showError((error instanceof Error ? error.message : String(error)) || 'تعذر إنشاء طلب الإيداع اليدوي');
    } finally {
      setUploadingProof(false);
      setCreatingManualDeposit(false);
    }
  };

  const formatCurrency = (amount: number) => {
    return `${Math.round(Number(amount || 0) || 0).toLocaleString('en-US')} ر.ي`;
  };


  const amountFor = (period: AgentPeriod | undefined, field: 'income' | 'total') => {
    if (!period || !Number.isFinite(period[field])) return 'غير متاح';
    const missing = field === 'income' ? period.missingSalePrices : period.missingFees;
    return period.count > 0 && missing === period.count ? 'غير موثّق' : formatCurrency(period[field]);
  };
  const feeHint = (period?: AgentPeriod) => period?.missingFees ? `عمولات ناقصة (${period.missingFees})` : undefined;
  const today = stats?.today;
  const gaps = today?.incompleteVouchers ?? [];
  const notice = today && (priceGapNotice([today]) ||
    (today.unestablishedCount > 0 ? `بيانات التسعير غير مكتملة في ${today.unestablishedCount} من كروت اليوم.` : ''));

  if (loading) {
    return (
      <div className="min-h-[50vh] flex items-center justify-center">
        <div className="text-center relative z-10">
          <div className="w-10 h-10 border-4 border-cyan-500 border-t-transparent rounded-full animate-spin mx-auto mb-3"></div>
          <p className="text-muted-foreground">{t('agent.portal.loading')}</p>
        </div>
      </div>
    );
  }

  if (!agent) {
    return (
      <div className="min-h-[50vh] flex items-center justify-center p-4">
        <div className="text-center max-w-sm">
          <p className="text-destructive font-medium mb-1">تعذر تحميل لوحة التحكم</p>
          {loadError && <p className="text-xs text-muted-foreground mb-4">{loadError}</p>}
          <button
            onClick={() => loadDashboard()}
            className="px-4 py-2 rounded-xl ao-gradient-primary text-white text-sm font-semibold hover:brightness-110"
          >
            إعادة المحاولة
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="salfanet-workspace p-4 lg:p-6 space-y-5">
      {/* Balance */}
      <section className="ao-hero ao-card p-5 lg:p-6 [&>*]:relative">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-4">
            <span className="ao-gradient-primary flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl text-white shadow-sm">
              <Wallet className="h-6 w-6" />
            </span>
            <div className="min-w-0">
              <p className="text-sm text-muted-foreground">{t('agent.portal.yourBalance')}</p>
              <p className="text-2xl font-bold tabular-nums text-foreground lg:text-3xl">{formatCurrency(quote?.balance ?? agent.balance)}</p>
              {(quote?.minBalance ?? agent.minBalance) > 0 && (
                <p className="mt-0.5 text-xs text-muted-foreground">{t('agent.portal.minBalance')}: {formatCurrency(quote?.minBalance ?? agent.minBalance)}</p>
              )}
            </div>
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => setShowDepositModal(true)}
              className="ao-focus ao-gradient-primary flex h-11 items-center gap-1.5 rounded-xl px-4 text-sm font-semibold text-white shadow-sm transition hover:brightness-110"
            >
              <Plus className="h-4 w-4" />
              {t('agent.portal.deposit')}
            </button>
            <button
              onClick={() => { refreshQuote(); void loadDashboard(); }}
              disabled={generating}
              aria-label="إعادة التحميل"
              className="ao-focus flex h-11 w-11 items-center justify-center rounded-xl border border-border bg-card text-foreground transition-colors hover:border-primary/40 hover:text-primary"
            >
              <RefreshCcw className="h-4 w-4" />
            </button>
          </div>
        </div>
      </section>

      {/* Statistics */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        <StatCard title={t('agent.portal.todaySales')} value={amountFor(today, 'income')}
          hint={today && `عدد الكروت المباعة ${today.count.toLocaleString('en-US')}`} icon={<Zap />} tone="blue" />
        <StatCard title="عمولة اليوم" value={amountFor(today, 'total')} icon={<Wallet />} tone="emerald" />
        <StatCard title={t('agent.portal.commissionThisMonth')} value={amountFor(stats?.currentMonth, 'total')}
          hint={feeHint(stats?.currentMonth)} icon={<TrendingUp />} tone="emerald" />
        <StatCard title={t('agent.portal.totalCommission')} value={amountFor(stats?.allTime, 'total')}
          hint={feeHint(stats?.allTime)} icon={<Calendar />} tone="violet" />
        <StatCard title={t('agent.portal.availableVouchers')} value={stats?.waiting?.toLocaleString('en-US') ?? '—'} icon={<Ticket />} tone="sky" />
        <StatCard title={t('agent.portal.usedVouchers')} value={stats?.used?.toLocaleString('en-US') ?? '—'} icon={<Check />} tone="amber" />
      </div>
      {notice && (
        <section className="ao-card space-y-2 p-4 text-sm">
          <p role="status">مبيعات اليوم بتوقيت عدن. {notice}</p>
          {gaps.length > 0 && (
            <details>
              <summary className="ao-focus cursor-pointer font-medium">
                سجلات اليوم ناقصة التسعير (عرض {gaps.length} من {today?.unestablishedCount})
              </summary>
              <ul className="mt-2 divide-y divide-border">
                {gaps.map(v => (
                  <li key={v.id} className="flex flex-wrap justify-between gap-2 py-2">
                    <bdi dir="ltr" className="break-all font-mono">{v.code}</bdi>
                    <span>ينقص الكرت {[v.sellingPrice == null && 'سعر البيع', v.resellerFee == null && 'العمولة',
                      v.missingCost && 'التكلفة'].filter(Boolean).join('، ')}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}

      {/* Quick Generate */}
      <div className="ao-card p-4 lg:p-5">
          <div className="flex items-center gap-2 mb-4">
            <div className="ao-tone-violet ao-tone-icon h-9 w-9 rounded-xl flex items-center justify-center">
              <Zap className="h-5 w-5" />
            </div>
            <h2 className="text-base font-bold text-foreground">{t('agent.portal.generateVoucher')}</h2>
          </div>

          <fieldset className="min-w-0" disabled={generating}>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-muted-foreground mb-1.5">{t('agent.portal.selectPackage')}</label>
                <select
                  value={selectedProfile}
                  onChange={(e) => setSelectedProfile(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm bg-card border border-border rounded-[10px] text-foreground focus:border-primary focus:ring-4 focus:ring-primary/15 outline-none hover:border-primary/40"
                >
                  {profiles.map((profile) => (
                    <option key={profile.id} value={profile.id} className="bg-card">
                      {profile.name} - {profile.validityValue} {profile.validityUnit}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1.5">{t('agent.portal.quantity')}</label>
                <NumberInput
                  type="number"
                  aria-label="الكمية"
                  min="1"
                  max="500"
                  value={quantity}
                  onChange={(e) => setQuantity(Number(e.target.value))}
                  className="w-full px-3 py-2.5 text-sm bg-card border border-border rounded-[10px] text-foreground focus:border-primary focus:ring-4 focus:ring-primary/15 outline-none hover:border-primary/40"
                />
              </div>
            </div>

            {/* Code Options */}
            <div className="mt-3 grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1.5">{t('agent.portal.codeType')}</label>
                <select
                  value={codeType}
                  onChange={(e) => setCodeType(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm bg-card border border-border rounded-[10px] text-foreground focus:border-primary focus:ring-4 focus:ring-primary/15 outline-none hover:border-primary/40"
                >
                  <option value="alpha-upper" className="bg-card">{t('agent.portal.uppercase')}</option>
                  <option value="alpha-lower" className="bg-card">{t('agent.portal.lowercase')}</option>
                  <option value="alpha-mixed" className="bg-card">أحرف كبيرة وصغيرة</option>
                  <option value="numeric" className="bg-card">{t('agent.portal.numeric')}</option>
                  <option value="alphanumeric-upper" className="bg-card">{t('agent.portal.alphaNum')}</option>
                  <option value="alphanumeric-lower" className="bg-card">أحرف صغيرة وأرقام</option>
                  <option value="alphanumeric-mixed" className="bg-card">أحرف كبيرة وصغيرة وأرقام</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1.5">{t('agent.portal.codeLength')} (4-12)</label>
                <NumberInput
                  type="number"
                  min="4"
                  max="12"
                  value={codeLength}
                  onChange={(e) => setCodeLength(Math.min(12, Math.max(4, parseInt(e.target.value) || 6)))}
                  className="w-full px-3 py-2.5 text-sm bg-card border border-border rounded-[10px] text-foreground focus:border-primary focus:ring-4 focus:ring-primary/15 outline-none hover:border-primary/40"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1.5">{t('agent.portal.voucherPrefix')}</label>
                <input
                  type="text"
                  maxLength={5}
                  value={voucherPrefix}
                  onChange={(e) => setVoucherPrefix(e.target.value)}
                  placeholder="مثل HS-"
                  className="w-full px-3 py-2.5 text-sm bg-card border border-border rounded-[10px] text-foreground focus:border-primary focus:ring-4 focus:ring-primary/15 outline-none placeholder:text-muted-foreground/60 hover:border-primary/40"
                />
              </div>
            </div>

          </fieldset>

          <div aria-live="polite" className="mt-3 p-4 bg-muted rounded-xl border border-border">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-bold text-sm">عرض السعر {quote && `· ${quote.profileName} × ${quote.quantity}`}</h3>
              <button type="button" disabled={generating || !selectedProfile}
                onClick={refreshQuote} className="min-h-11 px-2 text-sm text-primary font-bold">
                تحديث العرض
              </button>
            </div>
            {quote ? (
              <>
                <p className="mb-3 text-sm">
                  {quote.commissionBps!=null && <>نسبة الباقة {quote.commissionBps/100}% · </>}
                  حصتك للكرت {formatCurrency(quote.allocation?.own ?? quote.resellerFee)} · {
                    quote.accrualPoint==='SALE'?'حجز حتى البيع أو أول استخدام':
                    quote.accrualPoint==='ACTIVATION'?'حجز حتى التفعيل':'استحقاق فوري'}
                </p>
                <dl className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
                  {([
                    ['سعر بيع الكرت', quote.sellingPrice], ['تكلفة الكرت', quote.costPrice],
                    ['هامش الكرت', quote.margin], ['إجمالي الخصم', quote.totalCost],
                    ['الرصيد الحالي', quote.balance], ['الحد الأدنى للرصيد', quote.minBalance],
                    ['الرصيد بعد الخصم', quote.remaining], ['عمولة الكرت المسجلة', quote.resellerFee],
                  ] as const).map(([label, amount]) => (
                    <div key={label} className="min-w-0">
                      <dt className="text-xs text-muted-foreground">{label}</dt>
                      <dd className="font-semibold text-foreground break-words">{formatCurrency(amount)}</dd>
                    </div>
                  ))}
                </dl>
                {!quote.eligible && (
                  <div className="mt-3 flex items-center justify-between gap-2 flex-wrap text-sm">
                    <p className="text-destructive">ينقصك {formatCurrency(quote.deficit)} للحفاظ على الحد الأدنى.</p>
                    <button type="button" className="min-h-11 px-3 font-bold text-primary" onClick={() => {
                      setShowDepositModal(true);
                      setDepositAmount(String(Math.ceil(quote.deficit / 10000) * 10000));
                    }}>شحن الرصيد</button>
                  </div>
                )}
              </>
            ) : <p className="text-sm">{quoteError || (selectedProfile ? 'جارٍ حساب التكلفة…' : 'لا توجد باقات متاحة.')}</p>}
          </div>

          <button
            onClick={handleGenerate}
            disabled={generating || !quote?.eligible}
            className="mt-4 w-full flex items-center justify-center px-4 py-3 ao-gradient-primary hover:brightness-110 text-white text-sm font-bold rounded-xl transition disabled:opacity-50 disabled:cursor-not-allowed shadow-md"
          >
            {generating ? (
              <>
                <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin mr-2"></div>
                {t('agent.portal.generating')}...
              </>
            ) : (
              <>
                <Zap className="h-4 w-4 mr-2" />
                {t('agent.portal.generateVoucher')}
              </>
            )}
          </button>
        </div>

      {/* Generated Vouchers Modal */}
      {showVouchersModal && generatedVouchers.length > 0 && (
        <div className="fixed inset-0 bg-slate-950/45 dark:bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="bg-card border border-border rounded-[20px] shadow-lg max-w-md w-full max-h-[80vh] flex flex-col">
            <div className="px-5 py-4 border-b border-border flex items-center justify-between">
              <h2 className="text-base font-bold text-foreground flex items-center gap-2">
                <Zap className="h-5 w-5 text-cyan-600 dark:text-cyan-400" />
                {receipt?.replayed ? 'تم استرجاع الدفعة دون خصم جديد' : t('agent.portal.voucherCreated')}
              </h2>
              <button
                onClick={() => setShowVouchersModal(false)}
                className="p-1.5 hover:bg-accent rounded-lg transition"
              >
                <CloseIcon className="h-4 w-4 text-muted-foreground" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5">
              {receipt && (
                <div className="text-sm mb-3">
                  <p className="break-all">رقم الدفعة <bdi>{receipt.batchCode}</bdi></p>
                  <p>إجمالي الخصم {formatCurrency(receipt.cost)} · الرصيد بعد الإصدار {formatCurrency(receipt.newBalance)}</p>
                </div>
              )}
              <p className="text-xs text-muted-foreground mb-3">{t('agent.portal.copyVoucherCode')}</p>
              <div className="space-y-2">
                {generatedVouchers.map((v) => (
                  <div key={v.id} className="flex items-center justify-between px-4 py-2.5 bg-muted rounded-xl border border-border">
                    <div>
                      <p className="font-mono font-bold text-sm text-foreground">{v.code}</p>
                      <p className="text-[11px] text-muted-foreground/70">{v.profileName}</p>
                    </div>
                    <button
                      onClick={() => {
                        navigator.clipboard.writeText(v.code);
                        showSuccess(t('agent.portal.codeCopied'));
                      }}
                      className="p-2 hover:bg-cyan-50 dark:hover:bg-cyan-500/10 rounded-lg transition"
                      title={t('agent.portal.copy')}
                    >
                      <Copy className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
            <div className="px-5 py-4 border-t border-border flex gap-2 justify-end">
              <button
                onClick={() => {
                  const all = generatedVouchers.map(v => v.code).join('\n');
                  navigator.clipboard.writeText(all);
                  showSuccess(t('agent.portal.codeCopied'));
                }}
                className="px-4 py-2 text-sm font-bold bg-cyan-50 hover:bg-cyan-100 dark:bg-cyan-500/10 dark:hover:bg-cyan-500/20 text-cyan-700 dark:text-cyan-400 border border-cyan-200 dark:border-cyan-500/30 rounded-xl transition"
              >
                <Copy className="h-4 w-4 inline mr-1" />
                {t('agent.portal.copy')} {t('agent.portal.total').toLowerCase()}
              </button>
              <button
                onClick={() => setShowVouchersModal(false)}
                className="px-4 py-2 text-sm font-bold bg-primary text-white rounded-xl transition"
              >
                {t('agent.portal.cancel')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Deposit Modal */}
      {showDepositModal && (
        <div className="fixed inset-0 bg-slate-950/45 dark:bg-black/60 backdrop-blur-sm flex items-start sm:items-center justify-center p-3 sm:p-4 z-50 overflow-y-auto overscroll-contain">
          <div className="bg-card border border-border rounded-[20px] shadow-lg w-full max-w-sm sm:max-w-lg max-h-[92vh] flex flex-col">
            <div className="px-4 sm:px-5 py-4 border-b border-border shrink-0">
              <h2 className="text-base font-bold text-foreground flex items-center gap-2">
                <Wallet className="h-5 w-5 text-violet-600 dark:text-primary" />
                {t('agent.portal.topUpBalance')}
              </h2>
            </div>

            <div className="p-4 sm:p-5 space-y-4 overflow-y-auto min-h-0">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setDepositMode('gateway')}
                  className={`px-3 py-2 text-xs font-semibold rounded-lg border transition ${
                    depositMode === 'gateway'
                      ? 'bg-cyan-50 border-cyan-500 text-cyan-700 dark:bg-cyan-500/20 dark:border-cyan-400 dark:text-cyan-300'
                      : 'bg-muted border-border text-muted-foreground hover:bg-accent'
                  }`}
                >
                  الدفع التلقائي
                </button>
                <button
                  type="button"
                  onClick={() => setDepositMode('manual')}
                  className={`px-3 py-2 text-xs font-semibold rounded-lg border transition ${
                    depositMode === 'manual'
                      ? 'bg-cyan-50 border-cyan-500 text-cyan-700 dark:bg-cyan-500/20 dark:border-cyan-400 dark:text-cyan-300'
                      : 'bg-muted border-border text-muted-foreground hover:bg-accent'
                  }`}
                >
                  طلب يدوي
                </button>
              </div>

              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1.5">{t('agent.portal.depositAmount')}</label>
                <NumberInput
                  type="number"
                  placeholder={t('agent.portal.minimumDeposit')}
                  value={depositAmount}
                  onChange={(e) => {
                    setDepositAmount(e.target.value);
                    const parsed = parseInt(e.target.value);
                    if (depositMode === 'gateway' && depositGateway && !isNaN(parsed) && parsed >= 10000) {
                      loadPaymentMethods(depositGateway, parsed);
                    }
                  }}
                  className="w-full px-3 py-2.5 text-sm bg-card border border-border rounded-[10px] text-foreground focus:border-primary focus:ring-4 focus:ring-primary/15 outline-none hover:border-primary/40"
                  min="10000"
                  step="10000"
                />
              </div>

              {depositMode === 'gateway' ? (
                <>
                  <div>
                    <label className="block text-xs font-medium text-muted-foreground mb-1.5">{t('agent.portal.paymentMethod')}</label>
                    {paymentGateways.length > 0 ? (
                      <select
                        value={depositGateway}
                        onChange={(e) => {
                          setDepositGateway(e.target.value);
                          const parsed = parseInt(depositAmount);
                          if (!isNaN(parsed) && parsed >= 10000) {
                            loadPaymentMethods(e.target.value, parsed);
                          } else {
                            setPaymentMethods([]);
                            setDepositPaymentMethod('');
                          }
                        }}
                        className="w-full px-3 py-2.5 text-sm bg-card border border-border rounded-[10px] text-foreground focus:border-primary focus:ring-4 focus:ring-primary/15 outline-none hover:border-primary/40"
                      >
                        {paymentGateways.map((gw) => (
                          <option key={gw.provider} value={gw.provider} className="bg-card">{gw.name}</option>
                        ))}
                      </select>
                    ) : (
                      <div className="text-sm text-red-600 dark:text-red-400 p-3 bg-red-50 dark:bg-red-900/20 rounded-xl border border-red-200 dark:border-red-700/30">
                        {t('agent.portal.noPaymentGateway')}
                      </div>
                    )}
                  </div>

                  {/* Payment method selection - only shown after amount + gateway selected */}
                  {depositGateway && parseInt(depositAmount) >= 10000 && (
                    <div>
                      <label className="block text-xs font-medium text-muted-foreground mb-2">
                        اختر قناة الدفع
                      </label>
                      {loadingMethods ? (
                        <div className="flex items-center gap-2 p-3 text-sm text-muted-foreground">
                          <div className="w-4 h-4 border border-border border-t-cyan-500 dark:border-t-cyan-400 rounded-full animate-spin"></div>
                          جارٍ تحميل طرق الدفع...
                        </div>
                      ) : paymentMethods.length === 0 ? (
                        <div className="flex items-center justify-between p-3 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-700/30 rounded-xl">
                          <p className="text-xs text-red-600 dark:text-red-400">تعذر تحميل طرق الدفع</p>
                          <button
                            onClick={() => loadPaymentMethods(depositGateway, parseInt(depositAmount))}
                            className="text-xs text-cyan-600 dark:text-cyan-400 hover:underline ml-2 flex-shrink-0"
                            type="button"
                          >
                            إعادة المحاولة
                          </button>
                        </div>
                      ) : paymentMethods.length === 1 && (paymentMethods[0].code === 'snap' || paymentMethods[0].code === 'invoice') ? (
                        <div className="p-3 bg-cyan-50 dark:bg-cyan-900/20 rounded-xl border border-cyan-200 dark:border-cyan-700/30 text-sm text-cyan-700 dark:text-cyan-400">
                          {paymentMethods[0].name}
                        </div>
                      ) : (
                        <div className="grid gap-2 max-h-56 overflow-y-auto pr-1">
                          {paymentMethods.map((method) => (
                            <label
                              key={method.code}
                              className={`flex items-center gap-3 p-3 rounded-xl border-2 cursor-pointer transition ${
                                depositPaymentMethod === method.code
                                  ? 'border-cyan-500 dark:border-cyan-400 bg-cyan-50 dark:bg-cyan-500/10'
                                  : 'border-border bg-card hover:bg-accent'
                              }`}
                            >
                              <input
                                type="radio"
                                name="paymentMethod"
                                value={method.code}
                                checked={depositPaymentMethod === method.code}
                                onChange={() => setDepositPaymentMethod(method.code)}
                                className="sr-only"
                              />
                              {method.iconUrl && (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img src={method.iconUrl} alt={method.name} className="w-8 h-8 object-contain rounded" loading="lazy" />
                              )}
                              <div className="flex-1 min-w-0">
                                <p className="text-sm font-medium text-foreground truncate">{method.name}</p>
                                {method.totalFee !== undefined && method.totalFee > 0 && (
                                  <p className="text-xs text-muted-foreground">
                                    الرسوم: {`${Math.round(Number(method.totalFee) || 0).toLocaleString('en-US')} ر.ي`}
                                  </p>
                                )}
                              </div>
                              {depositPaymentMethod === method.code && (
                                <div className="w-4 h-4 rounded-full bg-cyan-500 dark:bg-cyan-400 flex-shrink-0" />
                              )}
                            </label>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-muted-foreground mb-1.5">حساب الإدارة المستلم</label>
                    {adminBankAccounts.length > 0 ? (
                      <select
                        value={selectedAdminBankKey}
                        onChange={(e) => setSelectedAdminBankKey(e.target.value)}
                        className="w-full px-3 py-2.5 text-sm bg-card border border-border rounded-[10px] text-foreground focus:border-primary focus:ring-4 focus:ring-primary/15 outline-none hover:border-primary/40"
                      >
                        {adminBankAccounts.map((account) => {
                          const key = `${account.bankName}|${account.accountNumber}|${account.accountName}`;
                          return (
                            <option key={key} value={key} className="bg-card">
                              {account.bankName} - {account.accountNumber} (باسم {account.accountName})
                            </option>
                          );
                        })}
                      </select>
                    ) : (
                      <div className="text-sm text-red-600 dark:text-red-400 p-3 bg-red-50 dark:bg-red-900/20 rounded-xl border border-red-200 dark:border-red-700/30">
                        لا يوجد حساب للإدارة متاح للتحويل اليدوي.
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-muted-foreground mb-1.5">اسم صاحب حساب المرسل</label>
                    <input
                      type="text"
                      value={senderAccountName}
                      onChange={(e) => setSenderAccountName(e.target.value)}
                      placeholder="اسم صاحب حساب المرسل"
                      className="w-full px-3 py-2.5 text-sm bg-card border border-border rounded-[10px] text-foreground focus:border-primary focus:ring-4 focus:ring-primary/15 outline-none hover:border-primary/40"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-muted-foreground mb-1.5">رقم حساب المرسل (اختياري)</label>
                    <input
                      type="text"
                      value={senderAccountNumber}
                      onChange={(e) => setSenderAccountNumber(e.target.value)}
                      placeholder="رقم الحساب"
                      className="w-full px-3 py-2.5 text-sm bg-card border border-border rounded-[10px] text-foreground focus:border-primary focus:ring-4 focus:ring-primary/15 outline-none hover:border-primary/40"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-muted-foreground mb-1.5">رفع إثبات التحويل</label>
                    <input
                      type="file"
                      accept="image/jpeg,image/jpg,image/png,image/webp"
                      onChange={(e) => {
                        const file = e.target.files?.[0] || null;
                        if (proofPreviewUrl) URL.revokeObjectURL(proofPreviewUrl);
                        setProofFile(file);
                        setProofPreviewUrl(file ? URL.createObjectURL(file) : null);
                      }}
                      className="w-full px-3 py-2 text-xs bg-input border border-dashed border-border rounded-xl text-muted-foreground"
                    />
                    {proofPreviewUrl && (
                      <div className="mt-2 rounded-lg overflow-hidden border border-border">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={proofPreviewUrl} alt="إثبات التحويل" className="w-full max-h-48 object-contain bg-muted" loading="lazy" />
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-muted-foreground mb-1.5">ملاحظات (اختياري)</label>
                    <textarea
                      value={manualDepositNote}
                      onChange={(e) => setManualDepositNote(e.target.value)}
                      placeholder="مثال: تحويل عبر التطبيق المصرفي"
                      rows={3}
                      className="w-full px-3 py-2.5 text-sm bg-card border border-border rounded-[10px] text-foreground focus:border-primary focus:ring-4 focus:ring-primary/15 outline-none hover:border-primary/40"
                    />
                    <p className="text-[11px] text-muted-foreground mt-1">
                      سيُرسل الطلب إلى الإدارة للتحقق اليدوي.
                    </p>
                  </div>
                </div>
              )}

              {depositAmount && parseInt(depositAmount) >= 10000 && (
                <div className="bg-muted p-4 rounded-xl border border-border">
                  <p className="text-sm text-foreground">
                    {t('agent.portal.totalAmount')}: <span className="font-bold text-cyan-700 dark:text-cyan-400">{formatCurrency(parseInt(depositAmount))}</span>
                  </p>
                  {depositPaymentMethod && paymentMethods.find(m => m.code === depositPaymentMethod)?.totalFee ? (
                    <p className="text-xs text-muted-foreground mt-1">
                      إجمالي الدفع: <span className="font-bold text-emerald-600 dark:text-emerald-400">
                        {formatCurrency(parseInt(depositAmount) + (paymentMethods.find(m => m.code === depositPaymentMethod)?.totalFee ?? 0))}
                      </span>
                    </p>
                  ) : null}
                </div>
              )}
            </div>

            <div className="px-4 sm:px-5 py-4 border-t border-border flex flex-col-reverse sm:flex-row gap-2 justify-end shrink-0">
              <button
                onClick={() => {
                  setShowDepositModal(false);
                  setDepositAmount('');
                  setPaymentMethods([]);
                  setDepositPaymentMethod('');
                  setManualDepositNote('');
                  setSenderAccountName('');
                  setSenderAccountNumber('');
                  setProofFile(null);
                  if (proofPreviewUrl) URL.revokeObjectURL(proofPreviewUrl);
                  setProofPreviewUrl(null);
                  setDepositMode('gateway');
                }}
                className="px-4 py-2 text-sm text-muted-foreground hover:bg-accent rounded-xl transition w-full sm:w-auto border border-border"
                disabled={creatingDeposit || creatingManualDeposit || uploadingProof}
              >
                {t('agent.portal.cancel')}
              </button>
              <button
                onClick={depositMode === 'manual' ? handleCreateManualDepositRequest : handleCreateDeposit}
                disabled={
                  creatingDeposit ||
                  creatingManualDeposit ||
                  uploadingProof ||
                  !depositAmount ||
                  parseInt(depositAmount) < 10000 ||
                  (depositMode === 'gateway' && paymentGateways.length === 0) ||
                  (depositMode === 'manual' && adminBankAccounts.length === 0)
                }
                className="px-4 py-2 text-sm font-bold ao-gradient-primary hover:brightness-110 text-white rounded-xl transition disabled:opacity-50 disabled:cursor-not-allowed w-full sm:w-auto"
              >
                {creatingDeposit || creatingManualDeposit || uploadingProof ? (
                  <><div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin inline-block mr-2"></div>{t('agent.portal.processing')}...</>
                ) : (
                  depositMode === 'manual' ? 'إرسال الطلب' : t('agent.portal.payNow')
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

