'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Receipt, CheckCircle, Clock, AlertCircle, Loader2,
  RefreshCw, CreditCard, ExternalLink,
  Banknote, ShieldCheck, CalendarClock, Printer, FileText, Check,
  XCircle, Hourglass, CircleDollarSign,
} from 'lucide-react';
import { Pagination } from '@/components/Pagination';
import { CyberCard, CyberButton, SimpleModal, ModalHeader, ModalTitle, ModalDescription, ModalBody, ModalFooter, ModalButton } from '@/components/cyberpunk';
import { useToast } from '@/components/cyberpunk/CyberToast';
import { formatWIB } from '@/lib/timezone';
import { printInvoiceStandard, printInvoiceThermal } from '@/lib/invoice-print';
import { apiCustomer, ApiError } from '@/lib/api';
import { canPayOnline, canSubmitProof, isOpenInvoice, withOldestFirst, type InvoiceActions } from '@/lib/customer-invoice';

export const dynamic = 'force-dynamic';

// --- Types -------------------------------------------------------------------
interface Invoice extends InvoiceActions {
  id: string;
  invoiceNumber: string;
  amount: number;
  status: string;
  dueDate: string;
  paidAt: string | null;
  paymentToken: string | null;
  paymentLink: string | null;
  createdAt: string;
  invoiceType: string;
  profileName: string | null;
  paymentSource: string | null;
  manualPaymentBank: string | null;
}

interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

// --- Config ------------------------------------------------------------------
const INVOICE_TYPE_LABEL: Record<string, string> = {
  MONTHLY: 'شهرية', RENEWAL: 'تجديد', ADDON: 'إضافية',
  TOPUP: 'شحن الرصيد', INSTALLATION: 'تركيب',
};

type StatusFilter = 'all' | 'unpaid' | 'paid' | 'overdue';

const STATUS_TABS: { key: StatusFilter; label: string; icon: React.ElementType }[] = [
  { key: 'all',     label: 'الكل',        icon: Receipt },
  { key: 'unpaid',  label: 'غير مسددة',  icon: Clock },
  { key: 'overdue', label: 'متأخرة عن الاستحقاق',  icon: AlertCircle },
  { key: 'paid',    label: 'مسددة',        icon: CheckCircle },
];

const getStatusBadge = (inv: Invoice) => {
  if (inv.status === 'CANCELLED') return { label: 'ملغاة', Icon: XCircle, cls: 'bg-slate-500/10 text-slate-500 border-slate-500/30' };
  if (inv.status === 'PAID')    return { label: 'مسددة',       Icon: CheckCircle,    cls: 'bg-green-500/20 text-green-600 dark:text-green-400 border-green-500/30' };
  if (inv.status === 'OVERDUE') return { label: 'متأخرة عن الاستحقاق', Icon: AlertCircle,    cls: 'bg-red-500/20 text-red-600 dark:text-red-400 border-red-500/30' };
  if (inv.manualPaymentStatus === 'pending')  return { label: 'بانتظار التأكيد', Icon: Hourglass, cls: 'bg-yellow-500/20 text-yellow-600 dark:text-yellow-400 border-yellow-500/30' };
  if (inv.manualPaymentStatus === 'rejected') return { label: 'مرفوضة',            Icon: XCircle,   cls: 'bg-red-500/20 text-red-600 dark:text-red-400 border-red-500/30' };
  return { label: 'غير مسددة', Icon: CircleDollarSign, cls: 'bg-orange-500/20 text-orange-600 dark:text-orange-400 border-orange-500/30' };
};

const getPaymentSourceBadge = (src: string | null) => {
  switch (src) {
    case 'cash': return { label: 'سداد نقدي', Icon: Banknote, cls: 'text-primary' };
    case 'wallet': return { label: 'رصيد المحفظة', Icon: Banknote, cls: 'text-primary' };
    case 'collector_cash': return { label: 'نقدًا عبر المحصّل', Icon: Banknote, cls: 'text-primary' };
    case 'collector_transfer': return { label: 'تحويل عبر المحصّل', Icon: Banknote, cls: 'text-primary' };
    case 'gateway': return { label: 'بوابة الدفع',    Icon: CreditCard,   cls: 'text-cyan-600 dark:text-cyan-400' };
    case 'manual':  return { label: 'تحويل مصرفي',      Icon: Banknote,     cls: 'text-primary' };
    case 'admin':   return { label: 'أكدتها الإدارة', Icon: ShieldCheck,  cls: 'text-green-600 dark:text-green-400' };
    default: return null;
  }
};

// --- Component ---------------------------------------------------------------
export default function CustomerInvoicesPage() {
  return <Suspense fallback={<p>جارٍ تحميل الفواتير…</p>}><CustomerInvoices /></Suspense>;
}

function CustomerInvoices() {
  const selectedId = useSearchParams().get('invoiceId');
  const router = useRouter();
  const { addToast } = useToast();

  const [invoices, setInvoices]     = useState<Invoice[]>([]);
  const [oldestId, setOldestId] = useState<string | null>(null);
  const fetchVersion = useRef(0);
  const [pagination, setPagination] = useState<Pagination>({ page: 1, limit: 10, total: 0, totalPages: 1 });
  const [loading, setLoading]       = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [paying, setPaying]         = useState<string | null>(null);
  const [manualPayModal, setManualPayModal] = useState<{id: string; invoiceNumber: string; amount: number} | null>(null);
  const [printDialogInvoice, setPrintDialogInvoice] = useState<Invoice | null>(null);
  const [manualForm, setManualForm] = useState({ bankName: '', accountName: '', notes: '', file: null as File | null });
  const [submittingManual, setSubmittingManual] = useState(false);
  const [adminBankAccounts, setAdminBankAccounts] = useState<{bankName: string; accountNumber: string; accountName: string}[]>([]);
  const [selectedAdminBank, setSelectedAdminBank] = useState<{bankName: string; accountNumber: string; accountName: string} | null>(null);

  const pollRef         = useRef<NodeJS.Timeout | null>(null);
  const prevPendingIds  = useRef<Set<string>>(new Set());
  const currentPage     = useRef(1);

  const toast = (type: 'success' | 'error' | 'info', title: string, desc?: string) =>
    addToast({ type, title, description: desc, duration: type === 'error' ? 8000 : 5000 });

  const fetchInvoices = useCallback(async (page: number, filter: StatusFilter, silent = false) => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('customer_token') : null;
    if (!token) { router.push('/customer/login'); return; }

    const version = ++fetchVersion.current;
    if (!silent) setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), limit: '10' });
      if (selectedId !== null) params.set('invoiceId', selectedId);
      else if (filter !== 'all') params.set('status', filter);

      const data = await apiCustomer<{ success: boolean; error?: string; data: { invoices: Invoice[]; oldestOpenInvoice?: Invoice | null; pagination: Pagination } }>(`/api/customer/invoices?${params}`);

      if (version !== fetchVersion.current) return;
      if (!data.success) {
        if (!silent) toast('error', 'فشل', data.error || 'تعذر تحميل الفواتير');
        return;
      }

      const oldest = selectedId === null && page === 1 && (filter === 'all' || filter === 'unpaid')
        ? data.data.oldestOpenInvoice : null;
      setOldestId(oldest?.id ?? null);
      const newInvoices = selectedId !== null
        ? data.data.invoices.filter(inv => inv.id === selectedId)
        : withOldestFirst(data.data.invoices, oldest);
      setPagination(data.data.pagination);

      const pendingNow = new Set(newInvoices.filter(i => i.manualPaymentStatus === 'pending').map(i => i.id));
      if (silent) {
        prevPendingIds.current.forEach(id => {
          if (!pendingNow.has(id)) {
            const inv = newInvoices.find(i => i.id === id);
            if (inv?.status === 'PAID') {
              toast('success', 'تم تأكيد الدفع!', `تم سداد الفاتورة ${inv.invoiceNumber}`);
            } else if (inv?.manualPaymentStatus === 'rejected') {
              toast('error', 'رُفض الدفع', `رفضت الإدارة دفع الفاتورة ${inv?.invoiceNumber}`);
            }
          }
        });
      }
      prevPendingIds.current = pendingNow;
      setInvoices(newInvoices);
    } catch {
      if (!silent) toast('error', 'خطأ', 'حدث خطأ. يرجى المحاولة مجددًا.');
    } finally {
      if (version === fetchVersion.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router, selectedId]);

  useEffect(() => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('customer_token') : null;
    if (!token) { router.push('/customer/login'); return; }
    currentPage.current = 1;
    setInvoices([]);
    setManualPayModal(null);
    fetchInvoices(1, statusFilter);
    fetch('/api/company/info')
      .then(r => r.json())
      .then(d => { if (d.success && Array.isArray(d.data?.bankAccounts)) setAdminBankAccounts(d.data.bankAccounts); })
      .catch(() => {});
  }, [statusFilter, fetchInvoices, router]);

  // Auto-poll every 15s when pending manual payments exist (real-time payment tracking)
  useEffect(() => {
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = setInterval(() => {
      fetchInvoices(currentPage.current, statusFilter, true);
    }, 15_000);
    return () => { if (pollRef.current) clearInterval(pollRef.current); };
  }, [statusFilter, fetchInvoices]);

  // Global refresh event from notification system
  useEffect(() => {
    const onRefresh = () => fetchInvoices(currentPage.current, statusFilter, true);
    window.addEventListener('customer-data-refresh', onRefresh);
    return () => window.removeEventListener('customer-data-refresh', onRefresh);
  }, [statusFilter, fetchInvoices]);

  const handlePayInvoice = async (inv: Invoice) => {
    // Skip localhost links (created before baseUrl was configured)
    if (inv.paymentLink && !inv.paymentLink.includes('localhost')) { window.open(inv.paymentLink, '_blank'); return; }
    setPaying(inv.id);
    try {
      // The local checkout lets the subscriber choose the gateway. Asking
      // regenerate-payment without a gateway used to reject overdue bills.
      const data = await apiCustomer<{ paymentToken?: string; error?: string; invoice?: {amount: number} }>(
        '/api/customer/invoices/payment?invoiceId=' + encodeURIComponent(inv.id),
      );
      if (data.paymentToken && data.invoice?.amount === inv.amount) {
        router.push('/pay/' + encodeURIComponent(data.paymentToken));
      } else {
        toast('error', 'تعذر إعداد الدفع', data.error || 'حدّث الفاتورة للتحقق من المبلغ والحالة.');
      }
    } catch (error) {
      if (error instanceof ApiError) toast('error', 'فشل', error.message);
      else toast('error', 'خطأ', 'حدث خطأ');
    } finally {
      setPaying(null);
    }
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
        fetchInvoices(currentPage.current, statusFilter);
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

  const handlePage = (p: number) => {
    if (p < 1 || p > pagination.totalPages) return;
    currentPage.current = p;
    fetchInvoices(p, statusFilter);
  };

  const handlePrintStandard = async (invoiceId: string) => {
    await printInvoiceStandard(invoiceId, toast);
  };

  const handlePrintThermal = async (invoiceId: string) => {
    await printInvoiceThermal(invoiceId, toast);
  };

  // --- Render --------------------------------------------------------------
  return (
    <div className="p-4 lg:p-6 space-y-4 w-full">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-white flex items-center gap-2">
            <Receipt className="w-5 h-5 text-cyan-600 dark:text-cyan-400" />
            الفواتير
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">عدد الفواتير: {pagination.total}</p>
        </div>
        <button
          onClick={() => { setRefreshing(true); fetchInvoices(currentPage.current, statusFilter); }}
          disabled={refreshing || loading}
          className="p-2 rounded-xl border border-cyan-500/30 hover:bg-cyan-500/10 transition disabled:opacity-50"
         aria-label="إعادة التحميل">
          <RefreshCw className={`w-4 h-4 text-cyan-600 dark:text-cyan-400 ${refreshing ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Status Filter Tabs */}
      <div className="flex flex-wrap gap-2 pb-1">
        {selectedId !== null ? (
          <button className="text-sm font-bold text-primary min-h-11" onClick={() => router.push('/customer/invoices')}>
            عرض جميع الفواتير
          </button>
        ) : STATUS_TABS.map(tab => {
          const Icon = tab.icon;
          const active = statusFilter === tab.key;
          return (
            <button
              key={tab.key}
              onClick={() => setStatusFilter(tab.key)}
              className={`shrink-0 flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition border ${
                active
                  ? 'bg-cyan-500/15 text-cyan-600 dark:text-cyan-400 border-cyan-500/40 '
                  : 'text-slate-400 border-slate-700/50 hover:border-slate-600 hover:text-slate-300'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Invoice List */}
      {loading ? (
        <div className="flex items-center justify-center py-20">
          <div className="text-center">
            <div className="animate-spin w-10 h-10 border border-cyan-400 border-t-transparent rounded-full mx-auto" />
            <p className="mt-3 text-slate-400 text-sm">جارٍ تحميل الفواتير...</p>
          </div>
        </div>
      ) : invoices.length === 0 ? (
        <CyberCard className="text-center py-16">
          <Receipt className="w-14 h-14 mx-auto text-slate-600 mb-4" />
          <p className="text-slate-400 font-medium">لا توجد فواتير</p>
          <p className="text-slate-500 text-sm mt-1">
            {statusFilter !== 'all' ? 'حاول اختيار تصفية أخرى' : 'لا توجد فواتير مسجلة بعد'}
          </p>
        </CyberCard>
      ) : (
        <div className="space-y-3">
          {invoices.map(inv => {
            const statusBadge = getStatusBadge(inv);
            const srcBadge    = getPaymentSourceBadge(inv.paymentSource);
            const online = canPayOnline(inv);
            const manual = canSubmitProof(inv);
            const isPaying    = paying === inv.id;

            return (
              <CyberCard key={inv.id} className="hover:border-cyan-500/30 transition-colors">
                <div className="p-4 sm:p-5 flex items-start justify-between gap-3">
                  <div className="flex-1 min-w-0">
                    {/* Invoice number + type */}
                    <div className="flex items-center gap-2 flex-wrap">
                      {inv.id === oldestId && <span className="text-xs font-bold text-primary">أقدم استحقاق</span>}
                      <bdi className="text-xs font-bold text-cyan-600 dark:text-cyan-400 font-mono break-all">{inv.invoiceNumber}</bdi>
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-700/50 text-slate-400 border border-slate-600/30">
                        {INVOICE_TYPE_LABEL[inv.invoiceType] || inv.invoiceType}
                      </span>
                    </div>

                    {inv.profileName && (
                      <p className="text-xs text-slate-400 mt-1">الباقة: {inv.profileName}</p>
                    )}

                    {/* Amount */}
                    <p className="text-lg font-bold text-white mt-1">
                      {inv.amount.toLocaleString('en-US')} ر.ي
                    </p>

                    {/* Dates */}
                    <div className="flex items-center gap-4 mt-2 flex-wrap">
                      <div className="flex items-center gap-1 text-[11px] text-slate-500">
                        <CalendarClock className="w-3 h-3" />
                        الاستحقاق: {formatWIB(inv.dueDate, 'd MMM yyyy')}
                      </div>
                      {inv.paidAt && (
                        <div className="flex items-center gap-1 text-[11px] text-green-500">
                          <CheckCircle className="w-3 h-3" />
                          السداد: {formatWIB(inv.paidAt, 'd MMM yyyy')}
                        </div>
                      )}
                    </div>

                    {/* Payment source + manual status */}
                    <div className="flex items-center gap-3 mt-2 flex-wrap">
                      {srcBadge && (
                        <div className={`flex items-center gap-1 text-[11px] font-medium ${srcBadge.cls}`}>
                          <srcBadge.Icon className="w-3 h-3" />
                          {srcBadge.label}
                        </div>
                      )}
                      {inv.manualPaymentStatus === 'pending' && (
                        <span className="flex items-center gap-1 text-[11px] text-yellow-600 dark:text-yellow-400 animate-pulse font-medium">
                          <Clock className="w-3 h-3" />
                          بانتظار تأكيد الإدارة...
                        </span>
                      )}
                      {inv.manualPaymentBank && (
                        <span className="text-[11px] text-slate-500">عبر {inv.manualPaymentBank}</span>
                      )}
                    </div>
                  </div>

                  {/* Right: status badge + pay button */}
                  <div className="flex flex-col items-end gap-2 flex-shrink-0">
                    <span className={`text-[11px] font-bold px-2.5 py-1 rounded-full border whitespace-nowrap inline-flex items-center gap-1 ${statusBadge.cls}`}>
                      {statusBadge.Icon && <statusBadge.Icon className="w-3 h-3" />}
                      {statusBadge.label}
                    </span>
                    {isOpenInvoice(inv) && !online && !manual && inv.manualPaymentStatus !== 'pending' && (
                      <span className="text-xs text-slate-500">الدفع غير متاح حاليًا</span>
                    )}
                    {(online || manual) && (
                      <div className="flex flex-col gap-1.5">
                        {online && <CyberButton
                          onClick={() => handlePayInvoice(inv)}
                          disabled={isPaying}
                          variant="cyan"
                          size="sm"
                          className="text-xs"
                        >
                          {isPaying ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <><ExternalLink className="w-3.5 h-3.5 mr-1" />الدفع الإلكتروني</>
                          )}
                        </CyberButton>}
                        {manual && <CyberButton
                          onClick={() => setManualPayModal({ id: inv.id, invoiceNumber: inv.invoiceNumber, amount: inv.amount })}
                          variant="purple"
                          size="sm"
                          className="text-xs"
                        >
                          <Banknote className="w-3.5 h-3.5 mr-1" />إرسال الإثبات
                        </CyberButton>}
                      </div>
                    )}
                    {inv.status === 'PAID' && (
                      <button
                        onClick={() => setPrintDialogInvoice(inv)}
                        className="flex items-center justify-center gap-1 px-2.5 py-1 rounded-lg border border-slate-700/50 hover:border-slate-600 text-slate-400 hover:text-slate-300 transition text-xs"
                        title="اختر نوع الطباعة"
                      >
                        <Printer className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </CyberCard>
            );
          })}
        </div>
      )}

      {/* Pagination */}
      {!loading && (
        <Pagination
          page={pagination.page}
          totalPages={pagination.totalPages}
          total={pagination.total}
          limit={pagination.limit}
          onPageChange={handlePage}
        />
      )}

      <SimpleModal isOpen={printDialogInvoice !== null} onClose={() => setPrintDialogInvoice(null)} size="sm">
        <ModalHeader>
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-full bg-primary/15 border border-primary/30">
              <Printer className="w-4 h-4 text-primary" />
            </div>
            <div>
              <ModalTitle>اختر نوع الطابعة</ModalTitle>
              <ModalDescription className="font-mono">{printDialogInvoice?.invoiceNumber}</ModalDescription>
            </div>
          </div>
        </ModalHeader>
        <ModalBody className="space-y-2 pb-2">
          <button
            onClick={() => {
              if (!printDialogInvoice) return;
              const invoiceId = printDialogInvoice.id;
              setPrintDialogInvoice(null);
              void handlePrintStandard(invoiceId);
            }}
            className="flex items-center gap-3 w-full px-4 py-3 rounded-xl ao-gradient-primary hover:brightness-110 text-white transition-colors"
          >
            <FileText className="w-5 h-5 flex-shrink-0" />
            <div className="text-left">
              <div className="text-sm font-bold">طابعة عادية</div>
              <div className="text-[11px] opacity-80">A4 / Letter — فاتورة كاملة</div>
            </div>
          </button>
          <button
            onClick={() => {
              if (!printDialogInvoice) return;
              const invoiceId = printDialogInvoice.id;
              setPrintDialogInvoice(null);
              void handlePrintThermal(invoiceId);
            }}
            className="flex items-center gap-3 w-full px-4 py-3 rounded-xl bg-success hover:bg-success/90 text-success-foreground transition-colors"
          >
            <Printer className="w-5 h-5 flex-shrink-0" />
            <div className="text-left">
              <div className="text-sm font-bold">طابعة حرارية</div>
              <div className="text-[11px] opacity-80">58mm / 80mm — إيصال دفع</div>
            </div>
          </button>
        </ModalBody>
        <ModalFooter>
          <ModalButton variant="secondary" onClick={() => setPrintDialogInvoice(null)}>إلغاء</ModalButton>
        </ModalFooter>
      </SimpleModal>

      {/* Manual Payment Proof Modal */}
      {manualPayModal && (
        <div className="fixed inset-0 bg-slate-950/45 dark:bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center z-50 pb-20 sm:pb-0 px-4 pt-4">
          <div className="bg-card dark:bg-slate-900 border border-border rounded-[20px] w-full max-w-md max-h-[80vh] overflow-y-auto shadow-lg">
            <div className="p-5 border-b border-border/50 dark:border-slate-700/50 sticky top-0 bg-card dark:bg-slate-900 z-10">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-base font-bold text-white flex items-center gap-2">
                    <Banknote className="w-5 h-5 text-primary" />
                    إرسال إثبات التحويل
                  </h2>
                  <p className="text-xs text-slate-400 mt-1">
                    {manualPayModal.invoiceNumber} — {manualPayModal.amount.toLocaleString('en-US')} ر.ي
                  </p>
                </div>
                <button onClick={() => { setManualPayModal(null); setManualForm({ bankName: '', accountName: '', notes: '', file: null }); setSelectedAdminBank(null); }} className="p-1.5 rounded-lg bg-muted/20 hover:bg-muted/40 border border-border/50">
                  <AlertCircle className="w-4 h-4 text-muted-foreground hidden" />
                  <span className="text-muted-foreground text-lg leading-none">&times;</span>
                </button>
              </div>
            </div>
            <div className="p-5 space-y-4">
              {/* Transfer destination: admin bank accounts */}
              <div>
                <label className="text-xs font-bold text-white block mb-2">
                  التحويل إلى الحساب <span className="text-red-600 dark:text-red-400">*</span>
                </label>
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
                            ? 'border-purple-400 bg-primary/10'
                            : 'border-border/40 bg-muted/10 hover:border-border'
                        }`}
                      >
                        <div>
                          <p className="text-xs font-bold text-white">{acc.bankName}</p>
                          <p className="font-mono text-sm text-purple-300 tracking-wider mt-0.5">{acc.accountNumber}</p>
                          <p className="text-[11px] text-muted-foreground mt-0.5">باسم {acc.accountName}</p>
                        </div>
                        {selectedAdminBank === acc && <Check className="w-4 h-4 text-primary flex-shrink-0" />}
                      </button>
                    ))}
                  </div>
                ) : (
                  <input
                    type="text"
                    placeholder="اسم البنك أو المحفظة"
                    value={manualForm.bankName}
                    onChange={e => setManualForm(f => ({ ...f, bankName: e.target.value }))}
                    className="w-full bg-background dark:bg-slate-800 border border-border dark:border-slate-600 rounded-xl px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-border"
                  />
                )}
              </div>
              <div>
                <label className="text-xs font-medium text-foreground dark:text-slate-300 block mb-1.5">
                  اسم المرسل <span className="text-red-600 dark:text-red-400">*</span>
                </label>
                <input
                  type="text"
                  placeholder="الاسم المطابق لحساب المرسل"
                  value={manualForm.accountName}
                  onChange={e => setManualForm(f => ({ ...f, accountName: e.target.value }))}
                  className="w-full bg-background dark:bg-slate-800 border border-border dark:border-slate-600 rounded-xl px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-border"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-foreground dark:text-slate-300 block mb-1.5">
                  إثبات التحويل (اختياري)
                </label>
                <input
                  type="file"
                  accept="image/*"
                  onChange={e => setManualForm(f => ({ ...f, file: e.target.files?.[0] ?? null }))}
                  className="w-full text-xs text-slate-400 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-primary/10 file:text-purple-300 file:text-xs file:font-medium hover:file:bg-primary/10 cursor-pointer"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-foreground dark:text-slate-300 block mb-1.5">
                  ملاحظات (اختياري)
                </label>
                <textarea
                  placeholder="معلومات إضافية..."
                  value={manualForm.notes}
                  onChange={e => setManualForm(f => ({ ...f, notes: e.target.value }))}
                  rows={2}
                  className="w-full bg-background dark:bg-slate-800 border border-border dark:border-slate-600 rounded-xl px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-border resize-none"
                />
              </div>
            </div>
            <div className="p-5 flex gap-3 border-t border-border/50 dark:border-slate-700/50">
              <button
                onClick={() => { setManualPayModal(null); setManualForm({ bankName: '', accountName: '', notes: '', file: null }); setSelectedAdminBank(null); }}
                disabled={submittingManual}
                className="flex-1 py-2.5 rounded-xl border border-border dark:border-slate-600 text-foreground dark:text-slate-300 text-sm font-medium hover:bg-muted/50 transition-colors disabled:opacity-50"
              >
                إلغاء
              </button>
              <CyberButton
                onClick={handleSubmitManual}
                disabled={submittingManual || !(selectedAdminBank || manualForm.bankName.trim()) || !manualForm.accountName.trim()}
                variant="purple"
                className="flex-1 justify-center"
                size="sm"
              >
                {submittingManual ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <><Banknote className="w-4 h-4 mr-1" />إرسال</>
                )}
              </CyberButton>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}



