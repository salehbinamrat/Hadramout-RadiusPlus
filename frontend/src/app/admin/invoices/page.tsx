'use client';

import { useState, useEffect, Fragment } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { showSuccess, showError, showConfirm, showToast } from '@/lib/sweetalert';
import { formatWIB, nowWIB } from '@/lib/timezone';
import { useTranslation } from '@/hooks/useTranslation';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Loader2, DollarSign, FileText, CheckCircle, CheckCircle2, Clock, Eye, AlertCircle, Copy, Check, ExternalLink, MessageCircle, Search, Download, Printer, Upload, ChevronLeft, ChevronRight, PlusSquare, Users, User as UserIcon } from 'lucide-react';
import { Pagination } from '@/components/Pagination';
import { PageHeader, StatCard, ActionButton, SearchField, Skeleton, SkeletonRows, EmptyState } from '@/components/ao';
import { InstallerFilter, InstallerSummaryBar, groupHeading, type InstallerGroup } from '@/components/InstallerFilter';
import { useInvoiceFilters } from './useInvoiceFilters';
import { CashTopupCorrection } from './CashTopupCorrection';
import { InvoiceLoadFailure } from '@/components/invoices/InvoiceLoadFailure';
import Link from 'next/link';
import { invoiceApi, pppoeApi, apiAdmin, buildUrl } from '@/lib/api';
import { useApiQuery, useApiMutation, useQueryClient, buildQueryKey } from '@/lib/api/hooks';
import type { InvoiceListResponse, InvoiceResponse, InvoiceGenerateResponse, InvoiceSendReminderResponse } from '@/types/api';

import type {
  Invoice,
  _Stats,
  InvoicePdfData,
  BroadcastResponse,
  PdfExportResponse,
} from './types';

export default function InvoicesPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const {
    query, due, invoiceStatus, activeTab, routerId, invoiceMonth, currentPage, pageSize, filterInstaller,
    searchQuery, debouncedSearch, setSearchQuery, setActiveTab, setInvoiceMonth, setFilterInstaller,
    setCurrentPage, setPageSize,
  } = useInvoiceFilters();
  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);
  const [isPaymentDialogOpen, setIsPaymentDialogOpen] = useState(false);
  const [collectors, setCollectors] = useState<{ id: string; name: string; username: string }[]>([]);
  const [payCollectorId, setPayCollectorId] = useState('');
  const [isDetailDialogOpen, setIsDetailDialogOpen] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [printDialogInvoice, setPrintDialogInvoice] = useState<Invoice | null>(null);
  const [selectedInvoices, setSelectedInvoices] = useState<Set<string>>(new Set());
  const [exportDateFrom, setExportDateFrom] = useState('');
  const [exportDateTo, setExportDateTo] = useState('');
  // Sort by installer with group headings + per-installer totals. Remembered per browser.
  const [groupByInstaller, setGroupByInstaller] = useState(true);
  useEffect(() => {
    try { if (localStorage.getItem('invoices.groupByInstaller') === '0') setGroupByInstaller(false); } catch { /* storage unavailable */ }
  }, []);
  const toggleGrouping = (on: boolean) => {
    setGroupByInstaller(on);
    if (currentPage !== 1) setCurrentPage(1);
    try { localStorage.setItem('invoices.groupByInstaller', on ? '1' : '0'); } catch { /* storage unavailable */ }
  };

  // Generate Invoice dialog
  const [showGenerateDialog, setShowGenerateDialog] = useState(false);
  const [genMonth, setGenMonth] = useState<string>(() => formatWIB(nowWIB(), 'yyyy-MM'));
  const [genScope, setGenScope] = useState<'all' | 'single'>('all');
  const [genUserId, setGenUserId] = useState('');
  const [genUserSearch, setGenUserSearch] = useState('');
  const [genUsers, setGenUsers] = useState<{ id: string; name: string; username: string; phone: string; profile: { name: string } | null }[]>([]);
  const [genLoadingUsers, setGenLoadingUsers] = useState(false);
  const [genSkipExisting, setGenSkipExisting] = useState(true);
  const [genSendWa, setGenSendWa] = useState(false);
  const [genResult, setGenResult] = useState<InvoiceGenerateResponse | null>(null);

  // ─── React Query: Invoice list (auto-refetches on tab/month/page/search change) ──────────
  const [windowState, setWindowState] = useState<{ target: number; filters: string; snapshot: string; after?: string } | null>(null);
  const filters = JSON.stringify([due, invoiceStatus, routerId, invoiceMonth, pageSize, debouncedSearch, filterInstaller, groupByInstaller]);
  const traversal = currentPage > 1 && windowState?.target === currentPage && windowState.filters === filters ? windowState : null;
  const invoiceParams = {
    due,
    snapshot: traversal?.snapshot,
    after: traversal?.after,
    status: invoiceStatus,
    routerId: routerId || undefined,
    month: invoiceMonth,
    page: currentPage,
    limit: pageSize,
    search: debouncedSearch,
    installerId: filterInstaller,
    groupBy: groupByInstaller ? 'installer' : '',
  };
  const invoicesQueryKey = buildQueryKey('/api/invoices', invoiceParams);
  const { data: invoicesData, isLoading: loading, isError, refetch } = useApiQuery<InvoiceListResponse & { snapshot?: string; nextCursor?: string | null; installerSummary?: InstallerGroup[]; canReviewCashTopup?: boolean }>('/api/invoices', {
    params: invoiceParams,
  });
  const listFailed = !loading && (isError || !Array.isArray(invoicesData?.invoices) || !invoicesData?.stats);
  const installerSummary = invoicesData?.installerSummary;
  // API Invoice type lacks nested `user` relation; local Invoice includes it
  const invoices = Array.isArray(invoicesData?.invoices) ? invoicesData.invoices as unknown as Invoice[] : [];
  const totalCount = invoicesData?.total || 0;
  const totalPages = invoicesData?.totalPages || 1;
  const stats = invoicesData?.stats || {
    total: 0,
    unpaid: 0,
    paid: 0,
    pending: 0,
    overdue: 0,
    totalUnpaidAmount: 0,
    totalPaidAmount: 0,
  };

  // ─── React Query: Mutations ──────────────────────────────────────────────────
  const markAsPaidMutation = useApiMutation<InvoiceResponse & { activationPending?: boolean }>('/api/invoices', {
    method: 'PUT',
    invalidateQueries: [invoicesQueryKey, buildQueryKey('/api/invoices/counts'), buildQueryKey('/api/pppoe/users')],
  });
  const sendReminderMutation = useApiMutation<InvoiceSendReminderResponse & { error?: string }, { invoiceId: string }>('/api/invoices/send-reminder', {
    method: 'POST',
  });
  const broadcastMutation = useApiMutation<BroadcastResponse, { invoiceIds: string[] }>('/api/whatsapp/broadcast-invoice', {
    method: 'POST',
  });
  const generateMutation = useApiMutation<InvoiceGenerateResponse & { error?: string }>('/api/invoices/generate', {
    method: 'POST',
    invalidateQueries: [invoicesQueryKey, buildQueryKey('/api/invoices/counts'), buildQueryKey('/api/pppoe/users')],
  });

  const isSendingWA = (invoiceId: string) => sendReminderMutation.isPending && sendReminderMutation.variables?.invoiceId === invoiceId;

  const MONTH_NAMES_ID = ['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'];
  const getMonthLabel = (ym: string) => {
    if (!ym) return 'جميع الأشهر';
    const [y, m] = ym.split('-').map(Number);
    return `${MONTH_NAMES_ID[m - 1]} ${y}`;
  };
  const shiftInvoiceMonth = (delta: number) => {
    const base = invoiceMonth || formatWIB(nowWIB(), 'yyyy-MM');
    const [y, m] = base.split('-').map(Number);
    const d = new Date(Date.UTC(y, m - 1 + delta, 1));
    setInvoiceMonth(`${d.getUTCFullYear()}-${String(d.getUTCMonth()+1).padStart(2,'0')}`);
  };

  useEffect(() => {
    setSelectedInvoices(new Set());
    setIsDetailDialogOpen(false);
    setIsPaymentDialogOpen(false);
    setPrintDialogInvoice(null);
  }, [query, groupByInstaller]);

  const getFilteredInvoices = () => {
    return invoices;
  };

  const handleMarkAsPaid = (invoice: Invoice) => {
    setSelectedInvoice(invoice);
    setPayCollectorId('');
    setIsPaymentDialogOpen(true);
    if (collectors.length === 0) {
      apiAdmin<{ collectors: { id: string; name: string; username: string }[] }>('/api/collector/setoran/collectors')
        .then((d) => setCollectors(d.collectors || []))
        .catch(() => { /* the form still works without the picker: the payment is just not attributed */ });
    }
  };

  const confirmPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedInvoice) return;

    try {
      const payment = await markAsPaidMutation.mutateAsync({
        id: selectedInvoice.id,
        status: 'PAID',
        paymentMethod: 'cash', expectedAmount: selectedInvoice.amount, expectedUpdatedAt: selectedInvoice.updatedAt,
        ...(payCollectorId && { collectorId: payCollectorId }),
      });
      setIsPaymentDialogOpen(false);
      showToast(payment?.activationPending ? 'سُدّدت الفاتورة وينتظر الاشتراك التفعيل' : t('invoices.markedAsPaid'), 'success');
    } catch (error: unknown) {
      await showError(error instanceof Error ? error.message : t('invoices.failedToMarkPaid'));
    }
  };



  const handleViewDetail = (invoice: Invoice) => {
    setSelectedInvoice(invoice);
    setIsDetailDialogOpen(true);
  };

  const handleCopyPaymentLink = async (invoice: Invoice) => {
    if (!invoice.paymentLink) return;
    try {
      await navigator.clipboard.writeText(invoice.paymentLink);
      setCopiedId(invoice.id);
      setTimeout(() => setCopiedId(null), 2000);
      showToast(t('invoices.paymentLinkCopied'), 'success');
    } catch (_error) {
      showToast(t('common.failedToCopy'), 'error');
    }
  };

  const handleSendWhatsApp = async (invoice: Invoice) => {
    if (!invoice.customerPhone) {
      await showError(t('invoices.customerPhoneNotFound'));
      return;
    }

    const confirmed = await showConfirm(t('invoices.sendReminderTo', { name: invoice.customerName || invoice.customerUsername || '' }), t('invoices.sendWhatsApp'));
    if (!confirmed) return;

    try {
      const data = await sendReminderMutation.mutateAsync({ invoiceId: invoice.id });
      if (data.success) {
        await showSuccess(t('invoices.whatsappReminderSent'));
      } else {
        await showError(data.error || t('invoices.failedToSend'));
      }
    } catch (error: unknown) {
      await showError(error instanceof Error ? error.message : t('invoices.failedToSendWhatsApp'));
    }
  };

  const toggleInvoiceSelection = (invoiceId: string) => {
    const newSelection = new Set(selectedInvoices);
    if (newSelection.has(invoiceId)) {
      newSelection.delete(invoiceId);
    } else {
      newSelection.add(invoiceId);
    }
    setSelectedInvoices(newSelection);
  };

  const toggleSelectAll = () => {
    const filteredInvoices = getFilteredInvoices();
    if (selectedInvoices.size === filteredInvoices.length) {
      setSelectedInvoices(new Set());
    } else {
      setSelectedInvoices(new Set(filteredInvoices.map(inv => inv.id)));
    }
  };

  const handleBroadcastInvoices = async () => {
    if (selectedInvoices.size === 0) {
      await showError(t('invoices.selectMinOneInvoice'));
      return;
    }

    const confirmed = await showConfirm(
      t('invoices.broadcastConfirm', { count: selectedInvoices.size }),
      t('invoices.broadcastBilling')
    );
    if (!confirmed) return;

    try {
      const data = await broadcastMutation.mutateAsync({ invoiceIds: Array.from(selectedInvoices) });

      if (data.success) {
        await showSuccess(`Broadcast ${t('common.success').toLowerCase()}!\n${t('whatsapp.sent')}: ${data.successCount}\n${t('whatsapp.failed')}: ${data.failCount}`);
        setSelectedInvoices(new Set());
      } else {
        await showError(data.error || t('whatsapp.broadcastFailed'));
      }
    } catch (error: unknown) {
      console.error('Broadcast error:', error);
      await showError(error instanceof Error ? error.message : t('common.failedSendBroadcast'));
    }
  };

  // Export functions — same filters as the list (tab, month, search,
  // installer), plus the optional date range from the export dialog.
  const exportQuery = (format: 'excel' | 'pdf') => {
    const q = new URLSearchParams({ format, status: invoiceStatus });
    if (due) q.set('due', due);
    if (routerId) q.set('routerId', routerId);
    if (invoiceMonth) q.set('month', invoiceMonth);
    if (debouncedSearch) q.set('search', debouncedSearch);
    if (filterInstaller) q.set('installerId', filterInstaller);
    if (groupByInstaller) q.set('groupBy', 'installer');
    if (exportDateFrom) q.set('startDate', exportDateFrom);
    if (exportDateTo) q.set('endDate', exportDateTo);
    return q.toString();
  };

  const handleExportExcel = async () => {
    try {
      const url = `/api/invoices/export?${exportQuery('excel')}`;
      const res = await fetch(buildUrl(url), { credentials: 'include' });
      const blob = await res.blob();
      const a = document.createElement('a'); a.href = window.URL.createObjectURL(blob);
      const dateSuffix = exportDateFrom && exportDateTo ? `${exportDateFrom}_to_${exportDateTo}` : new Date().toISOString().split('T')[0];
      a.download = `Invoices-${dateSuffix}.xlsx`;
      document.body.appendChild(a); a.click(); document.body.removeChild(a); window.URL.revokeObjectURL(a.href);
    } catch (error) { console.error('Export error:', error); await showError(t('invoices.exportFailed')); }
  };

  const handleExportPDF = async () => {
    try {
      const url = `/api/invoices/export?${exportQuery('pdf')}`;
      const data = await apiAdmin<PdfExportResponse>(url);
      if (data.pdfData) {
        const jsPDF = (await import('jspdf')).default;
        const autoTable = (await import('jspdf-autotable')).default;
        const doc = new jsPDF({ orientation: 'landscape' });
        doc.setFontSize(14); doc.text(data.pdfData.title, 14, 15);
        doc.setFontSize(8); doc.text(`Generated: ${data.pdfData.generatedAt}`, 14, 21);
        autoTable(doc, { head: [data.pdfData.headers], body: data.pdfData.rows, startY: 26, styles: { fontSize: 7 }, headStyles: { fillColor: [13, 148, 136] } });
        if (data.pdfData.summary) {
          // jspdf-autotable adds lastAutoTable to the doc instance at runtime
          const finalY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;
          doc.setFontSize(9); doc.setFont('helvetica', 'bold');
          data.pdfData.summary.forEach((s: { label: string; value: string }, i: number) => { doc.text(`${s.label}: ${s.value}`, 14, finalY + (i * 5)); });
        }
        const dateSuffix = exportDateFrom && exportDateTo ? `${exportDateFrom}_to_${exportDateTo}` : new Date().toISOString().split('T')[0];
        doc.save(`Invoices-${dateSuffix}.pdf`);
      }
    } catch (error) { console.error('PDF error:', error); await showError(t('invoices.pdfExportFailed')); }
  };

  const _handlePrintInvoice = async (invoice: Invoice) => {
    try {
      const data = await invoiceApi.getPdf(invoice.id);
      if (!data.success || !data.data) { await showError(t('invoices.failedGetInvoiceData')); return; }
      const inv = data.data as InvoicePdfData;

      const jsPDF = (await import('jspdf')).default;
      const doc = new jsPDF();

      // Header
      doc.setFontSize(18); doc.setFont('helvetica', 'bold');
      doc.text(inv.company.name, 105, 20, { align: 'center' });
      doc.setFontSize(9); doc.setFont('helvetica', 'normal');
      if (inv.company.address) doc.text(inv.company.address, 105, 26, { align: 'center' });
      if (inv.company.phone) doc.text(`Tel: ${inv.company.phone}`, 105, 31, { align: 'center' });

      // Invoice title
      doc.setFontSize(16); doc.setFont('helvetica', 'bold');
      doc.text(t('invoices.pdfInvoice'), 105, 45, { align: 'center' });

      // Invoice details
      doc.setFontSize(10); doc.setFont('helvetica', 'normal');
      doc.text(`${t('invoices.pdfNo')} ${inv.invoice.number}`, 14, 55);
      doc.text(`${t('invoices.pdfDate')} ${inv.invoice.date}`, 14, 61);
      doc.text(`${t('invoices.pdfDue')} ${inv.invoice.dueDate}`, 14, 67);
      doc.text(`${t('invoices.pdfStatus')} ${inv.invoice.status}`, 14, 73);

      // Customer
      doc.setFont('helvetica', 'bold'); doc.text(`${t('invoices.pdfBillTo')}`, 130, 55);
      doc.setFont('helvetica', 'normal');
      doc.text(inv.customer.name, 130, 61);
      if (inv.customer.phone) doc.text(inv.customer.phone, 130, 67);
      if (inv.customer.username) doc.text(`Username: ${inv.customer.username}`, 130, 73);

      // Items table
      const autoTable = (await import('jspdf-autotable')).default;
      autoTable(doc, {
        head: [[t('invoices.pdfHeaderDesc'), t('invoices.pdfHeaderQty'), t('invoices.pdfHeaderPrice'), t('invoices.pdfHeaderTotal')]],
        body: inv.items.map((item: { description: string; quantity: number; price: number; total: number }) => [item.description, item.quantity, formatCurrency(item.price), formatCurrency(item.total)]),
        startY: 85,
        headStyles: { fillColor: [13, 148, 136] },
        styles: { fontSize: 10 }
      });

      // jspdf-autotable adds lastAutoTable to the doc instance at runtime
      const finalY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 10;
      doc.setFontSize(12); doc.setFont('helvetica', 'bold');
      doc.text(`Total: ${inv.amountFormatted}`, 196, finalY, { align: 'right' });

      if (inv.invoice.paidAt) {
        doc.setFontSize(14); doc.setTextColor(0, 128, 0);
        doc.text(t('invoices.pdfPaid'), 105, finalY + 15, { align: 'center' });
        doc.setFontSize(9); doc.text(`${t('invoices.pdfPaidOn')} ${inv.invoice.paidAt}`, 105, finalY + 21, { align: 'center' });
      }

      doc.save(`Invoice-${inv.invoice.number}.pdf`);
    } catch (error) { console.error('Print error:', error); await showError(t('invoices.failedPrintInvoice')); }
  };

  const handlePrintStandard = async (invoice: Invoice) => {
    try {
      const data = await invoiceApi.getPdf(invoice.id);
      if (!data.success || !data.data) { await showError(t('invoices.failedGetInvoiceData')); return; }
      const inv = data.data as InvoicePdfData;
      const fmtCurr = (n: number) => `${Math.round(Number(n) || 0).toLocaleString('en-US')} ر.ي`;
      const win = window.open('', '_blank', 'width=850,height=1100');
      if (!win) return;
      win.document.write(`<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>فاتورة ${inv.invoice.number}</title>
      <style>
        @media print {
          @page { size: A4; margin: 10mm; }
          html, body { width: 100% !important; max-width: 100% !important; margin: 0 !important; padding: 0 !important; }
          body { background: #fff !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
          .no-print { display: none !important; }
          .topbar { display: none !important; }
          .sheet { border: none !important; border-radius: 0 !important; box-shadow: none !important; overflow: visible !important; max-width: 100% !important; width: 100% !important; margin: 0 !important; }
          .content { padding: 6mm 8mm !important; }
          .header-right { padding-top: 0 !important; overflow: visible !important; }
          .inv-title { overflow: visible !important; padding-top: 0 !important; line-height: 1.3 !important; }
          .inv-number { overflow: visible !important; line-height: 1.4 !important; }
          .meta-card, .payment-card, .paid-stamp { break-inside: avoid; page-break-inside: avoid; }
          table { table-layout: fixed; }
          th, td { word-break: break-word; }
        }
        * { box-sizing: border-box; }
        @font-face { font-family: 'Cairo'; src: url('/fonts/Cairo-Regular.ttf') format('truetype'); font-weight: 400; font-style: normal; }
        @font-face { font-family: 'Cairo'; src: url('/fonts/Cairo-Bold.ttf') format('truetype'); font-weight: 700; font-style: normal; }
        body { font-family: 'Cairo', Tahoma, Arial, sans-serif; font-size: 11px; color: #1f2937; margin: 0; padding: 24px 24px 80px; background: #f8fafc; }
        .sheet { background: #fff; border: 1px solid #dbe7e4; border-radius: 18px; overflow: visible; max-width: 980px; margin: 0 auto; }
        .topbar { height: 7px; background: #0d9488; }
        .content { padding: 24px; }
        .header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 18px; gap: 20px; }
        .brand-wrap { display:flex; align-items:center; gap:14px; }
        .header-right { text-align:right; padding-top: 2px; }
        .logo-box { width: 78px; height: 78px; border-radius: 16px; background: #f0fdfa; border: 1px solid #c7f9f1; display:flex; align-items:center; justify-content:center; padding: 10px; }
        .company-name { font-size: 20px; font-weight: bold; color: #0d9488; }
        .company-sub { color: #555; margin-top: 3px; font-size: 10px; line-height: 1.6; }
        .inv-title { font-size: 26px; font-weight: bold; color: #111; letter-spacing: 2px; line-height: 1.25; padding-top: 1px; }
        .inv-number { font-size: 13px; font-weight: bold; color: #0d9488; margin: 4px 0; line-height: 1.35; }
        .status-badge { display: inline-block; padding: 3px 12px; border-radius: 20px; font-size: 11px; font-weight: bold; }
        .paid-badge { background: #d1fae5; color: #065f46; border: 1px solid #6ee7b7; }
        .pending-badge { background: #fef3c7; color: #92400e; border: 1px solid #fcd34d; }
        .divider { border: none; border-top: 2px solid #0d9488; margin: 14px 0; }
        .thin-divider { border: none; border-top: 1px solid #e5e7eb; margin: 12px 0; }
        .section-title { font-weight: bold; font-size: 10px; color: #888; text-transform: uppercase; letter-spacing: 0.8px; margin-bottom: 6px; }
        .bill-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin-bottom: 18px; }
        .meta-card { background: #f8fafc; border: 1px solid #e5e7eb; border-radius: 14px; padding: 14px 16px; }
        .info-row { margin-bottom: 3px; }
        .info-label { color: #555; }
        table { width: 100%; border-collapse: collapse; margin-bottom: 16px; }
        th { background: #0d9488; color: #fff; padding: 8px 10px; text-align: left; font-size: 11px; }
        td { padding: 7px 10px; border-bottom: 1px solid #f0f0f0; font-size: 11px; }
        .td-right { text-align: right; }
        .total-row td { font-weight: bold; font-size: 13px; background: #f0fdfa; border-top: 2px solid #0d9488; }
        .actions-grid { display:grid; grid-template-columns: 1.2fr 1fr; gap: 14px; margin: 18px 0 6px; }
        .payment-card { padding: 16px; border-radius: 14px; border: 1px solid #99f6e4; background: #f0fdfa; }
        .payment-card-title { font-size: 13px; font-weight: 700; color: #0f766e; margin-bottom: 6px; }
        .payment-link { display:block; margin-top: 10px; padding: 10px 12px; border-radius: 10px; background: #0f172a; color: #fff; text-decoration: none; font-size: 11px; line-height: 1.5; word-break: break-all; }
        .payment-note { margin: 0; color: #475569; font-size: 11px; line-height: 1.6; }
        .payment-cta { display:inline-block; margin-top: 10px; padding: 8px 14px; border-radius: 999px; background: #0d9488; color: #fff; text-decoration: none; font-size: 11px; font-weight: 700; }
        .paid-stamp { display: block; margin: 20px auto; padding: 12px 28px; border: 4px solid #10b981; border-radius: 10px; text-align: center; width: fit-content; }
        .paid-stamp-text { font-size: 24px; font-weight: bold; color: #10b981; letter-spacing: 6px; }
        .paid-stamp-sub { font-size: 11px; color: #555; margin-top: 2px; }
        .footer { margin-top: 28px; text-align: center; color: #aaa; font-size: 10px; border-top: 1px solid #e5e7eb; padding-top: 12px; }
        .action-bar { position: fixed; bottom: 0; left: 0; right: 0; display: flex; gap: 10px; padding: 12px 16px; background: #fff; border-top: 1px solid #e5e7eb; box-shadow: 0 -4px 12px rgba(0,0,0,0.08); z-index: 100; }
        .btn-print { flex: 1; padding: 12px; background: #0d9488; color: #fff; border: none; border-radius: 8px; font-size: 14px; font-weight: bold; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 6px; }
        .btn-close { flex: 1; padding: 12px; background: #6b7280; color: #fff; border: none; border-radius: 8px; font-size: 14px; font-weight: bold; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 6px; }
        @media (max-width: 640px) {
          body { padding: 8px 8px 80px !important; }
          .sheet { border-radius: 10px !important; max-width: 100% !important; }
          .content { padding: 14px !important; }
          .header { flex-direction: column; gap: 10px; }
          .header-right { text-align: left; padding-top: 0; }
          .inv-title { font-size: 20px; }
          .inv-number { font-size: 12px; }
          .bill-grid { grid-template-columns: 1fr; gap: 12px; }
          .meta-card { padding: 10px 12px; }
          .actions-grid { grid-template-columns: 1fr; }
          table { font-size: 10px; }
          th, td { padding: 5px 6px; }
          .paid-stamp-text { font-size: 18px; }
        }
      </style></head><body>
      <div class="sheet">
      <div class="topbar"></div>
      <div class="content">
      <div class="header">
        <div class="brand-wrap">
          ${inv.company.logo ? `<div class="logo-box"><img src="${inv.company.logo}" style="max-height:58px;max-width:58px;width:auto;object-fit:contain" alt="Logo" loading="lazy"></div>` : ''}
          <div>
            <div class="company-name">${inv.company.name}</div>
            <div class="company-sub">
              ${inv.company.address ? `${inv.company.address}<br>` : ''}
              ${inv.company.phone ? `الهاتف: ${inv.company.phone}<br>` : ''}
              ${inv.company.email ? `${inv.company.email}` : ''}
            </div>
          </div>
        </div>
        <div class="header-right">
          <div class="inv-title">فاتورة</div>
          <div class="inv-number">${inv.invoice.number}</div>
          <div>${inv.invoice.status === 'CANCELLED' ? '<span class="status-badge">ملغاة</span>' : inv.invoice.status === 'PAID' ? '<span class="status-badge paid-badge">&#10003; مدفوعة</span>' : '<span class="status-badge pending-badge">غير مدفوعة</span>'}</div>
        </div>
      </div>
      <hr class="divider">
      <div class="bill-grid">
        <div class="meta-card">
          <div class="section-title">من</div>
          <div class="info-row"><strong>${inv.company.name}</strong></div>
          ${inv.company.address ? `<div class="info-row">${inv.company.address}</div>` : ''}
          ${inv.company.phone ? `<div class="info-row">الهاتف: ${inv.company.phone}</div>` : ''}
        </div>
        <div class="meta-card">
          <div class="section-title">إلى</div>
          <div class="info-row"><strong>${inv.customer.name}</strong></div>
          ${inv.customer.customerId ? `<div class="info-row"><span class="info-label">معرّف المشترك: </span>${inv.customer.customerId}</div>` : ''}
          ${inv.customer.phone ? `<div class="info-row"><span class="info-label">الهاتف: </span>${inv.customer.phone}</div>` : ''}
          ${inv.customer.username ? `<div class="info-row"><span class="info-label">اسم المستخدم </span>${inv.customer.username}</div>` : ''}
          ${inv.customer.area ? `<div class="info-row"><span class="info-label">المنطقة </span>${inv.customer.area}</div>` : ''}
        </div>
      </div>
      <div class="bill-grid">
        <div class="meta-card">
          <div class="section-title">تفاصيل الفاتورة</div>
          <div class="info-row"><span class="info-label">رقم الفاتورة: </span><strong>${inv.invoice.number}</strong></div>
          <div class="info-row"><span class="info-label">التاريخ: </span>${inv.invoice.date}</div>
          <div class="info-row"><span class="info-label">تاريخ الاستحقاق: </span>${inv.invoice.dueDate}</div>
          ${inv.invoice.paidAt ? `<div class="info-row"><span class="info-label">تاريخ الدفع: </span>${inv.invoice.paidAt}</div>` : ''}
        </div>
        <div class="meta-card">
          <div class="section-title">حالة الدفع</div>
          <div class="info-row"><span class="info-label">الحالة: </span><strong>${inv.invoice.status === 'CANCELLED' ? 'ملغاة' : inv.invoice.status === 'PAID' ? '&#10003; مدفوعة' : inv.invoice.status === 'OVERDUE' ? '&#9888; متأخرة' : '&#9203; غير مدفوعة'}</strong></div>
          ${inv.invoice.paidAt ? `<div class="info-row"><span class="info-label">تاريخ السداد: </span>${inv.invoice.paidAt}</div><div class="info-row"><span class="info-label">طريقة الدفع </span>${inv.paidVia === 'cash' ? 'نقدًا' : inv.paidVia === 'gateway' ? 'بوابة دفع' : inv.paidVia === 'transfer' ? 'تحويل بنكي يدوي' : 'اعتمدته الإدارة'}</div>` : ''}
        </div>
      </div>
      <div class="section-title">تفاصيل الخدمة</div>
      <table className="ao-table">
        <thead><tr><th>الوصف</th><th style="width:60px;text-align:center">الكمية</th><th style="width:130px;text-align:right">السعر</th><th style="width:130px;text-align:right">الإجمالي</th></tr></thead>
        <tbody>
          ${inv.items.map((item: { description: string; quantity: number; price: number; total: number }) => `
            <tr><td>${item.description}</td><td style="text-align:center">${item.quantity}</td><td class="td-right">${fmtCurr(item.price)}</td><td class="td-right">${fmtCurr(item.total)}</td></tr>
          `).join('')}
          ${(inv.additionalFees || []).map((fee: { name: string; amount: number }) => `
            <tr><td>${fee.name}</td><td style="text-align:center">1</td><td class="td-right">${fmtCurr(fee.amount)}</td><td class="td-right">${fmtCurr(fee.amount)}</td></tr>
          `).join('')}
          ${inv.tax && inv.tax.hasTax ? `
            <tr style="background:#f9fafb"><td colspan="3" style="text-align:right;font-size:11px;color:#555;padding:5px 10px">المجموع الفرعي</td><td class="td-right" style="color:#555;font-size:11px;padding:5px 10px">${fmtCurr(inv.tax.baseAmount)}</td></tr>
            <tr style="background:#fffbeb"><td colspan="3" style="text-align:right;font-size:11px;color:#d97706;padding:5px 10px">الضريبة ${inv.tax.taxRate}%</td><td class="td-right" style="color:#d97706;font-size:11px;padding:5px 10px">${fmtCurr(inv.tax.taxAmount)}</td></tr>
          ` : ''}
          <tr class="total-row"><td colspan="3" class="td-right">الإجمالي</td><td class="td-right">${inv.amountFormatted}</td></tr>
        </tbody>
      </table>
      ${!inv.invoice.paidAt && inv.paymentLink ? `
        <div class="actions-grid">
          <div class="payment-card">
            <div class="payment-card-title">رابط الدفع Online</div>
            <p class="payment-note">يمكن للمشترك فتح الرابط التالي لإتمام الدفع مباشرة من الهاتف أو المتصفح.</p>
            <a class="payment-cta" href="${inv.paymentLink}" target="_blank" rel="noopener noreferrer">فتح صفحة السداد</a>
            <a class="payment-link" href="${inv.paymentLink}" target="_blank" rel="noopener noreferrer">${inv.paymentLink}</a>
          </div>
          <div class="payment-card">
            <div class="payment-card-title">تعليمات السداد</div>
            <p class="payment-note">في حال عدم السداد بعد، وجّه المشترك لاستخدام رابط الدفع الإلكتروني أو التحويل اليدوي إلى أحد حسابات الشركة أدناه.</p>
          </div>
        </div>
      ` : ''}
      ${inv.invoice.status === 'CANCELLED' ? '<strong>فاتورة ملغاة • لا مبلغ مستحق</strong>' : inv.invoice.paidAt ? `<div class="paid-stamp"><div class="paid-stamp-text">مدفوعة</div><div class="paid-stamp-sub">تاريخ السداد: ${inv.invoice.paidAt}</div></div>` :
        (inv.company.bankAccounts && inv.company.bankAccounts.length > 0 ? `
        <div style="margin:18px 0;padding:16px;border:1px solid #6ee7b7;border-radius:8px;background:#f0fdfa">
          <div class="section-title" style="margin-bottom:10px">الدفع اليدوي</div>
          <p style="margin:0 0 12px;font-size:11px;color:#555">قم بالتحويل البنكي إلى أحد الحسابات التالية قبل تاريخ الاستحقاق:</p>
          <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:10px">
            ${inv.company.bankAccounts.map((ba: { bankName: string; accountNumber: string; accountName: string }) => `
              <div style="border:1px solid #0d948840;border-radius:8px;padding:10px 14px;background:#fff">
                <div style="font-weight:bold;font-size:12px;color:#0d9488;margin-bottom:4px">${ba.bankName}</div>
                <div style="font-size:14px;font-weight:bold;letter-spacing:1px">${ba.accountNumber}</div>
                <div style="font-size:11px;color:#555;margin-top:2px">باسم ${ba.accountName}</div>
              </div>
            `).join('')}
          </div>
        </div>
      ` : '')}
      <div class="footer">شكرًا لثقتكم بنا &mdash; ${inv.company.name}${inv.company.poweredBy ? `<br><span style="font-size:9px">بدعم من ${inv.company.poweredBy}</span>` : ''}</div>
      </div>
      </div>
      <div class="action-bar no-print">
        <button class="btn-print" onclick="window.print()">&#128438; طباعة</button>
        <button class="btn-close" onclick="window.close()">&#10005; إغلاق</button>
      </div>
      </body></html>`);
      win.document.close();
    } catch (error) { console.error('Print standard error:', error); await showError(t('invoices.failedPrintInvoice')); }
  };

  const handlePrintThermal = async (invoice: Invoice) => {
    try {
      const data = await invoiceApi.getPdf(invoice.id);
      if (!data.success || !data.data) { await showError(t('invoices.failedGetInvoiceData')); return; }
      const inv = data.data as InvoicePdfData;
      const fmtCurr = (n: number) => `${Math.round(Number(n) || 0).toLocaleString('en-US')} ر.ي`;
      const win = window.open('', '_blank', 'width=400,height=650');
      if (!win) return;
      win.document.write(`<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>إيصال ${inv.invoice.number}</title>
      <style>
        @media print { @page { margin: 0; width: 80mm; } body { padding: 0 !important; } .no-print { display: none !important; } }
        * { box-sizing: border-box; }
        body { font-family: 'Courier New', Courier, monospace; font-size: 11px; width: 80mm; max-width: 100%; padding: 0 0 70px; margin: 0 auto; color: #000; background: #fff; }
        .receipt { border-top: 4px solid #0d9488; padding: 5mm 4mm; }
        .logo { display:block; max-width: 34mm; max-height: 14mm; margin: 0 auto 3px; object-fit: contain; }
        .center { text-align: center; }
        .bold { font-weight: bold; }
        .big { font-size: 14px; }
        .dashed { border-top: 1px dashed #000; margin: 5px 0; }
        .row { display: flex; justify-content: space-between; margin-bottom: 2px; }
        .row span:first-child { color: #444; flex-shrink: 0; margin-right: 8px; }
        .row span:last-child { text-align: right; }
        .total-row { font-weight: bold; font-size: 13px; }
        .lunas-stamp { display: block; text-align: center; font-size: 17px; font-weight: bold; border: 3px double #000; padding: 4px 14px; margin: 8px auto; width: fit-content; letter-spacing: 3px; }
        .sm { font-size: 10px; color: #555; }
        .bank-box { border: 1px dashed #000; padding: 5px; margin: 4px 0; }
        .pay-box { border: 1px solid #0d9488; background: #f0fdfa; padding: 6px; margin: 6px 0; }
        .pay-link { display:block; color:#0f172a; text-decoration:none; word-break:break-all; margin-top:4px; }
        .action-bar { position: fixed; bottom: 0; left: 0; right: 0; display: flex; gap: 8px; padding: 10px 12px; background: #fff; border-top: 1px solid #e5e7eb; box-shadow: 0 -4px 12px rgba(0,0,0,0.08); z-index: 100; }
        .btn-print { flex: 1; padding: 10px; background: #0d9488; color: #fff; border: none; border-radius: 6px; font-size: 13px; font-weight: bold; cursor: pointer; }
        .btn-close { flex: 1; padding: 10px; background: #6b7280; color: #fff; border: none; border-radius: 6px; font-size: 13px; font-weight: bold; cursor: pointer; }
      </style></head><body>
      <div class="receipt">
      ${inv.company.logo ? `<img class="logo" src="${inv.company.logo}" alt="Logo" loading="lazy">` : ''}
      <div class="center bold big">${inv.company.name}</div>
      ${inv.company.address ? `<div class="center sm">${inv.company.address}</div>` : ''}
      ${inv.company.phone ? `<div class="center sm">الهاتف: ${inv.company.phone}</div>` : ''}
      <div class="dashed"></div>
      <div class="row"><span>الرقم</span><span>${inv.invoice.number}</span></div>
      <div class="row"><span>التاريخ</span><span>${inv.invoice.date}</span></div>
      <div class="dashed"></div>
      <div class="row"><span>المشترك</span><span>${inv.customer.name}</span></div>
      ${inv.customer.customerId ? `<div class="row"><span>رقم المشترك</span><span>${inv.customer.customerId}</span></div>` : ''}
      ${inv.customer.phone ? `<div class="row"><span>الهاتف</span><span>${inv.customer.phone}</span></div>` : ''}
      ${inv.customer.area ? `<div class="row"><span>المنطقة</span><span>${inv.customer.area}</span></div>` : ''}
      <div class="dashed"></div>
      ${inv.items.map((item: { description: string; quantity: number; price: number }) => `
        <div style="margin-bottom:3px">${item.description}</div>
        <div class="row"><span>&nbsp;&nbsp;${item.quantity} x</span><span>${fmtCurr(item.price)}</span></div>
      `).join('')}
      ${(inv.additionalFees || []).map((fee: { name: string; amount: number }) => `
        <div style="margin-bottom:3px">${fee.name}</div>
        <div class="row"><span>&nbsp;&nbsp;1 x</span><span>${fmtCurr(fee.amount)}</span></div>
      `).join('')}
      <div class="dashed"></div>
      ${inv.tax && inv.tax.hasTax ? `<div class="row"><span>المجموع الفرعي</span><span>${fmtCurr(inv.tax.baseAmount)}</span></div><div class="row"><span>الضريبة ${inv.tax.taxRate}%</span><span>${fmtCurr(inv.tax.taxAmount)}</span></div><div class="dashed"></div>` : ''}
      <div class="row total-row"><span>الإجمالي</span><span>${inv.amountFormatted}</span></div>
      <div class="dashed"></div>
      <div class="row"><span>تاريخ الاستحقاق</span><span>${inv.invoice.dueDate}</span></div>
      ${inv.invoice.status === 'CANCELLED' ? '<strong>فاتورة ملغاة • لا مبلغ مستحق</strong>' : inv.invoice.paidAt ? `
        <div class="dashed"></div>
        <div class="row"><span>تاريخ الدفع</span><span>${inv.invoice.paidAt}</span></div>
        <div class="row"><span>طريقة الدفع</span><span>${inv.paidVia === 'cash' ? 'نقدًا' : inv.paidVia === 'gateway' ? 'بوابة دفع' : inv.paidVia === 'transfer' ? 'تحويل بنكي' : 'اعتمدته الإدارة'}</span></div>
        <div class="lunas-stamp">** مدفوعة بالكامل **</div>
      ` : `${inv.paymentLink ? `<div class="pay-box"><div class="center bold">رابط الدفع</div><a class="pay-link" href="${inv.paymentLink}" target="_blank" rel="noopener noreferrer">${inv.paymentLink}</a></div>` : ''}${inv.company.bankAccounts && inv.company.bankAccounts.length > 0 ? `<div style="margin:6px 0"><div class="center bold">تحويل بنكي يدوي</div>${inv.company.bankAccounts.map((ba: { bankName: string; accountNumber: string; accountName: string }) => `<div class="bank-box"><div class="bold">${ba.bankName}</div><div>${ba.accountNumber}</div><div class="sm">باسم ${ba.accountName}</div></div>`).join('')}</div>` : `<div class="center sm" style="margin:6px 0">يرجى السداد قبل تاريخ الاستحقاق</div>`}`}
      <div class="dashed"></div>
      <div class="center sm" style="margin-top:4px">شكرًا لكم</div>
      ${inv.company.poweredBy ? `<div class="center sm" style="margin-top:2px">بدعم من ${inv.company.poweredBy}</div>` : ''}
      </div>
      <div class="action-bar no-print">
        <button class="btn-print" onclick="window.print()">&#128438; طباعة</button>
        <button class="btn-close" onclick="window.close()">&#10005; إغلاق</button>
      </div>
      </body></html>`);
      win.document.close();
    } catch (error) { console.error('Print thermal error:', error); await showError(t('invoices.failedPrintInvoice')); }
  };

  // Search users for generate single scope
  const searchUsersForGenerate = async (q: string) => {
    if (!q || q.length < 2) { setGenUsers([]); return; }
    setGenLoadingUsers(true);
    try {
      const data = await pppoeApi.listUsers({ status: 'active' });
      const all = data.users.map(u => ({
        id: u.id,
        name: u.name,
        username: u.username,
        phone: u.phone,
        profile: u.pppoe_profiles ? { name: u.pppoe_profiles.name } : null,
      }));
      const filtered = all.filter(u =>
        u.name?.toLowerCase().includes(q.toLowerCase()) ||
        u.username?.toLowerCase().includes(q.toLowerCase()) ||
        u.phone?.includes(q)
      ).slice(0, 20);
      setGenUsers(filtered);
    } catch { setGenUsers([]); }
    finally { setGenLoadingUsers(false); }
  };

  const handleGenerate = async () => {
    if (genScope === 'single' && !genUserId) { await showError('اختر المشترك أولًا'); return; }
    setGenResult(null);
    try {
      const data = await generateMutation.mutateAsync({
        targetMonth: genMonth,
        scope: genScope,
        userId: genScope === 'single' ? genUserId : undefined,
        skipExisting: genSkipExisting,
        sendWa: genSendWa,
      });
      if (data.success) {
        setGenResult(data);
        // Arahkan filter bulan ke bulan target agar tagihan yang baru
        // digenerate langsung terlihat di list
        setInvoiceMonth(genMonth);
      } else {
        await showError(data.error || 'تعذر إنشاء الفواتير');
      }
    } catch { await showError('تعذر إنشاء الفواتير'); }
  };

  const formatCurrency = (amount: number) => {
    return `${Math.round(Number(amount) || 0).toLocaleString('en-US')} ر.ي`;
  };

  const formatDate = (dateStr: string) => formatWIB(new Date(dateStr), 'd MMM yyyy');

  const getStatusBadge = (status: string, activation?: string | null, transferPending?: boolean) => {
    if (transferPending) return <Badge className="bg-warning/10 text-warning text-xs">تحويل قيد المراجعة</Badge>;
    if (status === 'PAID' && activation && activation !== 'SUCCESS') {
      const needsAction = activation === 'DEAD';
      return <Badge className={needsAction ? 'bg-destructive/10 text-destructive' : 'bg-warning/10 text-warning'}>
        {needsAction ? 'سُدّدت · يلزم فحص التفعيل' : 'سُدّدت · بانتظار التفعيل'}
      </Badge>;
    }
    switch (status) {
      case 'PAID':
        return <Badge className="bg-success/10 text-success text-[11px] px-1.5 py-0.5">{t('invoices.paid')}</Badge>;
      case 'PENDING':
        return <Badge className="bg-warning/10 text-warning text-[11px] px-1.5 py-0.5">{t('invoices.pending')}</Badge>;
      case 'OVERDUE':
        return <Badge className="bg-destructive/10 text-destructive text-[11px] px-1.5 py-0.5">{t('invoices.overdue')}</Badge>;
      case 'CANCELLED':
        return <Badge className="bg-muted text-muted-foreground text-[11px] px-1.5 py-0.5">{t('invoices.cancelled')}</Badge>;
      default:
        return <Badge className="text-[11px] px-1.5 py-0.5">{status}</Badge>;
    }
  };

  const filteredInvoices = invoices;

  // Grouped list: a heading wherever the installer changes. The server sorts
  // by installer, so a group continues across pages and its heading repeats
  // at the top of the next page with the same totals.
  const installerKey = (i: Invoice) => i.user?.installer?.id ?? null;
  const isGroupStart = (idx: number) =>
    groupByInstaller && (idx === 0 || installerKey(filteredInvoices[idx]) !== installerKey(filteredInvoices[idx - 1]));
  const renderGroupHeading = (installerId: string | null) => {
    const h = groupHeading(installerSummary, { installerId }, true);
    return (
      <div className="flex items-baseline justify-between gap-2">
        <span className={`text-[11px] font-semibold ${installerId ? 'text-foreground' : 'text-muted-foreground'}`}>{h.name}</span>
        <span className="text-[11px] text-muted-foreground tabular-nums">{h.detail}</span>
      </div>
    );
  };

  if (listFailed) return <InvoiceLoadFailure onRetry={() => { if (traversal) { setWindowState(null); setCurrentPage(1); } else void refetch(); }} />;
  if (loading && invoices.length === 0) {
    return (
      <div dir="rtl" className="space-y-6" aria-busy="true"><p role="status" className="sr-only">جارٍ تحميل الفواتير…</p>
        <div className="space-y-2"><Skeleton className="h-7 w-40" /><Skeleton className="h-4 w-32" /></div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 sm:gap-4">
          {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-[124px] rounded-[18px]" />)}
        </div>
        <div className="ao-card p-4 sm:p-5"><SkeletonRows rows={6} /></div>
      </div>
    );
  }

  const dateInputClass = 'h-9 rounded-xl border border-border bg-card px-2 text-xs text-foreground transition hover:border-primary/40 focus:border-primary focus:outline-none focus:ring-4 focus:ring-primary/15';

  return (
    <div dir="rtl" data-invoice-list
      className="max-md:[&_button]:min-h-[44px] max-md:[&_button]:min-w-[44px] max-md:[&_select]:min-h-[44px] max-md:[&_input:not([type=checkbox])]:min-h-[44px]">
      <div className="space-y-5 sm:space-y-6">
        <PageHeader
          icon={<FileText />}
          title={t('invoices.title')}
          description={t('invoices.monthlyBilling')}
          actions={
            <>
              <Link href="/admin/invoices/import" className="contents">
                <ActionButton icon={<Upload />}>استيراد CSV</ActionButton>
              </Link>
              <ActionButton variant="primary" icon={<PlusSquare />} onClick={() => { setShowGenerateDialog(true); setGenResult(null); }}>إنشاء الفواتير</ActionButton>
            </>
          }
        />

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 sm:gap-4">
          <StatCard title={t('common.total')} value={stats.total} icon={<FileText />} tone="blue" />
          <StatCard title={t('invoices.pending')} value={stats.unpaid} icon={<Clock />} tone="red" hint={formatCurrency(Number(stats.totalUnpaidAmount))} />
          <StatCard title={t('invoices.paid')} value={stats.paid} icon={<CheckCircle2 />} tone="emerald" hint={formatCurrency(Number(stats.totalPaidAmount))} />
          <StatCard title={t('invoices.overdue')} value={stats.overdue} icon={<DollarSign />} tone="amber" />
        </div>

        {/* Daftar tagihan */}
        <div className="ao-card min-w-0 overflow-hidden">
          <div className="flex flex-col gap-3 px-4 pt-4 sm:px-5 lg:flex-row lg:items-center lg:justify-between">
            <div className="ao-chip-row flex gap-1 rounded-xl bg-muted p-1 max-md:[&_button]:flex-1 max-md:[&_button]:justify-center" role="tablist">
              {[
                { key: 'unpaid', label: t('invoices.pending'), count: stats.unpaid },
                { key: 'paid', label: t('invoices.paid'), count: stats.paid },
                { key: 'all', label: t('common.all'), count: stats.total },
              ].map((tab) => (
                <button
                  key={tab.key}
                  role="tab"
                  aria-selected={activeTab === tab.key}
                  onClick={() => setActiveTab(tab.key)}
                  className={`ao-focus inline-flex min-h-8 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-xs font-semibold transition-colors ${activeTab === tab.key
                    ? 'bg-card text-primary shadow-[var(--ao-shadow-sm)]'
                    : 'text-muted-foreground hover:text-foreground'
                    }`}
                >
                  {tab.label}
                  <span className={`rounded-full px-1.5 text-[11px] tabular-nums ${activeTab === tab.key ? 'bg-primary/10 text-primary' : 'bg-card text-muted-foreground'}`}>{tab.count}</span>
                </button>
              ))}
            </div>
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 lg:max-w-md">
              <div className="flex h-9 max-md:h-[46px] shrink-0 items-center rounded-xl border border-border bg-card">
                <button onClick={() => shiftInvoiceMonth(-1)} aria-label="الشهر السابق" className="flex h-full w-8 items-center justify-center rounded-s-xl text-muted-foreground hover:bg-muted hover:text-foreground">
                  <ChevronRight className="h-4 w-4" />
                </button>
                <button onClick={() => setInvoiceMonth('')} title="عرض جميع الأشهر" className="min-w-[96px] max-md:w-[82px] px-1 text-center text-xs font-semibold text-foreground hover:text-primary">
                  {getMonthLabel(invoiceMonth)}
                </button>
                <button onClick={() => shiftInvoiceMonth(1)} aria-label="الشهر التالي" className="flex h-full w-8 items-center justify-center rounded-e-xl text-muted-foreground hover:bg-muted hover:text-foreground">
                  <ChevronLeft className="h-4 w-4" />
                </button>
              </div>
              <SearchField className="max-md:basis-[145px] max-md:[&_input]:pr-[44px] max-md:[&_button]:right-0 max-md:[&_button]:grid max-md:[&_button]:place-items-center"
                ariaLabel="بحث في الفواتير" value={searchQuery} onChange={setSearchQuery} placeholder={t('common.search')} />
            </div>
          </div>

          {due && <div className="flex flex-wrap items-center gap-3 px-4 pt-2 text-sm" role="status">
            {due === 'next7' ? 'استحقاقات اليوم والأيام الستة التالية' : 'متأخرات قبل اليوم'}
            <button className="ao-focus min-h-11 px-2 underline" onClick={() => setActiveTab('unpaid')}>مسح نافذة الاستحقاق</button>
          </div>}
          {(routerId || invoiceStatus === 'CANCELLED' || invoiceStatus === 'OVERDUE') && (
            <p role="status" className="px-4 pt-3 text-xs text-muted-foreground sm:px-5">
              {[routerId && routerId !== 'all' && 'ضمن الشبكة المحددة', invoiceStatus === 'CANCELLED' && 'الفواتير الملغاة فقط',
                invoiceStatus === 'OVERDUE' && 'الفواتير المتأخرة فقط'].filter(Boolean).join(' · ')}
            </p>
          )}
          <div className="flex flex-col gap-2.5 px-4 pt-3 sm:px-5 md:flex-row md:flex-wrap md:items-center">
            <InstallerFilter value={filterInstaller} onChange={setFilterInstaller} className="md:w-56" arabic />
            <label className="flex max-md:min-h-[44px] cursor-pointer select-none items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={groupByInstaller}
                onChange={(e) => toggleGrouping(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-border accent-primary"
              />
              تجميع حسب فني التركيب
            </label>
            <div className="flex flex-wrap items-center gap-1.5 md:ms-auto">
              <span className="text-xs text-muted-foreground">تصدير الفترة</span>
              <input type="date" aria-label="الفترة من" value={exportDateFrom} onChange={e => setExportDateFrom(e.target.value)} className={dateInputClass} />
              <span className="text-xs text-muted-foreground">–</span>
              <input type="date" aria-label="الفترة إلى" value={exportDateTo} onChange={e => setExportDateTo(e.target.value)} className={dateInputClass} />
              <ActionButton size="sm" variant="success" icon={<Download />} onClick={handleExportExcel}>Excel</ActionButton>
              <ActionButton size="sm" variant="danger" icon={<Download />} onClick={handleExportPDF}>PDF</ActionButton>
            </div>
          </div>

          {selectedInvoices.size > 0 && (
            <div className="mx-4 mt-3 flex flex-wrap items-center gap-2 rounded-2xl border border-primary/25 bg-primary/5 p-2 sm:mx-5">
              <span className="px-1.5 text-xs font-semibold text-primary">{selectedInvoices.size} محددة</span>
              <ActionButton size="sm" variant="primary" icon={broadcastMutation.isPending ? <Loader2 className="animate-spin" /> : <MessageCircle />} onClick={handleBroadcastInvoices} disabled={broadcastMutation.isPending}>
                {t('invoices.broadcast')} ({selectedInvoices.size})
              </ActionButton>
            </div>
          )}

          <div className="mt-3 border-t border-border" />
          {groupByInstaller && installerSummary && (
            <InstallerSummaryBar groups={installerSummary} selected={filterInstaller} onSelect={setFilterInstaller} unit="فاتورة" arabic />
          )}

          {/* Table */}
          <div className="overflow-x-auto hidden md:block">
            <Table>
              <TableHeader>
                <TableRow className="text-[11px]">
                  <TableHead className="text-[11px] py-2 w-8">
                    <input
                      type="checkbox"
                      checked={selectedInvoices.size === getFilteredInvoices().length && getFilteredInvoices().length > 0}
                      onChange={toggleSelectAll}
                      className="w-3.5 h-3.5 rounded border-gray-300 text-primary focus:ring-primary"
                    />
                  </TableHead>
                  <TableHead className="text-[11px] py-2">{t('invoices.invoiceNumber')}</TableHead>
                  <TableHead className="text-[11px] py-2 hidden xl:table-cell">{t('invoices.customerId')}</TableHead>
                  <TableHead className="text-[11px] py-2">{t('invoices.customer')}</TableHead>
                  <TableHead className="text-[11px] py-2 hidden lg:table-cell">{t('common.email')}</TableHead>
                  <TableHead className="text-[11px] py-2 hidden lg:table-cell">{t('nav.profile')}</TableHead>
                  <TableHead className="text-[11px] py-2 hidden xl:table-cell">{t('common.area')}</TableHead>
                  {!groupByInstaller && <TableHead className="text-[11px] py-2 hidden lg:table-cell">فني التركيب</TableHead>}
                  <TableHead className="text-[11px] py-2 text-end">{t('invoices.amount')}</TableHead>
                  <TableHead className="text-[11px] py-2">{t('invoices.status')}</TableHead>
                  <TableHead className="text-[11px] py-2 hidden sm:table-cell">{t('invoices.dueDate')}</TableHead>
                  <TableHead className="text-[11px] py-2 text-end">{t('common.actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredInvoices.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={11}>
                      <EmptyState compact title={t('common.noData')} />
                    </TableCell>
                  </TableRow>
                ) : (
                  filteredInvoices.map((invoice, idx) => (
                    <Fragment key={invoice.id}>
                    {isGroupStart(idx) && (
                      <TableRow className="bg-muted/40 hover:bg-muted/40">
                        <TableCell colSpan={11} className="py-1.5">
                          {renderGroupHeading(invoice.user?.installer?.id ?? null)}
                        </TableCell>
                      </TableRow>
                    )}
                    <TableRow className="text-xs">
                      <TableCell className="py-2">
                        <input
                          type="checkbox"
                          checked={selectedInvoices.has(invoice.id)}
                          onChange={() => toggleInvoiceSelection(invoice.id)}
                          className="w-3.5 h-3.5 rounded border-gray-300 text-primary focus:ring-primary"
                        />
                      </TableCell>
                      <TableCell className="py-2 whitespace-nowrap font-mono font-medium text-[11px]">{invoice.invoiceNumber}</TableCell>
                      <TableCell className="py-2 hidden xl:table-cell text-[11px] text-muted-foreground">
                        {invoice.user?.customerId || '-'}
                      </TableCell>
                      <TableCell className="py-2 text-[11px]">
                        <div>
                          <div className="font-medium truncate max-w-[120px]">{invoice.user?.name || invoice.customerName || t('invoices.deleted')}</div>
                          <div className="text-muted-foreground text-[11px] truncate max-w-[120px]">{invoice.user?.phone || invoice.customerPhone || '-'}</div>
                        </div>
                      </TableCell>
                      <TableCell className="py-2 hidden lg:table-cell text-[11px] text-muted-foreground truncate max-w-[150px]">{invoice.user?.email || invoice.customerEmail || '-'}</TableCell>
                      <TableCell className="py-2 hidden lg:table-cell text-[11px] text-muted-foreground">{invoice.user?.profile?.name || '-'}</TableCell>
                      <TableCell className="py-2 hidden xl:table-cell text-[11px] text-muted-foreground">
                        {invoice.user?.area?.name || '-'}
                      </TableCell>
                      {!groupByInstaller && (
                        <TableCell className="py-2 hidden lg:table-cell text-[11px] text-muted-foreground">
                          {invoice.user?.installer?.name || 'غير محدد'}
                        </TableCell>
                      )}
                      <TableCell className="py-2 text-end font-medium text-xs">{formatCurrency(Number(invoice.amount))}</TableCell>
                      <TableCell className="py-2">{getStatusBadge(invoice.status, invoice.activationStatus, invoice.transferPending)}</TableCell>
                      <TableCell className="py-2 hidden sm:table-cell text-[11px] text-muted-foreground">{formatDate(invoice.dueDate)}</TableCell>
                      <TableCell className="py-2 text-end">
                        <div className="flex items-center justify-end gap-1">
                          {!invoice.transferPending && ['PENDING', 'OVERDUE'].includes(invoice.status) && invoice.paymentLink && (
                            <button onClick={() => handleCopyPaymentLink(invoice)} className="p-1 hover:bg-muted rounded" title="نسخ رابط الدفع">
                              {copiedId === invoice.id ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3 text-muted-foreground" />}
                            </button>
                          )}
                          <button onClick={() => setPrintDialogInvoice(invoice)} className="p-1 hover:bg-muted rounded" title="طباعة الفاتورة">
                            <Printer className="h-3 w-3 text-muted-foreground" />
                          </button>
                          <button onClick={() => handleViewDetail(invoice)} className="p-1 hover:bg-muted rounded" title="عرض التفاصيل">
                            <Eye className="h-3 w-3 text-muted-foreground" />
                          </button>
                          {!invoice.transferPending && (invoice.status === 'PENDING' || invoice.status === 'OVERDUE') && invoice.customerPhone && (
                            <button onClick={() => handleSendWhatsApp(invoice)} disabled={isSendingWA(invoice.id)} className="p-1 hover:bg-muted rounded" title="WhatsApp">
                              {isSendingWA(invoice.id) ? <Loader2 className="h-3 w-3 animate-spin" /> : <MessageCircle className="h-3 w-3 text-muted-foreground" />}
                            </button>
                          )}
                          {!invoice.transferPending && (invoice.status === 'PENDING' || invoice.status === 'OVERDUE') && (
                            <button onClick={() => handleMarkAsPaid(invoice)} className="px-1.5 py-0.5 text-[11px] font-medium bg-success text-success-foreground rounded hover:bg-success/90">
                              {t('invoices.markAsPaid')}
                            </button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                    </Fragment>
                  ))
                )}
              </TableBody>
            </Table>
          </div>

          {/* Mobile Card View */}
          <div className="block md:hidden divide-y divide-border">
            {filteredInvoices.length === 0 ? (
              <EmptyState compact title={t('common.noData')} />
            ) : (
              filteredInvoices.map((invoice, idx) => (
                <Fragment key={invoice.id}>
                {isGroupStart(idx) && (
                  <div className="px-3 py-1.5 bg-muted/40">
                    {renderGroupHeading(invoice.user?.installer?.id ?? null)}
                  </div>
                )}
                <div className="p-3 hover:bg-muted/50 transition-colors">
                  <div className="flex items-start justify-between gap-2 min-w-0 mb-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <label className="grid size-[44px] shrink-0 cursor-pointer place-items-center rounded-xl hover:bg-muted">
                        <input
                          type="checkbox"
                          aria-label={`تحديد فاتورة ${invoice.invoiceNumber}`}
                          checked={selectedInvoices.has(invoice.id)}
                          onChange={() => toggleInvoiceSelection(invoice.id)}
                          className="w-4 h-4 rounded border-gray-300 text-primary focus:ring-primary"
                        />
                      </label>
                      <div className="min-w-0">
                        <span className="font-mono text-[11px] font-medium text-foreground">{invoice.invoiceNumber}</span>
                        <div className="flex items-center gap-1.5 mt-0.5">
                          {getStatusBadge(invoice.status, invoice.activationStatus, invoice.transferPending)}
                        </div>
                      </div>
                    </div>
                    <span className="text-sm font-bold text-foreground whitespace-nowrap truncate overflow-hidden">{formatCurrency(Number(invoice.amount))}</span>
                  </div>
                  <div className="space-y-1 text-[11px] ml-6">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">{t('invoices.customer')}:</span>
                      <span className="font-medium text-foreground truncate ml-2">{invoice.user?.name || invoice.customerName || t('invoices.deleted')}</span>
                    </div>
                    {(invoice.user?.customerId) && (
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">معرّف المشترك:</span>
                        <span className="font-mono text-brand-500">{invoice.user.customerId}</span>
                      </div>
                    )}
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">الهاتف:</span>
                      <span className="text-muted-foreground">{invoice.user?.phone || invoice.customerPhone || '-'}</span>
                    </div>
                    {invoice.user?.profile?.name && (
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">{t('nav.profile')}:</span>
                        <span className="text-muted-foreground">{invoice.user.profile.name}</span>
                      </div>
                    )}
                    {invoice.user?.area?.name && (
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">{t('common.area')}:</span>
                        <span className="text-muted-foreground">{invoice.user.area.name}</span>
                      </div>
                    )}
                    {!groupByInstaller && (
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">فني التركيب:</span>
                        <span className="text-muted-foreground">{invoice.user?.installer?.name || 'غير محدد'}</span>
                      </div>
                    )}
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">{t('invoices.dueDate')}:</span>
                      <span className="text-muted-foreground">{formatDate(invoice.dueDate)}</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-1 mt-2 [&_button]:inline-flex [&_button]:items-center [&_button]:justify-center">
                    {!invoice.transferPending && ['PENDING', 'OVERDUE'].includes(invoice.status) && invoice.paymentLink && (
                      <button onClick={() => handleCopyPaymentLink(invoice)} className="p-1.5 hover:bg-muted rounded" title="نسخ رابط الدفع">
                        {copiedId === invoice.id ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5 text-muted-foreground" />}
                      </button>
                    )}
                    <button onClick={() => setPrintDialogInvoice(invoice)} className="p-1.5 hover:bg-muted rounded" title="طباعة الفاتورة">
                      <Printer className="h-3.5 w-3.5 text-muted-foreground" />
                    </button>
                    <button onClick={() => handleViewDetail(invoice)} className="p-1.5 hover:bg-muted rounded" title="عرض التفاصيل">
                      <Eye className="h-3.5 w-3.5 text-muted-foreground" />
                    </button>
                    {!invoice.transferPending && (invoice.status === 'PENDING' || invoice.status === 'OVERDUE') && invoice.customerPhone && (
                      <button onClick={() => handleSendWhatsApp(invoice)} disabled={isSendingWA(invoice.id)} className="p-1.5 hover:bg-muted rounded" title="WhatsApp">
                        {isSendingWA(invoice.id) ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <MessageCircle className="h-3.5 w-3.5 text-muted-foreground" />}
                      </button>
                    )}
                    {!invoice.transferPending && (invoice.status === 'PENDING' || invoice.status === 'OVERDUE') && (
                      <button onClick={() => handleMarkAsPaid(invoice)} className="px-2 py-1 text-[11px] font-medium bg-success text-success-foreground rounded hover:bg-success/90">
                        {t('invoices.markAsPaid')}
                      </button>
                    )}
                  </div>
                </div>
                </Fragment>
              ))
            )}
          </div>

          {/* Pagination Controls */}
          <div className="border-t border-border px-4 py-3 sm:px-5 max-md:[&>div>div]:flex-wrap max-md:[&>div>div]:justify-center max-md:[&_button]:inline-grid max-md:[&_button]:place-items-center">
            <Pagination
              page={currentPage}
              totalPages={totalPages}
              total={totalCount}
              limit={pageSize}
              onPageChange={(target) => {
                setWindowState(invoicesData?.snapshot && target !== 1 ? {
                  target, filters, snapshot: invoicesData.snapshot,
                  after: target === currentPage + 1 ? invoicesData.nextCursor ?? undefined : undefined,
                } : null);
                setCurrentPage(target);
              }}
              disabled={loading}
              pageSizeOptions={[25, 50, 100]}
              onLimitChange={setPageSize}
              alwaysVisible
            />
          </div>
        </div>

        {/* Detail Dialog */}
        <Dialog open={isDetailDialogOpen} onOpenChange={setIsDetailDialogOpen}>
          <DialogContent dir="rtl" className="max-w-md">
            <DialogHeader>
              <DialogTitle className="text-sm">{t('common.details')}</DialogTitle>
              <DialogDescription className="text-xs">{selectedInvoice?.invoiceNumber}</DialogDescription>
            </DialogHeader>
            {selectedInvoice && (
              <div className="space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <p className="text-[11px] text-muted-foreground">{t('invoices.invoiceNumber')}</p>
                    <p className="font-mono font-medium">{selectedInvoice.invoiceNumber}</p>
                  </div>
                  <div>
                    <p className="text-[11px] text-muted-foreground">{t('invoices.status')}</p>
                    <div className="mt-0.5">{getStatusBadge(selectedInvoice.status, selectedInvoice.activationStatus, selectedInvoice.transferPending)}</div>
                  </div>
                </div>
                <div className="border-t pt-3 border-border">
                  <p className="text-[11px] text-muted-foreground">{t('invoices.customer')}</p>
                  <p className="font-medium">{selectedInvoice.user?.name || selectedInvoice.customerName || t('invoices.deleted')}</p>
                  <p className="text-muted-foreground">{selectedInvoice.user?.phone || selectedInvoice.customerPhone || '-'}</p>
                  {(selectedInvoice.user?.email || selectedInvoice.customerEmail) && (
                    <p className="text-muted-foreground text-[11px]">{selectedInvoice.user?.email || selectedInvoice.customerEmail}</p>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <p className="text-[11px] text-muted-foreground">{t('nav.profile')}</p>
                    <p>{selectedInvoice.user?.profile?.name || '-'}</p>
                  </div>
                  <div>
                    <p className="text-[11px] text-muted-foreground">{t('invoices.amount')}</p>
                    <p className="text-base font-bold text-success">{formatCurrency(Number(selectedInvoice.amount))}</p>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <p className="text-[11px] text-muted-foreground">{t('invoices.createdAt')}</p>
                    <p>{formatDate(selectedInvoice.createdAt)}</p>
                  </div>
                  <div>
                    <p className="text-[11px] text-muted-foreground">{t('invoices.dueDate')}</p>
                    <p>{formatDate(selectedInvoice.dueDate)}</p>
                  </div>
                </div>
                {invoicesData?.canReviewCashTopup && selectedInvoice.invoiceType === 'TOPUP' &&
                 selectedInvoice.status === 'PAID' && selectedInvoice.paymentMethod === 'cash' && !selectedInvoice.settlementConfirmedAt && (
                  <CashTopupCorrection key={selectedInvoice.id} invoice={selectedInvoice} onComplete={reference => {
                    setIsDetailDialogOpen(false);
                    for (const path of ['/api/invoices', '/api/invoices/counts', '/api/pppoe/users', '/api/keuangan/transactions', '/api/collector/setoran']) {
                      void queryClient.invalidateQueries({ queryKey: buildQueryKey(path) });
                    }
                    showToast('تم عكس الشحن. مرجع القيد ' + reference, 'success');
                  }} />
                )}
                {!selectedInvoice.transferPending && ['PENDING', 'OVERDUE'].includes(selectedInvoice.status) && selectedInvoice.paymentLink && (
                  <div className="border-t pt-3 border-border">
                    <p className="text-[11px] text-muted-foreground mb-1.5">{t('invoices.paymentLink')}</p>
                    <div className="flex items-center gap-1">
                      <input
                        type="text"
                        value={selectedInvoice.paymentLink}
                        readOnly
                        className="flex-1 px-2 py-1.5 text-[11px] bg-muted border border-border rounded font-mono truncate"
                      />
                      <button onClick={() => handleCopyPaymentLink(selectedInvoice)} className="p-1.5 hover:bg-muted rounded">
                        {copiedId === selectedInvoice.id ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5" />}
                      </button>
                      <button onClick={() => window.open(selectedInvoice.paymentLink!, '_blank')} className="p-1.5 hover:bg-muted rounded" aria-label="فتح في تبويب جديد">
                        <ExternalLink className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
            <DialogFooter>
              <Button onClick={() => setIsDetailDialogOpen(false)} size="sm" className="h-8 text-xs">{t('common.close')}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Print Dialog */}
        <Dialog open={printDialogInvoice !== null} onOpenChange={(open) => { if (!open) setPrintDialogInvoice(null); }}>
          <DialogContent dir="rtl" className="max-w-xs p-0 overflow-y-auto gap-0">
            <div className="h-1 w-full bg-primary" />
            <div className="p-5">
              <DialogHeader className="mb-4">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 rounded-full bg-primary/15 border border-primary/30">
                    <Printer className="w-4 h-4 text-primary" />
                  </div>
                  <div>
                    <DialogTitle className="text-sm font-bold">اختيار نوع الطابعة</DialogTitle>
                    <DialogDescription className="text-[11px] font-mono mt-0.5">
                      {printDialogInvoice?.invoiceNumber}
                    </DialogDescription>
                  </div>
                </div>
              </DialogHeader>
              <div className="flex flex-col gap-3">
                <button
                  onClick={() => { if (printDialogInvoice) { setPrintDialogInvoice(null); handlePrintStandard(printDialogInvoice); } }}
                  className="flex items-center gap-3 w-full px-4 py-3 rounded-xl ao-gradient-primary text-white hover:brightness-110 transition-colors"
                >
                  <FileText className="w-5 h-5 flex-shrink-0" />
                  <div className="text-start">
                    <div className="text-sm font-bold">طابعة عادية</div>
                    <div className="text-[11px] opacity-80">A4 / Letter &mdash; فاتورة كاملة</div>
                  </div>
                </button>
                <button
                  onClick={() => { if (printDialogInvoice) { setPrintDialogInvoice(null); handlePrintThermal(printDialogInvoice); } }}
                  className="flex items-center gap-3 w-full px-4 py-3 rounded-xl bg-card text-foreground border border-border hover:bg-muted transition-colors"
                >
                  <Printer className="w-5 h-5 flex-shrink-0" />
                  <div className="text-start">
                    <div className="text-sm font-bold">طابعة حرارية</div>
                    <div className="text-[11px] opacity-80">58mm / 80mm &mdash; إيصال</div>
                  </div>
                </button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setPrintDialogInvoice(null)}
                  size="sm"
                  className="h-8 text-xs"
                >
                  {t('common.cancel')}
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* Payment Dialog */}
        <Dialog open={isPaymentDialogOpen} onOpenChange={setIsPaymentDialogOpen}>
          <DialogContent dir="rtl" className="max-w-xs p-0 overflow-y-auto gap-0">
            {/* Coloured header strip */}
            <div className="h-1 w-full bg-success" />
            <div className="p-5">
              <DialogHeader className="mb-4">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 rounded-full bg-success/15 border border-success/30">
                    <CheckCircle2 className="w-4 h-4 text-success" />
                  </div>
                  <div>
                    <DialogTitle className="text-sm font-bold">{t('invoices.markAsPaid')}</DialogTitle>
                    <DialogDescription className="text-[11px] font-mono mt-0.5">
                      {selectedInvoice?.invoiceNumber}
                    </DialogDescription>
                  </div>
                </div>
              </DialogHeader>

              <form onSubmit={confirmPayment} className="space-y-3">
                <p className="text-sm font-semibold">تحصيل نقدي · {selectedInvoice?.collectionLabel || 'سداد فاتورة'}</p>
                <div className="rounded-xl border border-border/60 bg-muted/30 divide-y divide-border/40">
                  <div className="flex items-center justify-between px-3.5 py-2.5">
                    <span className="text-[11px] text-muted-foreground">{t('invoices.customer')}</span>
                    <span className="text-xs font-semibold">{selectedInvoice?.user?.name || selectedInvoice?.customerName || t('invoices.deleted')}</span>
                  </div>
                  <div className="flex items-center justify-between px-3.5 py-2.5">
                    <span className="text-[11px] text-muted-foreground">{t('invoices.amount')}</span>
                    <span className="text-sm font-bold text-success">{formatCurrency(Number(selectedInvoice?.amount || 0))}</span>
                  </div>
                </div>

                {collectors.length > 0 && (
                  <div className="space-y-1.5">
                    <label htmlFor="pay-collector" className="text-[11px] font-medium text-muted-foreground">{t('invoices.receivedBy')}</label>
                    <select
                      id="pay-collector"
                      value={payCollectorId}
                      onChange={(e) => setPayCollectorId(e.target.value)}
                      className="w-full h-9 rounded-lg border border-input bg-background px-3 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <option value="">{t('invoices.receivedByNone')}</option>
                      {collectors.map((c) => <option key={c.id} value={c.id}>{c.name || c.username}</option>)}
                    </select>
                    <p className="text-[11px] text-muted-foreground leading-snug">للتحويل البنكي، اعتمد الإثبات من شاشة المراجعة.</p>
                  </div>
                )}

                <div className="flex items-start gap-2 bg-info/10 border border-info/20 rounded-xl px-3 py-2.5">
                  <CheckCircle className="w-3.5 h-3.5 text-info flex-shrink-0 mt-0.5" />
                  <p className="text-[11px] text-info leading-snug">{selectedInvoice?.collectionKind === 'TOPUP'
                    ? 'سيُضاف المبلغ إلى الرصيد مرة واحدة دون تغيير صلاحية الاشتراك.'
                    : selectedInvoice?.collectionKind === 'PACKAGE'
                      ? 'ستتغيّر الباقة مع بقاء تاريخ الانتهاء كما هو.'
                      : selectedInvoice?.collectionKind === 'INSTALLATION'
                        ? 'تُحتسب رسوم التركيب حسب فترة الاشتراك الأولى.'
                        : selectedInvoice?.collectionKind === null
                          ? 'تحتاج هذه الفاتورة إلى مراجعة الإدارة قبل السداد.'
                          : 'تُحتسب الصلاحية حسب دورة الفوترة. يظهر تأخر تفعيل الخدمة في حالة الفاتورة.'}</p>
                </div>

                <div className="flex gap-2 pt-1">
                  <Button type="button" variant="outline" onClick={() => setIsPaymentDialogOpen(false)} disabled={markAsPaidMutation.isPending} size="sm" className="flex-1 h-9 text-xs">
                    {t('common.cancel')}
                  </Button>
                  <Button type="submit" disabled={markAsPaidMutation.isPending || selectedInvoice?.collectionKind === null} size="sm" className="flex-1 h-9 text-xs bg-success hover:bg-success/90 text-white">
                    {markAsPaidMutation.isPending ? <Loader2 className="h-3.5 w-3.5 me-1.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5 me-1.5" />}
                    {t('common.confirm')}
                  </Button>
                </div>
              </form>
            </div>
          </DialogContent>
        </Dialog>

        {/* Generate Invoice Dialog */}
        <Dialog open={showGenerateDialog} onOpenChange={(open) => { if (!open) { setShowGenerateDialog(false); setGenResult(null); } }}>
          <DialogContent dir="rtl" className="max-w-sm p-0 overflow-y-auto gap-0">
            <div className="h-1 w-full bg-blue-500" />
            <div className="p-5">
              <DialogHeader className="mb-4">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 rounded-full bg-primary/15 border border-primary/30">
                    <PlusSquare className="w-4 h-4 text-primary" />
                  </div>
                  <div>
                    <DialogTitle className="text-sm font-bold">إنشاء الفواتير يدويًا</DialogTitle>
                    <DialogDescription className="text-[11px] mt-0.5">
                      إنشاء الفواتير للمشتركين بالدفع الآجل والمسبق
                    </DialogDescription>
                  </div>
                </div>
              </DialogHeader>

              {genResult ? (
                /* Result view */
                <div className="space-y-3">
                  <div className={`rounded-xl border p-3 ${genResult.errors.length === 0 ? 'border-success/30 bg-success/10' : 'border-warning/30 bg-warning/10'}`}>
                    <p className="text-xs font-semibold mb-2">{genResult.message}</p>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <div className="text-center">
                        <p className="text-lg font-bold text-success">{genResult.generated}</p>
                        <p className="text-[11px] text-muted-foreground">تم الإنشاء</p>
                      </div>
                      <div className="text-center">
                        <p className="text-lg font-bold text-muted-foreground">{genResult.skipped}</p>
                        <p className="text-[11px] text-muted-foreground">تم التجاوز</p>
                      </div>
                      <div className="text-center">
                        <p className="text-lg font-bold text-destructive">{genResult.errors.length}</p>
                        <p className="text-[11px] text-muted-foreground">فشل</p>
                      </div>
                    </div>
                  </div>
                  {genResult.errors.length > 0 && (
                    <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 max-h-32 overflow-y-auto">
                      <p className="text-[11px] font-semibold text-destructive mb-1.5">تفاصيل الأخطاء:</p>
                      {genResult.errors.map((e, i) => (
                        <p key={i} className="text-[11px] text-muted-foreground"><span className="font-mono text-foreground">{e.username}</span>: {e.error}</p>
                      ))}
                    </div>
                  )}
                  <div className="flex gap-2 pt-1">
                    <Button type="button" variant="outline" size="sm" className="flex-1 h-9 text-xs" onClick={() => setGenResult(null)}>
                      توليد مجددًا
                    </Button>
                    <Button type="button" size="sm" className="flex-1 h-9 text-xs" onClick={() => setShowGenerateDialog(false)}>
                      تم
                    </Button>
                  </div>
                </div>
              ) : (
                /* Form view */
                <div className="space-y-3">
                  {/* Scope toggle */}
                  <div>
                    <label className="text-[11px] font-medium text-muted-foreground mb-1.5 block">النطاق</label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => { setGenScope('all'); setGenUserId(''); setGenUserSearch(''); setGenUsers([]); }}
                        className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-xs transition ${genScope === 'all' ? 'border-primary bg-primary/10 text-primary font-medium' : 'border-border text-muted-foreground hover:border-border/80'}`}
                      >
                        <Users className="w-3.5 h-3.5 flex-shrink-0" />جميع المشتركين
                      </button>
                      <button
                        type="button"
                        onClick={() => setGenScope('single')}
                        className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-xs transition ${genScope === 'single' ? 'border-primary bg-primary/10 text-primary font-medium' : 'border-border text-muted-foreground hover:border-border/80'}`}
                      >
                        <UserIcon className="w-3.5 h-3.5 flex-shrink-0" />مشترك واحد
                      </button>
                    </div>
                  </div>

                  {/* User search (single mode) */}
                  {genScope === 'single' && (
                    <div>
                      <label className="text-[11px] font-medium text-muted-foreground mb-1 block">بحث عن مشترك</label>
                      <div className="relative">
                        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                        <input
                          type="text"
                          placeholder="الاسم / اسم المستخدم / رقم الهاتف…"
                          value={genUserSearch}
                          onChange={e => { setGenUserSearch(e.target.value); setGenUserId(''); searchUsersForGenerate(e.target.value); }}
                          className="w-full pl-8 pr-3 py-2 text-xs bg-muted/50 border border-border rounded-xl focus:outline-none focus:border-primary/60"
                        />
                      </div>
                      {genLoadingUsers && <p className="text-[11px] text-muted-foreground mt-1">جارٍ البحث…</p>}
                      {genUsers.length > 0 && !genUserId && (
                        <div className="mt-1 rounded-xl border border-border bg-card shadow-lg max-h-36 overflow-y-auto">
                          {genUsers.map(u => (
                            <button
                              key={u.id}
                              type="button"
                              onClick={() => { setGenUserId(u.id); setGenUserSearch(`${u.name} (${u.username})`); setGenUsers([]); }}
                              className="w-full flex items-start gap-2 px-3 py-2 hover:bg-muted/50 text-start border-b border-border/40 last:border-0"
                            >
                              <div className="min-w-0">
                                <p className="text-xs font-medium truncate">{u.name}</p>
                                <p className="text-[11px] text-muted-foreground font-mono">{u.username} · {u.profile?.name || '-'}</p>
                              </div>
                            </button>
                          ))}
                        </div>
                      )}
                      {genUserId && (
                        <p className="text-[11px] text-success mt-1">✓ تم اختيار المشترك</p>
                      )}
                    </div>
                  )}

                  {/* Month picker */}
                  <div>
                    <label className="text-[11px] font-medium text-muted-foreground mb-1 block">شهر الفوترة</label>
                    <input
                      type="month"
                      value={genMonth}
                      onChange={e => setGenMonth(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-muted/50 border border-border rounded-xl focus:outline-none focus:border-primary/60"
                    />
                  </div>

                  {/* Options */}
                  <div className="space-y-2">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={genSkipExisting}
                        onChange={e => setGenSkipExisting(e.target.checked)}
                        className="rounded border-border"
                      />
                      <span className="text-xs">تجاوز الفاتورة الموجودة لهذا الشهر</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={genSendWa}
                        onChange={e => setGenSendWa(e.target.checked)}
                        className="rounded border-border"
                      />
                      <span className="text-xs">إرسال إشعار واتساب بعد الإنشاء</span>
                    </label>
                  </div>

                  {genScope === 'all' && (
                    <div className="flex items-start gap-2 bg-primary/10 border border-primary/20 rounded-xl px-3 py-2.5">
                      <AlertCircle className="w-3.5 h-3.5 text-primary flex-shrink-0 mt-0.5" />
                      <p className="text-[11px] text-primary leading-snug">
                        إنشاء الفواتير <strong>لجميع المشتركين النشطين (الدفع الآجل والمسبق)</strong>. يتم تجاوز المشتركين الذين لديهم فاتورة للشهر المحدد وفق الإعداد أعلاه.
                      </p>
                    </div>
                  )}

                  <div className="flex gap-2 pt-1">
                    <Button type="button" variant="outline" size="sm" className="flex-1 h-9 text-xs" onClick={() => setShowGenerateDialog(false)} disabled={generateMutation.isPending}>
                      إلغاء
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      className="flex-1 h-9 text-xs"
                      onClick={handleGenerate}
                      disabled={generateMutation.isPending || (genScope === 'single' && !genUserId)}
                    >
                      {generateMutation.isPending ? <><Loader2 className="h-3.5 w-3.5 me-1.5 animate-spin" />جارٍ الإنشاء…</> : <><PlusSquare className="h-3.5 w-3.5 me-1.5" />إنشاء الفواتير</>}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </div>
  );
}
