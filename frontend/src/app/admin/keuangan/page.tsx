"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { Fragment, useEffect, useState, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { showSuccess, showError, showConfirm } from "@/lib/sweetalert";
import { formatWIB, todayWIBStr } from "@/lib/timezone";
import { useTranslation } from "@/hooks/useTranslation";
import { apiAdmin, buildUrl } from "@/lib/api";
import { InstallerFilter, InstallerSummaryBar, groupHeading, type InstallerGroup } from "@/components/InstallerFilter";
import { PageHeader, StatCard, ActionButton, SearchField, Chip, fieldClass, Skeleton, SkeletonRows } from '@/components/ao';
import { INSTALLER_UNSET_LABEL } from "@/lib/api/installers";
import { useApiQuery, useApiMutation, useQueryClient, buildQueryKey } from "@/lib/api/hooks";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Loader2,
  TrendingUp,
  TrendingDown,
  Wallet,
  Plus,
  Edit,
  Trash2,
  Filter,
  Download,
  Calendar,
  Tag,
  Inbox,
} from "lucide-react";

interface Category {
  id: string;
  name: string;
  type: "INCOME" | "EXPENSE";
  description: string | null;
  _count?: { transactions: number };
}

interface Transaction {
  id: string;
  categoryId: string;
  type: "INCOME" | "EXPENSE";
  amount: number;
  description: string;
  date: string;
  reference: string | null;
  notes: string | null;
  category: Category;
  /** Customer behind the row (resolved from the reference); null = not a customer row. */
  pppoeUser?: { id: string; name: string; username: string; installer: { id: string; name: string } | null } | null;
}

interface Stats {
  totalIncome: number;
  totalExpense: number;
  balance: number;
  incomeCount: number;
  expenseCount: number;
  pppoeIncome?: number;
  pppoeCount?: number;
  hotspotIncome?: number;
  hotspotCount?: number;
  installIncome?: number;
  installCount?: number;
  otherIncome?: number;
}

interface TransactionsListResponse {
  success: boolean;
  transactions: Transaction[];
  stats: Stats;
  resultStats?: Stats;
  total: number;
  installerSummary?: InstallerGroup[];
}

interface CategoriesListResponse {
  success: boolean;
  categories: Category[];
}

interface KeuanganActionResponse {
  success: boolean;
  message?: string;
  error?: string;
}

interface KeuanganExportResponse {
  transactions?: Transaction[];
  stats?: Stats;
}

export default function KeuanganPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [filterType, setFilterType] = useState("all");
  const [filterCategory, setFilterCategory] = useState("all");

  // Default: show all transactions (no date filter)
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");

  const [searchQuery, setSearchQuery] = useState("");
  // '' = semua instalatur, 'none' = belum ditentukan, else installer id
  const [filterInstaller, setFilterInstaller] = useState("");
  const [groupByInstaller, setGroupByInstaller] = useState(true);
  useEffect(() => {
    try { if (localStorage.getItem("keuangan.groupByInstaller") === "0") setGroupByInstaller(false); } catch { /* storage unavailable */ }
  }, []);
  const toggleGrouping = (on: boolean) => {
    setGroupByInstaller(on);
    try { localStorage.setItem("keuangan.groupByInstaller", on ? "1" : "0"); } catch { /* storage unavailable */ }
  };
  const [debouncedSearch, setDebouncedSearch] = useState("");

  const [isTransactionDialogOpen, setIsTransactionDialogOpen] = useState(false);
  const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null);
  const [transactionForm, setTransactionForm] = useState({
    categoryId: "",
    type: "INCOME" as "INCOME" | "EXPENSE",
    amount: "",
    description: "",
    date: todayWIBStr(),
    reference: "",
    notes: "",
  });

  const [isCategoryDialogOpen, setIsCategoryDialogOpen] = useState(false);
  const [categoryForm, setCategoryForm] = useState({
    name: "",
    type: "INCOME" as "INCOME" | "EXPENSE",
    description: "",
  });

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // ─── React Query: Categories (rarely change - 5min stale) ─────────────────────
  const { data: categoriesData } = useApiQuery<CategoriesListResponse>("/api/keuangan/categories", { staleTime: 5 * 60 * 1000 });

  // The result pages, export and bulk action share one serialized filter.
  const params = new URLSearchParams();
  if (filterType !== "all") params.set("type", filterType);
  if (filterCategory !== "all") params.set("categoryId", filterCategory);
  if (startDate && endDate) {
    params.set("startDate", startDate);
    params.set("endDate", endDate);
  }
  if (debouncedSearch) params.set("search", debouncedSearch);
  if (filterInstaller) params.set("installerId", filterInstaller);
  if (groupByInstaller) params.set("groupBy", "installer");
  const filters = params.toString();
  const ledger = useInfiniteQuery({
    queryKey: ["/api/keuangan/transactions", "pages", filters],
    initialPageParam: 1,
    queryFn: async ({ pageParam, signal }) => {
      const result = await apiAdmin<TransactionsListResponse>(
        `/api/keuangan/transactions?page=${pageParam}&limit=50&${filters}`, { signal, cache: "no-store" }
      );
      if (!result.success || !Array.isArray(result.transactions) || !result.stats ||
          !Number.isSafeInteger(result.total) || result.total < 0 ||
          ![result.stats.totalIncome, result.stats.totalExpense, result.stats.balance].every(Number.isFinite)) {
        throw new Error("تعذر التحقق من بيانات الحركات");
      }
      return result;
    },
    getNextPageParam: (last, pages) => last.transactions.length === 50 && pages.length * 50 < last.total
      ? pages.length + 1 : undefined,
    retry: false,
    gcTime: 0,
  });
  const { isFetching, isFetchingNextPage: loadingMore, hasNextPage: hasMore, fetchNextPage } = ledger;
  const transactionsData = ledger.data?.pages[0];
  const transactions = ledger.data?.pages.flatMap(p => p.transactions) ?? [];
  const blocked = isFetching || ledger.isError || !transactionsData || searchQuery !== debouncedSearch ||
    !!startDate !== !!endDate || (startDate !== "" && endDate < startDate);
  const selectionVersion = useRef(0);
  useEffect(() => {
    selectionVersion.current++;
    setSelectedIds(new Set());
    return () => { selectionVersion.current++; };
  }, [filters, searchQuery, startDate, endDate, transactionsData]);
  useEffect(() => {
    if (!hasMore || blocked) return;
    const scroll = () => {
      if (window.innerHeight + document.documentElement.scrollTop >= document.documentElement.offsetHeight - 100) {
        void fetchNextPage({ cancelRefetch: false });
      }
    };
    window.addEventListener("scroll", scroll);
    return () => window.removeEventListener("scroll", scroll);
  }, [fetchNextPage, hasMore, blocked]);
  const categories = categoriesData?.categories || [];
  const stats = transactionsData?.resultStats ?? transactionsData?.stats ?? {
    totalIncome: 0,
    totalExpense: 0,
    balance: 0,
    incomeCount: 0,
    expenseCount: 0,
  };
  const total = transactionsData?.total || 0;
  const installerSummary = transactionsData?.installerSummary;

  // Grouped list: a heading wherever the group changes. Groups come from the
  // server in order, so a group continues seamlessly into the next loaded page.
  const groupKey = (tx: Transaction) => (tx.pppoeUser ? tx.pppoeUser.installer?.id ?? "none" : "not-customer");
  const isGroupStart = (idx: number) =>
    groupByInstaller && (idx === 0 || groupKey(transactions[idx]) !== groupKey(transactions[idx - 1]));
  const renderGroupHeading = (tx: Transaction) => {
    const h = groupHeading(installerSummary, { installerId: tx.pppoeUser?.installer?.id ?? null, notCustomer: !tx.pppoeUser });
    return (
      <div className="flex items-baseline justify-between gap-2">
        <span className={`text-[11px] font-semibold ${tx.pppoeUser?.installer ? "text-foreground" : "text-muted-foreground"}`}>{h.name}</span>
        <span className="text-[11px] text-muted-foreground tabular-nums">{h.detail}</span>
      </div>
    );
  };
  const installerOf = (tx: Transaction) =>
    tx.pppoeUser ? tx.pppoeUser.installer?.name || INSTALLER_UNSET_LABEL : "معاملة غير مرتبطة بمشترك";

  // ─── React Query: Mutations ──────────────────────────────────────────────────
  const createTransactionMutation = useApiMutation<KeuanganActionResponse>("/api/keuangan/transactions", {
    method: "POST",
    invalidateQueries: [buildQueryKey("/api/keuangan/transactions")],
  });
  const updateTransactionMutation = useApiMutation<KeuanganActionResponse>("/api/keuangan/transactions", {
    method: "PUT",
    invalidateQueries: [buildQueryKey("/api/keuangan/transactions")],
  });
  const createCategoryMutation = useApiMutation<KeuanganActionResponse>("/api/keuangan/categories", {
    method: "POST",
    invalidateQueries: [buildQueryKey("/api/keuangan/transactions"), buildQueryKey("/api/keuangan/categories")],
  });

  const toggleSelect = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };
  const toggleSelectAll = () => {
    if (selectedIds.size === transactions.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(transactions.map(tx => tx.id)));
    }
  };
  const clearSelection = () => setSelectedIds(new Set());

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery), 500);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const handleAddTransaction = () => {
    setEditingTransaction(null);
    setTransactionForm({
      categoryId: "",
      type: "INCOME",
      amount: "",
      description: "",
      date: todayWIBStr(),
      reference: "",
      notes: "",
    });
    setIsTransactionDialogOpen(true);
  };

  const handleEditTransaction = (transaction: Transaction) => {
    setEditingTransaction(transaction);
    setTransactionForm({
      categoryId: transaction.categoryId,
      type: transaction.type,
      amount: transaction.amount.toString(),
      description: transaction.description,
      date: formatWIB(new Date(transaction.date), 'yyyy-MM-dd'),
      reference: transaction.reference || "",
      notes: transaction.notes || "",
    });
    setIsTransactionDialogOpen(true);
  };

  const handleSaveTransaction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transactionForm.categoryId || !transactionForm.amount || !transactionForm.description) {
      await showError(t('common.fillAllRequiredFields'));
      return;
    }

    try {
      const body = editingTransaction ? { id: editingTransaction.id, ...transactionForm } : transactionForm;
      const mutation = editingTransaction ? updateTransactionMutation : createTransactionMutation;
      const data = await mutation.mutateAsync(body);

      if (data.success) {
        await showSuccess(data.message || '');
        setIsTransactionDialogOpen(false);
        clearSelection();
      } else {
        await showError(data.error || '');
      }
    } catch (error: unknown) {
      await showError((error instanceof Error ? error.message : String(error)) || t('keuangan.failedSaveTransaction'));
    }
  };

  const handleDeleteTransaction = async (transaction: Transaction) => {
    if (blocked) return;
    const version = selectionVersion.current;
    const confirmed = await showConfirm(`حذف الحركة «${transaction.description}» بقيمة ${formatCurrency(transaction.amount)}؟`, "حذف");
    if (!confirmed || version !== selectionVersion.current) return;

    try {
      const data = await apiAdmin<KeuanganActionResponse>(`/api/keuangan/transactions?id=${transaction.id}`, { method: "DELETE" });

      if (data.success) {
        await showSuccess(data.message || '');
        clearSelection();
        queryClient.invalidateQueries({ queryKey: ["/api/keuangan/transactions"] });
      } else {
        await showError(data.error || '');
      }
    } catch (error: unknown) {
      await showError((error instanceof Error ? error.message : String(error)) || t('keuangan.failedDeleteTransaction'));
    }
  };

  const handleBulkDelete = async () => {
    if (blocked || !selectedIds.size) return;
    const rows = transactions.filter(row => selectedIds.has(row.id));
    if (rows.length !== selectedIds.size) return clearSelection();
    const version = selectionVersion.current;
    const amount = rows.reduce((sum, row) => sum + Number(row.amount), 0);
    const confirmed = await showConfirm(`حذف ${rows.length} حركة محددة بإجمالي ${formatCurrency(amount)}؟`, "حذف");
    if (!confirmed || version !== selectionVersion.current) return;
    try {
      const ids = Array.from(selectedIds).join(",");
      const data = await apiAdmin<KeuanganActionResponse>(`/api/keuangan/transactions?ids=${encodeURIComponent(ids)}`, { method: "DELETE" });
      if (data.success) {
        await showSuccess(data.message || '');
        clearSelection();
        queryClient.invalidateQueries({ queryKey: ["/api/keuangan/transactions"] });
      } else {
        await showError(data.error || '');
      }
    } catch (error: unknown) {
      await showError((error instanceof Error ? error.message : String(error)) || t('keuangan.failedDeleteTransaction'));
    }
  };

  const handleDeleteByFilter = async () => {
    if (blocked || !total) return;
    const version = selectionVersion.current;
    try {
      const preview = await apiAdmin<{count: number; income: number; expense: number; revision: string}>(
        `/api/keuangan/transactions?previewDelete=true&${filters}`, { cache: 'no-store' });
      if (version !== selectionVersion.current) return;
      if (total !== preview.count || preview.income !== stats.totalIncome || preview.expense !== stats.totalExpense ||
          !/^[a-f0-9]{64}$/.test(preview.revision)) {
        await ledger.refetch();
        return showError('تغيّرت النتائج. راجع الحركات مجددًا قبل الحذف.');
      }
      const confirmed = await showConfirm(
        `حذف كل الحركات المطابقة للتصفية في جميع الصفحات؟ العدد ${total}، الإيرادات ${formatCurrency(preview.income)}، المصروفات ${formatCurrency(preview.expense)}. لا يمكن التراجع.`, 'حذف الكل');
      if (!confirmed || version !== selectionVersion.current) return;
      const url = `/api/keuangan/transactions?filterDelete=true&expectedCount=${total}&${filters}`;
      const data = await apiAdmin<KeuanganActionResponse>(url, {
        method: 'DELETE', headers: { 'X-Ledger-Revision': preview.revision },
      });
      if (data.success) {
        await showSuccess(data.message || 'تم الحذف');
        clearSelection();
        queryClient.invalidateQueries({ queryKey: ["/api/keuangan/transactions"] });
      } else {
        await showError(data.error || 'تعذّر الحذف');
      }
    } catch (error) {
      void ledger.refetch();
      await showError(error instanceof Error ? error.message : t('keuangan.failedDeleteTransaction'));
    }
  };

  const handleAddCategory = () => {
    setCategoryForm({ name: "", type: "INCOME", description: "" });
    setIsCategoryDialogOpen(true);
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!categoryForm.name) {
      await showError(t('keuangan.categoryNameRequired'));
      return;
    }

    try {
      const data = await createCategoryMutation.mutateAsync(categoryForm);

      if (data.success) {
        await showSuccess(data.message || '');
        setIsCategoryDialogOpen(false);
        clearSelection();
      } else {
        await showError(data.error || '');
      }
    } catch (error: unknown) {
      await showError((error instanceof Error ? error.message : String(error)) || t('keuangan.failedSaveCategory'));
    }
  };

  const formatCurrency = (amount: number) =>
    `${new Intl.NumberFormat("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(Math.round(Number(amount) || 0))} ر.ي`;

  const formatDate = (date: string) => formatWIB(new Date(date), "d MMM yyyy");

  const resetFilters = () => {
    setFilterType("all");
    setFilterCategory("all");
    setStartDate("");
    setEndDate("");
    setSearchQuery("");
    setFilterInstaller("");
  };

  const setQuickDate = (type: "thisMonth" | "lastMonth" | "thisYear") => {
    // The accounting date advances at 21:00 UTC in Asia/Aden.
    const now = new Date(todayWIBStr() + 'T00:00:00Z');
    let start: Date, end: Date;
    if (type === "thisMonth") {
      start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
      end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0));
    } else if (type === "lastMonth") {
      start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
      end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));
    } else {
      start = new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
      end = new Date(Date.UTC(now.getUTCFullYear(), 11, 31));
    }
    setStartDate(formatWIB(start, 'yyyy-MM-dd'));
    setEndDate(formatWIB(end, 'yyyy-MM-dd'));
  };

  const handleExport = async (format: "excel" | "pdf") => {
    try {
      const url = `/api/keuangan/export?format=${format}&${filters}`;
      if (format === "excel") {
        const res = await fetch(buildUrl(url), { credentials: 'include' });
        if (!res.ok) { await showError(t('keuangan.exportFailed')); return; }
        const blob = await res.blob();
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        const suffix = startDate && endDate ? `${startDate}-${endDate}` : "الكل";
        a.download = `الحركات-المالية-${suffix}.xlsx`;
        a.click();
        URL.revokeObjectURL(a.href);
      } else {
        const data = await apiAdmin<KeuanganExportResponse>(url);
        if (data.transactions && data.stats) generatePDF(data.transactions, data.stats);
        else await showError(t('keuangan.exportFailed'));
      }
    } catch (error: unknown) {
      await showError((error instanceof Error ? error.message : String(error)) || t('keuangan.exportFailed'));
    }
  };

  const generatePDF = async (transactions: Transaction[], stats: Stats) => {
    const jsPDF = (await import("jspdf")).default;
    const autoTable = (await import("jspdf-autotable")).default;
    const doc = new jsPDF();

    doc.setFontSize(14);
    doc.text(t('keuangan.pdfTitle'), 14, 15);
    doc.setFontSize(9);
    doc.text(`الفترة: ${formatDate(startDate)} - ${formatDate(endDate)}`, 14, 21);

    const tableData = transactions.map((tx) => [formatDate(tx.date), tx.description, tx.category.name, installerOf(tx), tx.type, formatCurrency(tx.amount)]);
    autoTable(doc, { head: [[t('keuangan.pdfDate'), t('keuangan.pdfDescription'), t('keuangan.pdfCategory'), 'فنّي التركيب', t('keuangan.pdfType'), t('keuangan.pdfAmount')]], body: tableData, startY: 26, styles: { fontSize: 8 } });

    // jspdf-autotable adds lastAutoTable to the doc instance at runtime
    const finalY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;
    doc.setFontSize(9);
    doc.setFont("helvetica", "bold");
    doc.text(`${t('keuangan.pdfIncome')} ${formatCurrency(stats.totalIncome)}`, 14, finalY);
    doc.text(`${t('keuangan.pdfExpense')} ${formatCurrency(stats.totalExpense)}`, 14, finalY + 5);
    doc.text(`${t('keuangan.pdfBalance')} ${formatCurrency(stats.balance)}`, 14, finalY + 10);
    doc.save(`${t('keuangan.pdfFilenamePrefix')}${startDate}-${endDate}.pdf`);
  };

  if (ledger.isError && !ledger.isFetchNextPageError) {
    return (
      <div role="alert" className="ao-card p-5 space-y-3">
        <h2 className="font-semibold">تعذّر تحميل الحركات المالية</h2>
        {ledger.dataUpdatedAt > 0 && <p>فشل التحديث. آخر قراءة ناجحة في {new Date(ledger.dataUpdatedAt).toLocaleString("ar-YE", {timeZone: "Asia/Aden"})}</p>}
        <p>الرصيد والإجماليات غير متاحة حاليًا. تحقّق من الاتصال ثم أعد المحاولة.</p>
        <Button disabled={isFetching} onClick={() => void ledger.refetch()}>إعادة المحاولة</Button>
        <Button variant="outline" onClick={resetFilters}>إعادة ضبط التصفية</Button>
      </div>
    );
  }
  if (ledger.isPending) {
    return (
      <div className="space-y-6" aria-busy="true">
        <div className="space-y-2"><Skeleton className="h-7 w-52" /><Skeleton className="h-4 w-40" /></div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
          {[0, 1, 2].map((i) => <Skeleton key={i} className="h-[124px] rounded-[18px]" />)}
        </div>
        <div className="ao-card p-4 sm:p-5"><SkeletonRows rows={6} /></div>
      </div>
    );
  }

  return (
    <div>
      <div className="space-y-5 sm:space-y-6">
      <PageHeader
        icon={<Wallet />}
        title={t('keuangan.title')}
        description={t('keuangan.transactions')}
        actions={
          <>
            <ActionButton icon={<Tag />} onClick={handleAddCategory}>{t('keuangan.category')}</ActionButton>
            <ActionButton variant="primary" icon={<Plus />} onClick={handleAddTransaction}>{t('keuangan.addTransaction')}</ActionButton>
          </>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <h2 className="font-semibold">{transactionsData?.resultStats ? "إجمالي النتائج المطابقة" : "إجمالي الفترة"}</h2>
        {transactionsData?.resultStats && (debouncedSearch || filterType !== 'all' || filterCategory !== 'all') && (
          <span className="text-muted-foreground">
            رصيد الفترة لكل الفئات ضمن نطاق الفني {formatCurrency(transactionsData.stats.balance)}
          </span>
        )}
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
        <StatCard
          title={t('keuangan.income')}
          value={formatCurrency(stats.totalIncome)}
          icon={<TrendingUp />}
          tone="emerald"
          hint={`${stats.incomeCount} حركة`}
          footer={
            <div className="space-y-1">
              <div className="flex justify-between gap-2"><span className="text-muted-foreground">{t('keuangan.pppoeLabel')}</span><span className="truncate font-medium tabular-nums text-foreground">{formatCurrency(stats.pppoeIncome || 0)}</span></div>
              <div className="flex justify-between gap-2"><span className="text-muted-foreground">{t('keuangan.hotspotLabel')}</span><span className="truncate font-medium tabular-nums text-foreground">{formatCurrency(stats.hotspotIncome || 0)}</span></div>
              <div className="flex justify-between gap-2"><span className="text-muted-foreground">{t('keuangan.installLabel')}</span><span className="truncate font-medium tabular-nums text-foreground">{formatCurrency(stats.installIncome || 0)}</span></div>
              {!!stats.otherIncome && <div className="flex justify-between gap-2"><span>إيرادات أخرى</span><span>{formatCurrency(stats.otherIncome)}</span></div>}
            </div>
          }
        />
        <StatCard title={t('keuangan.expense')} value={formatCurrency(stats.totalExpense)} icon={<TrendingDown />} tone="red" hint={`${stats.expenseCount} حركة`} />
        <StatCard title={t('keuangan.balance')} value={formatCurrency(stats.balance)} icon={<Wallet />} tone={stats.balance >= 0 ? 'blue' : 'amber'} hint={`${t('keuangan.income')} - ${t('keuangan.expense')}`} />
      </div>

      {/* Daftar transaksi: filter, ekspor, aksi massal, tabel */}
      <div className="ao-card min-w-0 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-4 sm:px-5">
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold text-foreground">{t('keuangan.transactions')}</h2>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <ActionButton size="sm" variant="success" icon={<Download />} onClick={() => handleExport("excel")} disabled={blocked || !startDate || !endDate} title={!startDate || !endDate ? 'حدد تاريخ البداية والنهاية للتصدير' : undefined}>Excel</ActionButton>
            <ActionButton size="sm" variant="danger" icon={<Download />} onClick={() => handleExport("pdf")} disabled={blocked || !startDate || !endDate} title={!startDate || !endDate ? 'حدد تاريخ البداية والنهاية للتصدير' : undefined}>PDF</ActionButton>
          </div>
        </div>

        <div className="space-y-2.5 px-4 pt-3 sm:px-5">
          <div className="ao-chip-row flex items-center gap-1.5">
            {["thisMonth", "lastMonth", "thisYear"].map((tp) => (
              <Chip key={tp} onClick={() => setQuickDate(tp as "thisMonth" | "lastMonth" | "thisYear")}>
                {tp === "thisMonth" ? t('time.thisMonth') : tp === "lastMonth" ? t('time.lastMonth') : t('time.thisYear')}
              </Chip>
            ))}
            <ActionButton size="sm" variant="ghost" icon={<Filter />} onClick={resetFilters} className="ml-auto">{t('common.reset')}</ActionButton>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            <SearchField value={searchQuery} onChange={setSearchQuery} placeholder={t('keuangan.searchPlaceholder')} className="col-span-2 sm:col-span-3 lg:col-span-1" />
            <select aria-label="النوع" value={filterType} onChange={(e) => setFilterType(e.target.value)} className={fieldClass}>
              <option value="all">{t('common.all')}</option>
              <option value="INCOME">{t('keuangan.income')}</option>
              <option value="EXPENSE">{t('keuangan.expense')}</option>
            </select>
            <select aria-label={t('common.category')} value={filterCategory} onChange={(e) => setFilterCategory(e.target.value)} className={fieldClass}>
              <option value="all">{t('common.all')} {t('common.category')}</option>
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>{cat.name}</option>
              ))}
            </select>
            <input type="date" aria-label="تاريخ البداية" value={startDate} onChange={(e) => setStartDate(e.target.value)} className={fieldClass} />
            <input type="date" aria-label="تاريخ النهاية" value={endDate} onChange={(e) => setEndDate(e.target.value)} className={fieldClass} />
            <InstallerFilter value={filterInstaller} onChange={setFilterInstaller} className="col-span-2 sm:col-span-1" />
          </div>
          <label className="flex w-fit cursor-pointer select-none items-center gap-2 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={groupByInstaller}
              onChange={(e) => toggleGrouping(e.target.checked)}
              className="h-3.5 w-3.5 accent-primary"
            />
            تجميع حسب فنّي التركيب
          </label>
          {filterInstaller && (
            <p className="text-xs text-muted-foreground">
              تشمل معاملات المشتركين المرتبطين بهذا الفني فقط، دون المصروفات أو المعاملات غير المرتبطة بمشترك.
            </p>
          )}
        </div>
        <div className="mt-3 border-t border-border" />

        {groupByInstaller && installerSummary && (
          <InstallerSummaryBar groups={installerSummary} selected={filterInstaller} onSelect={setFilterInstaller} unit="معاملة" />
        )}

        {/* Bulk Action Toolbar */}
        {!blocked && (selectedIds.size > 0 || transactions.length > 0) && (
          <div className="px-3 py-2 bg-muted/50 border-b border-border flex flex-wrap items-center gap-2">
            <label className="flex min-h-[44px] items-center gap-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={transactions.length > 0 && selectedIds.size === transactions.length}
                onChange={toggleSelectAll}
                className="w-[24px] h-[24px] focus-visible:ring-2 accent-primary cursor-pointer"
              />
              <span className="text-[11px] text-muted-foreground">
                {selectedIds.size > 0 ? `تم تحديد ${selectedIds.size}` : 'تحديد الكل'}
              </span>
            </label>
            {selectedIds.size > 0 && (
              <>
                <button
                  onClick={handleBulkDelete}
                  className="min-h-[44px] focus-visible:ring-2 px-3 text-sm bg-destructive text-destructive-foreground rounded hover:bg-destructive/90 flex items-center gap-1"
                >
                  <Trash2 className="w-3 h-3" />
                  حذف المحدد ({selectedIds.size})
                </button>
                <button
                  onClick={clearSelection}
                  className="min-h-[44px] focus-visible:ring-2 px-3 text-sm bg-muted text-muted-foreground rounded hover:bg-muted/80"
                >
                  إلغاء
                </button>
              </>
            )}
            <button
              onClick={handleDeleteByFilter}
              className="ms-auto min-h-[44px] focus-visible:ring-2 px-3 text-sm border border-destructive/50 text-destructive rounded hover:bg-destructive/10 flex items-center gap-1"
            >
              <Trash2 className="w-3 h-3" />
              حذف حسب التصفية ({total})
            </button>
          </div>
        )}

        {/* Mobile Card View */}
        <div className="block sm:hidden divide-y divide-border">
          {transactions.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              <Inbox className="w-8 h-8 mx-auto mb-2 opacity-40" />
              <p className="text-xs">{t('common.noData')}</p>
            </div>
          ) : (
            transactions.map((tx, idx) => (
              <Fragment key={tx.id}>
              {isGroupStart(idx) && <div className="px-3 py-1.5 bg-muted/40">{renderGroupHeading(tx)}</div>}
              <div className={`p-3 space-y-2 active:bg-muted transition-colors ${selectedIds.has(tx.id) ? 'bg-primary/5' : ''}`}>
                <div className="flex items-start justify-between gap-2 min-w-0">
                  <label className="flex items-center gap-2 cursor-pointer flex-1 min-w-0">
                    <input
                      type="checkbox"
                      aria-label={`اختيار حركة ${tx.description} رقم ${tx.id}`} disabled={blocked} checked={selectedIds.has(tx.id)}
                      onChange={() => toggleSelect(tx.id)}
                      className="w-[24px] h-[24px] focus-visible:ring-2 accent-primary cursor-pointer flex-shrink-0"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-foreground truncate">{tx.description}</p>
                      {tx.notes && <p className="text-[11px] text-muted-foreground truncate">{tx.notes}</p>}
                      {!groupByInstaller && <p className="text-[11px] text-muted-foreground truncate">فنّي التركيب: {installerOf(tx)}</p>}
                    </div>
                  </label>
                  <div className="flex items-center gap-0.5 flex-shrink-0">
                    <button disabled={blocked} onClick={() => handleEditTransaction(tx)} aria-label={`تعديل حركة رقم ${tx.id}`} className="min-w-[44px] min-h-[44px] inline-grid place-items-center focus-visible:ring-2 hover:bg-muted rounded cursor-pointer" title="تعديل المعاملة">
                      <Edit className="w-3.5 h-3.5 text-muted-foreground" />
                    </button>
                    <button disabled={blocked} onClick={() => handleDeleteTransaction(tx)} aria-label={`حذف حركة رقم ${tx.id}`} className="min-w-[44px] min-h-[44px] inline-grid place-items-center focus-visible:ring-2 hover:bg-destructive/10 rounded cursor-pointer" title="حذف المعاملة">
                      <Trash2 className="w-3.5 h-3.5 text-destructive" />
                    </button>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge className={`text-[11px] px-1.5 py-0 ${tx.type === "INCOME" ? "bg-success/10 text-success" : "bg-destructive/10 text-destructive"}`}>
                      {tx.type === 'INCOME' ? t('keuangan.income') : t('keuangan.expense')}
                    </Badge>
                    <Badge variant="outline" className="text-[11px] px-1.5 py-0">{tx.category.name}</Badge>
                    <span className="text-[11px] text-muted-foreground flex items-center gap-1">
                      <Calendar className="w-3 h-3" />
                      {formatDate(tx.date)}
                    </span>
                  </div>
                  <span className={`text-xs font-medium flex-shrink-0 ${tx.type === "INCOME" ? "text-success" : "text-destructive"}`}>
                    {tx.type === "INCOME" ? "+" : "-"}{formatCurrency(tx.amount)}
                  </span>
                </div>
              </div>
              </Fragment>
            ))
          )}
        </div>

        {/* Desktop Table View */}
        <div className="overflow-x-auto hidden sm:block">
          <Table>
            <TableHeader className="hr-sticky">
              <TableRow className="text-[11px]">
                <TableHead className="text-[11px] py-2 w-8"></TableHead>
                <TableHead className="text-[11px] py-2">{t('keuangan.date')}</TableHead>
                <TableHead className="text-[11px] py-2">{t('keuangan.description')}</TableHead>
                <TableHead className="text-[11px] py-2 hidden sm:table-cell">{t('keuangan.category')}</TableHead>
                {!groupByInstaller && <TableHead className="text-[11px] py-2 hidden lg:table-cell">فنّي التركيب</TableHead>}
                <TableHead className="text-[11px] py-2">{t('common.type')}</TableHead>
                <TableHead className="text-[11px] py-2 text-right">{t('keuangan.amount')}</TableHead>
                <TableHead className="text-[11px] py-2 text-right"></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {transactions.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="text-center py-8 text-muted-foreground">
                    <Inbox className="w-8 h-8 mx-auto mb-2 opacity-40" />
                    <p className="text-xs">{t('common.noData')}</p>
                  </TableCell>
                </TableRow>
              ) : (
                transactions.map((t, idx) => (
                  <Fragment key={t.id}>
                  {isGroupStart(idx) && (
                    <TableRow className="bg-muted/40 hover:bg-muted/40">
                      <TableCell colSpan={8} className="py-1.5">{renderGroupHeading(t)}</TableCell>
                    </TableRow>
                  )}
                  <TableRow className={`text-xs ${selectedIds.has(t.id) ? 'bg-primary/5' : ''}`}>
                    <TableCell className="py-2 w-8">
                      <input
                        type="checkbox"
                        aria-label={`اختيار حركة ${t.description} رقم ${t.id}`} disabled={blocked} checked={selectedIds.has(t.id)}
                        onChange={() => toggleSelect(t.id)}
                        className="w-[24px] h-[24px] focus-visible:ring-2 accent-primary cursor-pointer"
                      />
                    </TableCell>
                    <TableCell className="py-2 text-[11px]">
                      <div className="flex items-center gap-1 text-muted-foreground">
                        <Calendar className="w-3 h-3" />
                        {formatDate(t.date)}
                      </div>
                    </TableCell>
                    <TableCell className="py-2">
                      <div className="font-medium text-xs truncate max-w-[150px]">{t.description}</div>
                      {t.notes && <div className="text-[11px] text-muted-foreground truncate">{t.notes}</div>}
                    </TableCell>
                    <TableCell className="py-2 hidden sm:table-cell">
                      <Badge variant="outline" className="text-[11px] px-1.5 py-0">{t.category.name}</Badge>
                    </TableCell>
                    {!groupByInstaller && (
                      <TableCell className="py-2 hidden lg:table-cell text-[11px] text-muted-foreground">
                        {installerOf(t)}
                      </TableCell>
                    )}
                    <TableCell className="py-2">
                      <Badge className={`text-[11px] px-1.5 py-0 ${t.type === "INCOME" ? "bg-success/10 text-success" : "bg-destructive/10 text-destructive"}`}>
                        {t.type === 'INCOME' ? 'إيراد' : 'مصروف'}
                      </Badge>
                    </TableCell>
                    <TableCell className="py-2 text-right font-medium">
                      <span className={t.type === "INCOME" ? "text-success" : "text-destructive"}>
                        {t.type === "INCOME" ? "+" : "-"}{formatCurrency(t.amount)}
                      </span>
                    </TableCell>
                    <TableCell className="py-2 text-right">
                      <div className="flex items-center justify-end gap-0.5">
                        <button disabled={blocked} onClick={() => handleEditTransaction(t)} aria-label={`تعديل حركة رقم ${t.id}`} className="min-w-[44px] min-h-[44px] inline-grid place-items-center focus-visible:ring-2 hover:bg-muted rounded cursor-pointer" title="تعديل المعاملة">
                          <Edit className="w-3 h-3 text-muted-foreground" />
                        </button>
                        <button disabled={blocked} onClick={() => handleDeleteTransaction(t)} aria-label={`حذف حركة رقم ${t.id}`} className="min-w-[44px] min-h-[44px] inline-grid place-items-center focus-visible:ring-2 hover:bg-destructive/10 rounded cursor-pointer" title="حذف المعاملة">
                          <Trash2 className="w-3 h-3 text-destructive" />
                        </button>
                      </div>
                    </TableCell>
                  </TableRow>
                  </Fragment>
                ))
              )}
            </TableBody>
          </Table>
        </div>

        {loadingMore && (
          <div className="flex justify-center items-center py-3">
            <Loader2 className="w-4 h-4 animate-spin text-primary" />
            <span className="ml-2 text-[11px] text-muted-foreground">{t('common.loading')}</span>
          </div>
        )}

        {ledger.isFetchNextPageError && (
          <div role="alert" className="flex flex-wrap gap-3 items-center p-4">
            تعذّر تحميل مزيد من الحركات. القائمة غير مكتملة.
            <Button disabled={isFetching} onClick={() => void fetchNextPage({ cancelRefetch: false })}>إعادة تحميل الصفحة التالية</Button>
          </div>
        )}
        {!loadingMore && !hasMore && transactions.length > 0 && (
          <div className="text-center py-3 text-[11px] text-muted-foreground">
            {t('table.showing')} {transactions.length} {t('table.of')} {total}
          </div>
        )}
      </div>

      {/* Transaction Dialog */}
      <Dialog open={isTransactionDialogOpen} onOpenChange={setIsTransactionDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-sm">{editingTransaction ? t('common.edit') : t('common.add')} {t('keuangan.transactions')}</DialogTitle>
            <DialogDescription className="text-xs">
              {editingTransaction ? t('common.update') : t('keuangan.addTransaction')}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveTransaction} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label className="text-xs">{t('common.type')} *</Label>
                <Select value={transactionForm.type} onValueChange={(v: "INCOME" | "EXPENSE") => setTransactionForm({ ...transactionForm, type: v })}>
                  <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="INCOME">{t('keuangan.income')}</SelectItem>
                    <SelectItem value="EXPENSE">{t('keuangan.expense')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label className="text-xs">{t('keuangan.category')} *</Label>
                <Select value={transactionForm.categoryId} onValueChange={(v) => setTransactionForm({ ...transactionForm, categoryId: v })}>
                  <SelectTrigger className="h-8 text-xs"><SelectValue placeholder={t('common.select')} /></SelectTrigger>
                  <SelectContent>
                    {categories.filter((c) => c.type === transactionForm.type).map((c) => (
                      <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label className="text-xs">{t('keuangan.amount')} *</Label>
                <Input
                  type="number"
                  value={transactionForm.amount}
                  onChange={(e) => setTransactionForm({ ...transactionForm, amount: e.target.value })}
                  className="h-8 text-xs"
                  placeholder="0"
                  required
                />
              </div>
              <div>
                <Label className="text-xs">{t('keuangan.date')} *</Label>
                <Input
                  type="date"
                  value={transactionForm.date}
                  onChange={(e) => setTransactionForm({ ...transactionForm, date: e.target.value })}
                  className="h-8 text-xs"
                  required
                />
              </div>
            </div>
            <div>
              <Label className="text-xs">{t('keuangan.description')} *</Label>
              <Input
                value={transactionForm.description}
                onChange={(e) => setTransactionForm({ ...transactionForm, description: e.target.value })}
                className="h-8 text-xs"
                placeholder={t('keuangan.description')}
                required
              />
            </div>
            <div>
              <Label className="text-xs">{t('keuangan.reference')}</Label>
              <Input
                value={transactionForm.reference}
                onChange={(e) => setTransactionForm({ ...transactionForm, reference: e.target.value })}
                className="h-8 text-xs"
                placeholder="Invoice #, etc"
              />
            </div>
            <div>
              <Label className="text-xs">{t('common.notes')}</Label>
              <Textarea
                value={transactionForm.notes}
                onChange={(e) => setTransactionForm({ ...transactionForm, notes: e.target.value })}
                className="text-xs"
                placeholder={t('common.notes')}
                rows={2}
              />
            </div>
            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" onClick={() => setIsTransactionDialogOpen(false)} disabled={createTransactionMutation.isPending || updateTransactionMutation.isPending} size="sm" className="h-8 text-xs">
                {t('common.cancel')}
              </Button>
              <Button type="submit" disabled={createTransactionMutation.isPending || updateTransactionMutation.isPending} size="sm" className="h-8 text-xs">
                {(createTransactionMutation.isPending || updateTransactionMutation.isPending) && <Loader2 className="w-3 h-3 mr-1.5 animate-spin" />}
                {t('common.save')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Category Dialog */}
      <Dialog open={isCategoryDialogOpen} onOpenChange={setIsCategoryDialogOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-sm">{t('keuangan.addCategory')}</DialogTitle>
            <DialogDescription className="text-xs">{t('keuangan.categoryDescription')}</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveCategory} className="space-y-3">
            <div>
              <Label className="text-xs">{t('common.name')} *</Label>
              <Input
                value={categoryForm.name}
                onChange={(e) => setCategoryForm({ ...categoryForm, name: e.target.value })}
                className="h-8 text-xs"
                placeholder={t('keuangan.categoryPlaceholder')}
                required
              />
            </div>
            <div>
              <Label className="text-xs">{t('common.type')} *</Label>
              <Select value={categoryForm.type} onValueChange={(v: "INCOME" | "EXPENSE") => setCategoryForm({ ...categoryForm, type: v })}>
                <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="INCOME">{t('keuangan.income')}</SelectItem>
                  <SelectItem value="EXPENSE">{t('keuangan.expense')}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs">{t('keuangan.description')}</Label>
              <Textarea
                value={categoryForm.description}
                onChange={(e) => setCategoryForm({ ...categoryForm, description: e.target.value })}
                className="text-xs"
                rows={2}
              />
            </div>
            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" onClick={() => setIsCategoryDialogOpen(false)} disabled={createCategoryMutation.isPending} size="sm" className="h-8 text-xs">
                {t('common.cancel')}
              </Button>
              <Button type="submit" disabled={createCategoryMutation.isPending} size="sm" className="h-8 text-xs">
                {createCategoryMutation.isPending && <Loader2 className="w-3 h-3 mr-1.5 animate-spin" />}
                {t('common.save')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      </div>
    </div>
  );
}
