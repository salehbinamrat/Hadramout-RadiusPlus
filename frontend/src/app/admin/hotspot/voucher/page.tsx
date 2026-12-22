"use client"
import { RadiusStockAudit } from './_components/RadiusStockAudit'
import { showSuccess, showError, showConfirm } from '@/lib/sweetalert';
import { formatCurrency } from '@/lib/utils';
import { useEffect, useState, useCallback, useRef } from "react"
import { useSession } from 'next-auth/react'
import { issueStoragePrefix, issueVoucherParts, loadVoucherDrafts, type VoucherIssueDraft, type VoucherIssueReceipt } from '@/lib/voucher-issuance'
import Link from "next/link"
import HotspotDisplayMode, { type HotspotView } from "@/components/hotspot/HotspotDisplayMode"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { formatInTimeZone } from 'date-fns-tz'
import { parseDateAsWIB } from '@/lib/timezone'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from "@/components/ui/dialog"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Pagination } from "@/components/Pagination"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { Plus, Loader2, Trash2, Ticket, Printer, Check, Download, Upload, MessageCircle, Wifi, Pencil, Search, X, Layers } from "lucide-react"
import { BatchPrintJobModal } from "./_components/BatchPrintJobModal"
import { useAdminPermissions } from '@/app/admin/admin-context'
import { useTranslation } from '@/hooks/useTranslation'
import { LTR_ENGLISH_INPUT_PROPS, sanitizeVoucherPrefix, sanitizeIntegerInput, sanitizeBatchCode } from '@/lib/latin-input'
import { useSSE } from '@/hooks/useSSE'
import { saveReportPdf, type ReportTable } from '@/lib/report-export'
import { apiAdmin, buildUrl } from '@/lib/api'
import { ApiError } from '@/lib/api/client'
import { useApiQuery, useQueryClient } from '@/lib/api/hooks'

import { VoucherImport } from './_components/VoucherImport'
import { VoucherBalance } from './_components/VoucherBalance'
import { VoucherAccess, type AccessCard } from './_components/VoucherAccess'
type PdfDraft = Pick<VoucherIssueDraft,'operatorId'|'batchCode'|'pdfTemplateId'|'totalQuantity'> & { options: { profileId: string } }
interface Voucher extends AccessCard {
  extraRouterIds?:string[];
  id: string; code: string; password: string | null; batchCode: string | null;
  status: 'WAITING' | 'ACTIVE' | 'EXPIRED' | 'SOLD'; voucherType: string; codeType: string;
  firstLoginAt: string | null; expiresAt: string | null; lastUsedBy: string | null; createdAt: string;
  profile: { name: string; sellingPrice: number | null; validityValue: number; validityUnit: string; usageQuota: number | null; usageDuration: number | null };
  router?: { id: string; name: string; shortname: string } | null;
  agent?: { id: string; name: string; phone: string } | null;
}
interface Profile { agentAccess?: boolean; isActive?: boolean; voucherTemplate?: { name: string } | null; id: string; name: string; sellingPrice: number }
interface RouterItem { id: string; name: string; shortname: string; isActive: boolean; authMode: string }
interface Agent {
  id: string; name: string; phone: string; isActive: boolean; routerId: string | null;
  allowedProfileIds: string[] | null; router?: { name: string } | null
}

// ─── API response types ──────────────────────────────────────────────────────
interface ProfilesResponse { profiles: Profile[] }
interface AgentsResponse { agents: Agent[] }
interface VoucherTemplate { id: string; name: string; isActive: boolean; isDefault: boolean }
interface VoucherListResponse {
  vouchers: Voucher[];
  batchPdf?: { batchCode:string; total:number; profileId:string; printCount:number; lastPdfAt:string|null } | null;
  snapshot?: string;
  batches: string[];
  totalPages: number;
  total: number;
  stats: { total: number; waiting: number; active: number; expired: number; sold: number; matchedValue: number; matchedUnknown: number; totalValue: number };
}
interface VoucherDeleteResponse { count: number }
interface VoucherDeleteMultipleResponse { deleted: number }
interface VoucherWhatsAppResponse { success: boolean; error?: string }
interface PdfExportResponse {
  pdfData: ReportTable & { generatedAt: string };
}
interface VoucherEditResponse { updated: number }

export default function HotspotVoucherPage() {
  const permissions = useAdminPermissions();
  const { data: session, status } = useSession();
  const operatorId = session?.user?.id;
  if (status === 'loading' || !operatorId) return <p role="status">جارٍ التحقق من الحساب…</p>;
  const account = JSON.stringify([operatorId, session.user.role, [...permissions].sort()]);
  const cacheScope = JSON.stringify([account, session.expires]);
  if (!permissions.includes('vouchers.view')) {
    return <p role="status" dir="rtl" className="ao-card p-4">عرض الكروت يتطلب إذنًا من مسؤول الشبكة.</p>;
  }
  const canReadProfiles = permissions.includes('hotspot.view');
  return <VoucherList globalAdmin={session.user.role==='SUPER_ADMIN'} key={account} cacheScope={cacheScope} operatorId={operatorId}
    canDelete={permissions.includes('vouchers.delete')} canSend={permissions.includes('whatsapp.send')}
    canManage={permissions.includes('hotspot.manage')} canReadProfiles={canReadProfiles} canIssue={canReadProfiles && permissions.includes('vouchers.generate')} />;
}

function VoucherList({ globalAdmin, cacheScope, operatorId, canManage, canIssue, canReadProfiles, canDelete, canSend }: {
  globalAdmin:boolean; cacheScope: string; operatorId: string; canDelete: boolean; canSend: boolean; canManage: boolean; canIssue: boolean; canReadProfiles: boolean }) {
  const { t } = useTranslation()
  const [view,setView] = useState<HotspotView>('table')
  const queryClient = useQueryClient()
  const [isGenerateDialogOpen, setIsGenerateDialogOpen] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [genOverlay, setGenOverlay] = useState<{
    open: boolean; current: number; total: number;
    phase: '' | 'generating' | 'done' | 'error';
    batchCode: string; count: number; errorMsg: string;
  }>({ open: false, current: 0, total: 0, phase: '', batchCode: '', count: 0, errorMsg: '' })
  const [deleteBatchCode, setDeleteBatchCode] = useState<string | null>(null)
  const [selection, setSelectedVouchers] = useState<string[]>([])
  const [printSelection, setPrintSelection] = useState<Array<{id: string; code: string}> | null>(null)
  const [isBatchPrintModalOpen, setIsBatchPrintModalOpen] = useState(false)
  const [deletingVouchers, setDeletingVouchers] = useState(false)
  const [isWhatsAppDialogOpen, setIsWhatsAppDialogOpen] = useState(false)
  const [whatsappPhone, setWhatsappPhone] = useState('')
  const [sendingWhatsApp, setSendingWhatsApp] = useState(false)
  const [filterProfile, setFilterProfile] = useState("")
  const [filterBatch, setFilterBatch] = useState("")
  const [filterStatus, setFilterStatus] = useState("")
  const [filterRouter, setFilterRouter] = useState("")
  const [filterCreatedOn, setFilterCreatedOn] = useState("")
  const [filterAgent, setFilterAgent] = useState("")

  // Hydrate initial filters from URL query parameters (?status=, ?routerId=, ?batchCode=, ?profileId=, ?agentId=, ?createdOn=, ?disabled=1)
  useEffect(() => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const qStatus = params.get('disabled') === '1' || params.get('disabled') === 'true'
      ? 'DISABLED'
      : params.get('status')
    const qRouter = params.get('routerId')
    const qBatch = params.get('batchCode')
    const qProfile = params.get('profileId')
    const qCreatedOn = params.get('createdOn')
    const qAgent = params.get('agentId')
    const qSearch = params.get('search')
    if (qStatus && qStatus !== 'all') setFilterStatus(qStatus.toUpperCase())
    if (qRouter && qRouter !== 'all') setFilterRouter(qRouter)
    if (qBatch && qBatch !== 'all') setFilterBatch(qBatch)
    if (qProfile && qProfile !== 'all') setFilterProfile(qProfile)
    if (qCreatedOn && /^\d{4}-\d{2}-\d{2}$/.test(qCreatedOn)) setFilterCreatedOn(qCreatedOn)
    if (qAgent && qAgent !== 'all') setFilterAgent(qAgent)
    if (qSearch) {
      setSearchQuery(qSearch)
      setDebouncedSearch(qSearch)
    }
  }, [])
  const [searchQuery, setSearchQuery] = useState("")
  const [debouncedSearch, setDebouncedSearch] = useState("")
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false)
  const [editTargetIds, setEditTargetIds] = useState<string[]>([])
  const [editMode, setEditMode] = useState<'single' | 'batch'>('single')
  const [editExtra,setEditExtra]=useState<string[]|undefined>()
  const [editForm, setEditForm] = useState({ profileId: '', routerId: '', agentId: '', clearAgent: false, clearRouter: false })
  const [editSaving, setEditSaving] = useState(false)
  const [isImportDialogOpen, setIsImportDialogOpen] = useState(false)
  const [allRadius,setAllRadius]=useState(false)
  const [extraRouters,setExtraRouters]=useState<string[]>([])
  const [formData, setFormData] = useState({ quantity: "", profileId: "", routerId: "", agentId: "", codeLength: "6", prefix: "", voucherType: "same", codeType: "alpha-upper" })
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize, setPageSize] = useState(100)
  const [isSSEConnected, setIsSSEConnected] = useState(false)
  const [deleteOverlay, setDeleteOverlay] = useState<{
    open: boolean; phase: '' | 'deleting' | 'done' | 'error';
    count: number; label: string; errorMsg: string;
  }>({ open: false, phase: '', count: 0, label: '', errorMsg: '' })

  // ─── React Query: Voucher list (filters + pagination + 30s polling) ──────────
  const voucherFilters = {
    profileId: filterProfile && filterProfile !== 'all' ? filterProfile : undefined,
    batchCode: filterBatch && filterBatch !== 'all' ? filterBatch : undefined,
    status: filterStatus && filterStatus !== 'all' ? filterStatus : undefined,
    routerId: filterRouter && filterRouter !== 'all' ? filterRouter : undefined,
    agentId: filterAgent && filterAgent !== 'all' ? filterAgent : undefined,
    createdOn: filterCreatedOn || undefined,
    search: debouncedSearch.trim() || undefined,
  }
  const filtersPending = searchQuery.trim() !== debouncedSearch.trim()
  const voucherParams = { ...voucherFilters, page: currentPage, limit: pageSize }
  const { data: voucherData, isLoading: loading, isFetching, isPlaceholderData, error: voucherError, refetch: refetchVouchers } = useApiQuery<VoucherListResponse>(
    '/api/hotspot/voucher',
    { cacheScope, params: voucherParams, refetchInterval: 30000 }
  )
  const vouchers = voucherData?.vouchers || []
  // A live refresh can replace a waiting card with a different one on the same page.
  const selectable = vouchers.filter(v => !v.pausedAt && v.status === 'WAITING').map(v => v.id)
  const selectableIds = new Set(selectable)
  const selectedVouchers = selection.filter(id => selectableIds.has(id))
  const selectedIds = new Set(selectedVouchers)
  const allSelected = selectable.length > 0 && selectedIds.size === selectable.length
  useEffect(() => {
    if (voucherData && !isPlaceholderData) {
      setSelectedVouchers(prev => {
        if (!prev.length) return prev
        const current = new Set(voucherData.vouchers.filter(v => !v.pausedAt && v.status === 'WAITING').map(v => v.id))
        const next = prev.filter(id => current.has(id))
        return next.length === prev.length ? prev : next
      })
    }
  }, [voucherData, isPlaceholderData])
  const batches = voucherData?.batches || []
  const totalPages = voucherData?.totalPages || 1
  const totalVouchers = voucherData?.total || 0
  const stats = voucherData?.stats ?? { total: 0, waiting: 0, active: 0, expired: 0, sold: 0, matchedValue: 0, matchedUnknown: 0, totalValue: 0 }
  const hasFilters = Boolean(filterCreatedOn || debouncedSearch.trim() || searchQuery.trim() || [filterProfile,filterBatch,filterStatus,filterRouter,filterAgent].some(v=>v && v!=='all'))
  const clearFilters = () => { setFilterProfile(''); setFilterBatch(''); setFilterStatus(''); setFilterRouter(''); setFilterAgent(''); setFilterCreatedOn(''); setSearchQuery(''); setDebouncedSearch(''); setCurrentPage(1); setSelectedVouchers([]); }

  const picker = { cacheScope, params: { view: 'picker' }, staleTime: 5 * 60 * 1000 }
  // ─── React Query: Profiles (rarely change - 5min stale) ──────────────────────
  const { data: profilesData } = useApiQuery<ProfilesResponse>('/api/hotspot/profiles', { ...picker, enabled: canReadProfiles })
  const profiles = canReadProfiles ? profilesData?.profiles || [] : []

  // ─── React Query: Routers (rarely change - 5min stale) ───────────────────────
  const { data: routersData } = useApiQuery<{ routers: RouterItem[] }>('/api/network/routers', picker)
  const routers = routersData?.routers || []

  // ─── React Query: Agents (rarely change - 5min stale) ────────────────────────
  const { data: agentsData } = useApiQuery<AgentsResponse>('/api/hotspot/agents', { ...picker, enabled: canReadProfiles })
  const agents = canReadProfiles ? agentsData?.agents || [] : []

  // ─── React Query: Voucher templates (rarely change - 5min stale) ─────────────
  const { data: templatesData } = useApiQuery<VoucherTemplate[]>('/api/voucher-templates', picker)
  const templates = (templatesData || []).filter(t => t.isActive)

  // Log query errors (preserving previous console.error behavior)
  useEffect(() => {
    if (voucherError) console.error(voucherError)
  }, [voucherError])
  
  // SSE Handler for real-time updates
  const handleSSEMessage = useCallback((event: string) => {
    // The SSE stats are global; never overwrite the filtered list's counters.
    if (event === 'voucher-changed') {
      queryClient.invalidateQueries({ queryKey: ['/api/hotspot/voucher'] })
    }
  }, [queryClient])

  // Setup SSE connection
  useSSE('/api/sse/voucher-updates', handleSSEMessage, {
    onConnected: () => {
      setIsSSEConnected(true)
    },
    onError: () => {
      setIsSSEConnected(false)
    },
    onReconnecting: () => {
      setIsSSEConnected(false)
    },
  })

  const formatLocal = (date: Date | string | null, formatStr: string) => {
    if (!date) return '-'
    try {
      // Voucher timestamps without an offset already represent local time in Aden.
      return formatInTimeZone(typeof date === 'string' ? parseDateAsWIB(date) : date, 'Asia/Aden', formatStr)
    } catch {
      return '-'
    }
  }

  const timeLeft = (expiresAt: Date | string | null) => {
    if (!expiresAt) return '-'
    try {
      const d = typeof expiresAt === 'string' ? parseDateAsWIB(expiresAt) : expiresAt
      const now = new Date()
      const diff = Math.max(0, Math.floor((d.getTime() - now.getTime()) / 1000))
      if (diff === 0) return t('hotspot.expired')
      const days = Math.floor(diff / 86400)
      const h = Math.floor((diff % 86400) / 3600)
      const m = Math.floor((diff % 3600) / 60)
      const s = diff % 60
      if (days > 0) return `${days} يوم ${h} ساعة متبقية`
      if (h > 0) return `${h} ساعة ${m} دقيقة متبقية`
      if (m > 0) return `${m} دقيقة ${s} ثانية متبقية`
      return `${s} ثانية متبقية`
    } catch {
      return '-'
    }
  }

  // Debounce search input (300ms) - avoids refetch on every keystroke
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery)
      setCurrentPage(1)
    }, 300)
    return () => clearTimeout(timer)
  }, [searchQuery])

  // Reset selection for every list scope, preventing actions on hidden cards.
  useEffect(() => { setSelectedVouchers([]); }, [filterProfile, filterBatch, filterStatus, filterRouter, filterAgent, filterCreatedOn, debouncedSearch, currentPage, pageSize])
  // Reset to page 1 when filters change (React Query auto-refetches on param change)
  useEffect(() => { setCurrentPage(1); }, [filterProfile, filterBatch, filterStatus, filterRouter, filterAgent, filterCreatedOn])

  const issuing = useRef(false);
  const [drafts, setDrafts] = useState<VoucherIssueDraft[]>([]);
  useEffect(() => {
    if (!operatorId) { setDrafts([]); return; }
    try { setDrafts(loadVoucherDrafts(localStorage, operatorId)); }
    catch { setDrafts([]); }
  }, [operatorId]);

  const forgetDraft = (draft: VoucherIssueDraft) => {
    try { localStorage.removeItem(issueStoragePrefix(draft.operatorId) + draft.batchCode); }
    catch { /* The server still recognizes a replay after a storage error. */ }
    setDrafts(prev => prev.filter(d => d.batchCode !== draft.batchCode));
  };

  const [stockOnly, setStockOnly] = useState(false)
  const [pdfTemplateId, setPdfTemplateId] = useState('')
  const [pdf, setPdf] = useState<{ draft: PdfDraft; url?: string; error?: string; busy: boolean }>()
  const preparing = useRef(false)
  useEffect(() => {
    const url = pdf?.url
    return () => { if (url) URL.revokeObjectURL(url) }
  }, [pdf?.url])

  function reserveWindow() {
    try {
      const tab = window.open('', '_blank')
      if (tab) {
        tab.opener = null
        tab.document.title = 'كروت الإنترنت'
        tab.document.body.dir = 'rtl'
        tab.document.body.textContent = 'بانتظار تأكيد الدفعة وتجهيز ملف PDF…'
      }
      return tab
    } catch { return null }
  }
  async function openBatchPdf(draft: PdfDraft, tab: Window | null, reprint = false) {
    preparing.current = true
    setPdf({ draft, busy: true })
    try {
      const response = await fetch(buildUrl('/api/hotspot/voucher/issue/pdf'), {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ batchCode: draft.batchCode, totalQuantity: draft.totalQuantity,
          profileId: draft.options.profileId, templateId: draft.pdfTemplateId || null, ...(reprint ? { reprint: true } : {}), }),
      })
      if (!response.ok || !response.headers.get('content-type')?.includes('application/pdf')) {
        const data = await response.json().catch(() => null)
        throw new Error(data?.error || 'تعذّر إعداد الملف. أعد المحاولة من الدفعة نفسها.')
      }
      const blob = await response.blob()
      if (await blob.slice(0,5).text() !== '%PDF-') throw new Error('تعذّر التحقق من ملف الطباعة.')
      const url = URL.createObjectURL(blob)
      setPdf({ draft, busy: false, url })
      try { if (tab && !tab.closed) tab.location.replace(url) } catch { tab?.close() }
    } catch (error) {
      tab?.close()
      setPdf({ draft, busy: false, error: error instanceof Error ? error.message : 'تعذّر تجهيز الملف.' })
    } finally { preparing.current = false; void refetchVouchers() }
  }
  const templateOptions = (profileId: string) => <>
    <option value="">تلقائي · {profiles.find(p => p.id === profileId)?.voucherTemplate?.name || 'قالب الباقة أو الافتراضي'}</option>
    {templates.map(tpl => <option key={tpl.id} value={tpl.id}>{tpl.name}</option>)}
  </>

  const runGeneration = async (draft: VoucherIssueDraft) => {
    if (!canIssue || issuing.current || !operatorId || draft.operatorId !== operatorId) return;
    if (preparing.current) return
    issuing.current = true;
    const tab = draft.stockOnly ? null : reserveWindow()
    const { batchCode: lastBatchCode, totalQuantity: total } = draft;
    const remember = (entry: VoucherIssueDraft) => {
      setDrafts(prev => [entry, ...prev.filter(d => d.batchCode !== entry.batchCode)]);
      localStorage.setItem(issueStoragePrefix(entry.operatorId) + entry.batchCode, JSON.stringify(entry));
    };
    setIsGenerateDialogOpen(false);
    setGenerating(true);
    setGenOverlay({ open: true, current: draft.confirmed, total, phase: 'generating', batchCode: lastBatchCode, count: 0, errorMsg: '' });
    try {
      // Never submit until a recoverable request identity is available on refresh.
      try { remember(draft); }
      catch { throw new Error('تعذّر حفظ رقم الدفعة في المتصفح. فعّل التخزين المحلي ثم أعد المحاولة.'); }
      await issueVoucherParts(draft, body => apiAdmin<VoucherIssueReceipt>('/api/hotspot/voucher/issue/part', {
        method: 'POST', body: JSON.stringify(body),
      }), updated => {
        setGenOverlay(prev => ({ ...prev, current: updated.confirmed }));
        if (updated.confirmed < total) remember(updated);
      });
      forgetDraft(draft);
      setPdfTemplateId('')
      if (!draft.stockOnly) void openBatchPdf(draft, tab)
      setStockOnly(false)
      clearFilters(); setFilterBatch(lastBatchCode);
      setGenOverlay(prev => ({ ...prev, phase: 'done', count: total }));
      setExtraRouters([]); setAllRadius(false);
      setFormData({ quantity: "", profileId: "", routerId: "", agentId: "", codeLength: "6", prefix: "", voucherType: "same", codeType: "alpha-upper" });
      setTimeout(() => setGenOverlay(prev => prev.batchCode === lastBatchCode ? { ...prev, open: false } : prev), 3500);
    } catch (err: unknown) {
      tab?.close()
      setGenOverlay(prev => ({ ...prev, phase: 'error', errorMsg: (err instanceof Error ? err.message : String(err)) || t('common.failed') }));
    } finally {
      issuing.current = false;
      setGenerating(false);
      queryClient.invalidateQueries({ queryKey: ['/api/hotspot/voucher'] });
    }
  };

  const [reviewing, setReviewing] = useState(false)
  const radiusRouters = routers.filter(r=>r.isActive && r.authMode==='radius')
  const routerIds = new Set(radiusRouters.map(router => router.id))
  const selectedProfile = profiles.find(p => p.id === formData.profileId)
  const eligibleAgents = agents.filter(a => a.isActive && a.routerId &&
    routerIds.has(a.routerId) && (!formData.routerId || formData.routerId === a.routerId) &&
    (!formData.profileId || ((!a.allowedProfileIds || a.allowedProfileIds.includes(formData.profileId)) &&
      selectedProfile?.agentAccess !== false)))

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!operatorId || issuing.current || reviewing) return;
    const { quantity, codeLength, ...options } = formData;
    if (!options.routerId && !allRadius) return showError('حدّد نطاق استخدام الكروت.')
    const totalQuantity = Number(quantity);
    if (totalQuantity > capacity) { await showError('العدد أكبر من سعة النمط. زد طول الرمز أو اختر بادئة أقصر.'); return }
    if (!Number.isInteger(totalQuantity) || totalQuantity < 1 || totalQuantity > 25000) return;
    const batchCode = 'BATCH-' + Array.from(crypto.getRandomValues(new Uint8Array(12)), n => n.toString(16).padStart(2, '0')).join('');
    const draft: VoucherIssueDraft = { operatorId, batchCode, totalQuantity, pdfTemplateId, stockOnly, confirmed: 0,
      options: { ...options, allRadius, extraRouterIds:extraRouters, codeLength: Number(codeLength) } }
    if (options.agentId) {
      if (!canManage || !eligibleAgents.some(a => a.id === options.agentId) || totalQuantity > 500)
        return showError('اختر موزعًا في الشبكة وحدّد حتى 500 كرت.')
      setReviewing(true)
      try {
        const quote = await apiAdmin<{ name: string; snapshot: string; gross: number; commission: number; net: number; charge: number | null }>(
          '/api/hotspot/voucher/issue/part', { method: 'POST', body: JSON.stringify({
            ...draft.options, quantity:totalQuantity, totalQuantity, part:1, batchCode, previewAssignment:true,
          }) })
        if (!await showConfirm('إصدار ' + totalQuantity + ' كرت للموزع ' + quote.name + '؟ الإجمالي ' +
          formatCurrency(quote.gross) + '، عمولة الباقة ' + formatCurrency(quote.commission) +
          '، الصافي ' + formatCurrency(quote.net) + '. ' + (quote.charge === null
            ? 'لا يُخصم من الرصيد عند التخصيص.' : 'سيُخصم الآن من رصيد الموزع ' + formatCurrency(quote.charge) + '.'),
          'مراجعة التخصيص', 'إصدار وتخصيص')) return
        draft.options.assignmentSnapshot = quote.snapshot
      } catch (error) {
        return showError(error instanceof Error ? error.message : 'تعذّرت مراجعة التخصيص.')
      } finally { setReviewing(false) }
    }
    await runGeneration(draft)
  };


  const handleDeleteBatch = async () => {
    if (!deleteBatchCode) return;
    const label = `Batch: ${deleteBatchCode}`;
    setDeleteOverlay({ open: true, phase: 'deleting', count: 0, label, errorMsg: '' });
    try {
      const data = await apiAdmin<VoucherDeleteResponse>(`/api/hotspot/voucher?batchCode=${encodeURIComponent(deleteBatchCode)}`, { method: 'DELETE' });
      setDeleteOverlay({ open: true, phase: 'done', count: data.count, label, errorMsg: '' });
      queryClient.invalidateQueries({ queryKey: ['/api/hotspot/voucher'] });
      setTimeout(() => setDeleteOverlay({ open: false, phase: '', count: 0, label: '', errorMsg: '' }), 2500);
    } catch (e: unknown) { console.error(e); setDeleteOverlay({ open: true, phase: 'error', count: 0, label, errorMsg: (e instanceof Error ? e.message : String(e)) || t('common.failed') }); } finally { setDeleteBatchCode(null); }
  }

  const handleDeleteVoucher = async (voucherId: string, code: string) => {
    const confirmed = await showConfirm(t('hotspot.deleteCode').replace('{code}', code));
    if (!confirmed) return;
    try {
      await apiAdmin(`/api/hotspot/voucher/${voucherId}`, { method: 'DELETE' });
      await showSuccess(t('common.deleted')); queryClient.invalidateQueries({ queryKey: ['/api/hotspot/voucher'] });
    } catch (e: unknown) { console.error(e); await showError((e instanceof Error ? e.message : String(e)) || t('common.failed')); }
  }

  const handleDeleteExpired = async () => {
    if (deletingVouchers || filtersPending || (voucherFilters.status && voucherFilters.status !== 'EXPIRED')) return;
    const path = '/api/hotspot/voucher/delete-expired/scoped';
    const filters = { ...voucherFilters, status: 'EXPIRED' };
    setDeletingVouchers(true);
    try {
      const preview = await apiAdmin<{ count: number; protectedCount: number; snapshot: string }>(path, {
        method: 'POST', body: JSON.stringify({ action: 'preview', filters }),
      });
      if (preview.count + preview.protectedCount !== stats.expired || !preview.snapshot) {
        throw new Error('تغيّر عدد الكروت المنتهية. راجع القائمة وأعد المحاولة.');
      }
      if (!preview.count) {
        await showSuccess('احتُفظ بكل الكروت المنتهية (' + preview.protectedCount + ') لارتباطها بالاستخدام أو الطلبات أو السجلات المالية.');
        return;
      }
      const scope = [
        filters.routerId ? 'شبكة ' + (routers.find(r => r.id === filters.routerId)?.name ?? filters.routerId) : 'جميع الشبكات المصرح بها',
        filters.agentId && 'الوكيل ' + (agents.find(a => a.id === filters.agentId)?.name ?? filters.agentId),
        filters.profileId && 'الباقة ' + (profiles.find(p => p.id === filters.profileId)?.name ?? filters.profileId),
        filters.batchCode && 'الدفعة ' + filters.batchCode,
        filters.createdOn && 'تاريخ الإنشاء بتوقيت عدن ' + filters.createdOn,
        filters.search && 'البحث ' + filters.search,
      ].filter(Boolean).join('، ');
      const label = 'حذف ' + preview.count + ' كرت منتهٍ في جميع الصفحات ضمن ' + scope;
      if (!await showConfirm(label + '؟ سيُحتفظ بـ ' + preview.protectedCount + ' كرت مرتبط بالاستخدام أو السجلات المالية. لا يمكن التراجع عن الحذف.')) return;
      setDeleteOverlay({ open: true, phase: 'deleting', count: preview.count, label, errorMsg: '' });
      const data = await apiAdmin<VoucherDeleteResponse>(path, {
        method: 'POST', body: JSON.stringify({ action: 'delete', filters, snapshot: preview.snapshot }),
      });
      setDeleteOverlay({ open: true, phase: 'done', count: data.count, label: '', errorMsg: '' });
      setCurrentPage(1);
      setSelectedVouchers([]);
      setTimeout(() => setDeleteOverlay({ open: false, phase: '', count: 0, label: '', errorMsg: '' }), 2500);
    } catch (error) {
      setDeleteOverlay({ open: true, phase: 'error', count: 0, label: '', errorMsg: error instanceof Error ? error.message : t('common.failed') });
    } finally {
      setDeletingVouchers(false);
      queryClient.invalidateQueries({ queryKey: ['/api/hotspot/voucher'] });
    }
  }

  const handleDeleteSelected = async () => {
    if (selectedVouchers.length === 0) { await showError(t('hotspot.selectVouchersFirst')); return; }
    const confirmed = await showConfirm(t('hotspot.deleteVouchersConfirm').replace('{count}', String(selectedVouchers.length)));
    if (!confirmed) return;
    const label = `${selectedVouchers.length} كرت محدد`;
    setDeleteOverlay({ open: true, phase: 'deleting', count: selectedVouchers.length, label, errorMsg: '' });
    setDeletingVouchers(true);
    try {
      const data = await apiAdmin<VoucherDeleteMultipleResponse>('/api/hotspot/voucher/delete-multiple', { method: 'POST', body: JSON.stringify({ voucherIds: selectedVouchers }) });
      setDeleteOverlay({ open: true, phase: 'done', count: data.deleted, label: '', errorMsg: '' });
      setSelectedVouchers([]);
      queryClient.invalidateQueries({ queryKey: ['/api/hotspot/voucher'] });
      setTimeout(() => setDeleteOverlay({ open: false, phase: '', count: 0, label: '', errorMsg: '' }), 2500);
    } catch (e: unknown) {
      setDeleteOverlay({ open: true, phase: 'error', count: 0, label, errorMsg: (e instanceof Error ? e.message : String(e)) || t('common.failed') });
    } finally { setDeletingVouchers(false); }
  }

  const handleSelectVoucher = (id: string) => { setSelectedVouchers(prev => prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]); }
  const handleSelectAll = () => setSelectedVouchers(allSelected ? [] : selectable)
  const handlePrintSelected = async () => {
    const cards = vouchers.filter(v => selectedIds.has(v.id) && !v.pausedAt && v.status === 'WAITING')
    if (!cards.length || cards.length !== selectedVouchers.length || cards.length > 500) {
      await showError('تغيّرت القائمة. اختر من 1 إلى 500 كرت متاح من الصفحة الحالية.')
      return
    }
    setPrintSelection(cards.map(({ id, code }) => ({ id, code })))
    setIsBatchPrintModalOpen(true)
  }
  const handleSendWhatsApp = async () => { if (selectedVouchers.length === 0) { await showError(t('hotspot.selectVouchers')); return; } setIsWhatsAppDialogOpen(true); }
  
  const handleWhatsAppSubmit = async () => {
    if (!selectedVouchers.length || selectedVouchers.length !== selection.length) {
      await showError('تغيّرت الكروت المتاحة. راجع التحديد قبل الإرسال.')
      return
    }
    if (!whatsappPhone) { await showError(t('hotspot.enterPhone')); return; }
    setSendingWhatsApp(true);
    try {
      const vouchersToSend = vouchers.filter(v => selectedIds.has(v.id));
      const data = await apiAdmin<VoucherWhatsAppResponse>('/api/hotspot/voucher/send-whatsapp', { method: 'POST', body: JSON.stringify({ phone: whatsappPhone, vouchers: vouchersToSend.map(v => ({ code: v.code, profileName: v.profile.name, price: v.profile.sellingPrice, validity: `${v.profile.validityValue} ${v.profile.validityUnit.toLowerCase()}` })) }) });
      if (data.success) { await showSuccess(t('hotspot.sent')); setIsWhatsAppDialogOpen(false); setWhatsappPhone(''); setSelectedVouchers([]); }
      else { await showError(data.error || t('common.failed')); }
    } catch (e: unknown) { console.error(e); await showError((e instanceof Error ? e.message : String(e)) || t('common.failed')); } finally { setSendingWhatsApp(false); }
  }

  const handlePrintBatch = () => {
    setPrintSelection(null)
    setIsBatchPrintModalOpen(true)
  }

  const handleDownloadTemplate = async () => { try { const res = await fetch(buildUrl('/api/hotspot/voucher/bulk?type=template'), { credentials: 'include' }); const blob = await res.blob(); const url = window.URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = 'voucher-template.csv'; document.body.appendChild(a); a.click(); document.body.removeChild(a); window.URL.revokeObjectURL(url); } catch (e) { console.error(e); await showError(t('common.failed')); } }

  const voucherSnapshot = voucherData?.snapshot
  const activeExport = useRef<AbortController | null>(null)
  const [exporting, setExporting] = useState<'pdf' | 'excel' | null>(null)
  // Include the raw search field so a pending debounce cancels the download immediately.
  const exportKey = JSON.stringify([voucherFilters, searchQuery.trim(), totalVouchers, voucherSnapshot])
  useEffect(() => {
    setExporting(null)
    return () => activeExport.current?.abort()
  }, [exportKey])

  const listPending = Boolean(filtersPending || loading || isFetching || isPlaceholderData || voucherError || !totalVouchers)
  const exportList = async (format: 'pdf' | 'excel') => {
    if (listPending || exporting || !voucherSnapshot) return
    activeExport.current?.abort()
    const controller = new AbortController()
    activeExport.current = controller
    const { signal } = controller
    setExporting(format)
    const params = new URLSearchParams({ format, expectedTotal: String(totalVouchers), snapshot: voucherSnapshot })
    for (const [field, value] of Object.entries(voucherFilters)) if (value) params.set(field, value)
    const endpoint = `/api/hotspot/voucher/export?${params}`
    const filename = `Vouchers-${new Date().toISOString().slice(0, 10)}`
    try {
      if (format === 'pdf') {
        const { pdfData } = await apiAdmin<PdfExportResponse>(endpoint, { signal, cache: 'no-store' })
        signal.throwIfAborted()
        if (pdfData?.rows?.length !== totalVouchers) throw new Error('تغيّرت قائمة الكروت. أعد تحميلها ثم صدّر من جديد.')
        await saveReportPdf(pdfData, filename, signal)
      } else {
        const response = await fetch(buildUrl(endpoint), { credentials: 'include', signal, cache: 'no-store' })
        if (!response.ok) {
          const payload = await response.json().catch(() => ({}))
          throw new ApiError(response.status, payload.error || t('hotspot.exportFailed'), endpoint)
        }
        if (!response.headers.get('content-type')?.includes('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')) {
          throw new Error(t('hotspot.exportFailed'))
        }
        const file = await response.blob()
        signal.throwIfAborted()
        if (!file.size) throw new Error(t('hotspot.exportFailed'))
        const url = URL.createObjectURL(file)
        const link = document.createElement('a')
        link.href = url
        link.download = filename + '.xlsx'
        link.click()
        setTimeout(() => URL.revokeObjectURL(url), 30000)
      }
    } catch (error) {
      if (!signal.aborted) {
        showError(error instanceof Error ? error.message : t('hotspot.exportFailed'))
        if (error instanceof ApiError && error.status === 409) void refetchVouchers()
      }
    } finally {
      if (!signal.aborted) setExporting(null)
    }
  }

  const handleExportExcel = () => exportList('excel')
  const handleExportPDFList = () => exportList('pdf')
  const handleExportVoucherCards = async () => {
    if (selectedVouchers.length) return handlePrintSelected()
    const cards = vouchers.filter(v => !v.pausedAt && v.status === 'WAITING')
    if (!cards.length) return showError(t('hotspot.noVouchersToExport'))
    setPrintSelection(cards.map(({ id, code }) => ({ id, code })))
    setIsBatchPrintModalOpen(true)
  }

  const openEditSingle = (v: Voucher) => {
    const matchedProfile = profiles.find(p => p.name === v.profile.name)
    setEditTargetIds([v.id])
    setEditExtra(undefined)
    setEditMode('single')
    setEditForm({
      profileId: matchedProfile?.id || '',
      routerId: v.router?.id || '',
      agentId: v.agent?.id || '',
      clearAgent: false,
      clearRouter: false,
    })
    setIsEditDialogOpen(true)
  }

  const openEditBatch = () => {
    setEditTargetIds([...selectedVouchers])
    setEditExtra(undefined)
    setEditMode('batch')
    setEditForm({ profileId: '', routerId: '', agentId: '', clearAgent: false, clearRouter: false })
    setIsEditDialogOpen(true)
  }

  const handleEditSave = async () => {
    if (editTargetIds.length === 0) return
    setEditSaving(true)
    try {
      const body: { ids: string[]; extraRouterIds?:string[]; profileId?: string; routerId?: string; agentId?: string; clearRouter?: boolean; clearAgent?: boolean } = { ids: editTargetIds }
      if(globalAdmin && editExtra!==undefined && editForm.routerId && !editForm.agentId) body.extraRouterIds=editExtra
      if (editForm.profileId) body.profileId = editForm.profileId
      if (editForm.routerId) body.routerId = editForm.routerId
      else if (editForm.clearRouter) body.clearRouter = true
      if (editForm.agentId) body.agentId = editForm.agentId
      else if (editForm.clearAgent) body.clearAgent = true

      if (!body.profileId && !body.routerId && !body.agentId && !body.clearRouter && !body.clearAgent) {
        await showError('اختر حقلاً واحداً على الأقل لتعديله')
        setEditSaving(false)
        return
      }
      const preview = await apiAdmin<{charge?:number|null; count:number; moving:number; price:number|null; snapshot:string}>('/api/hotspot/voucher', {
        method:'PATCH', body: JSON.stringify({...body,preview:true}),
      })
      if (!await showConfirm('تعديل ' + preview.count + ' كرت؟ ' +
        (body.extraRouterIds ? 'سيُستبدل النطاق الإضافي كاملًا. عدد الراوترات الإضافية '+body.extraRouterIds.length+'. ' :
          body.routerId||body.clearRouter||body.agentId?'تغيير الشبكة أو تعيين موزع يلغي أي نطاق إضافي سابق. ':'') +
        (preview.charge!=null ? 'سيُخصم صافي التخصيص من محفظة الوكيل بمبلغ '+preview.charge+' ر.ي وتستحق العمولة فورًا. ' : '') +
        (preview.moving
        ? 'سيُنقل ' + preview.moving + ' إلى الباقة الجديدة بسعر ' + preview.price + ' للكرت مع تحديث قيود الخدمة. ستُطبع الكروت من المخزون حسب الباقة بعد النقل.'
        : 'سيُحفظ ربط الشبكة والوكيل المحدد.'))) return
      const data = await apiAdmin<VoucherEditResponse>('/api/hotspot/voucher', { method: 'PATCH', body: JSON.stringify({...body,snapshot:preview.snapshot}) })
      await showSuccess(`${data.updated} كرت تم تحديثه`)
      setIsEditDialogOpen(false)
      setSelectedVouchers([])
      queryClient.invalidateQueries({ queryKey: ['/api/hotspot/voucher'] })
    } catch (e: unknown) {
      console.error(e)
      await showError((e instanceof Error ? e.message : String(e)) || t('common.failed'))
    } finally {
      setEditSaving(false)
    }
  }

  const chars = formData.codeType === 'numeric' ? 9 : formData.codeType === 'clear' ? 23 : formData.codeType.startsWith('alphanumeric') ? 33 : 24
  const capacity = Number(formData.codeLength) <= formData.prefix.length ? 0 : chars ** (Number(formData.codeLength)-formData.prefix.length)
  const batchPdf = voucherData?.batchPdf
  const access = (v: Voucher) => <div className="flex flex-wrap items-center gap-x-3">
    <VoucherBalance key={v.id} id={v.id} profile={v.profile.name} />
    <VoucherAccess card={v} canManage={canManage} refresh={()=>{
    setSelectedVouchers(prev => prev.filter(id=>id!==v.id))
    void refetchVouchers()
  }}/></div>
  if (voucherError || (!loading && !voucherData)) { return <section dir="rtl" role="alert" className="ao-card p-5 space-y-3"><h2 className="font-bold text-destructive">تعذر تحميل قائمة الكروت</h2><p className="text-sm">لم يؤكد الخادم نتيجة الاستعلام. هذا لا يعني عدم وجود كروت.</p><div className="flex flex-wrap gap-2"><Button onClick={()=>void refetchVouchers()}>إعادة المحاولة</Button>{hasFilters&&<Button variant="outline" onClick={clearFilters}>إلغاء جميع الفلاتر</Button>}</div></section>; }
  if (loading) { return <div className="flex items-center justify-center min-h-[60vh]"><Loader2 className="w-12 h-12 animate-spin text-brand-500 dark:text-brand-500 dark:drop- relative z-10" /></div>; }
  // Stats are now loaded from API

  return (
    <div className="bg-background relative">
      {/* ─── Delete Progress Overlay ─── */}
      {deleteOverlay.open && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-950/45 dark:bg-black/60 backdrop-blur-sm">
          <div className="bg-card border border-red-500/60 rounded-2xl p-4 sm:p-8 max-w-sm w-full mx-4 shadow-md ">
            <div className="flex justify-center mb-5">
              {deleteOverlay.phase === 'done' ? (
                <div className="w-16 h-16 rounded-full bg-green-500/20 border border-green-400 flex items-center justify-center">
                  <Check className="h-8 w-8 text-green-600 dark:text-green-400" />
                </div>
              ) : deleteOverlay.phase === 'error' ? (
                <div className="w-16 h-16 rounded-full bg-red-500/20 border border-red-400 flex items-center justify-center">
                  <Trash2 className="h-8 w-8 text-red-600 dark:text-red-400" />
                </div>
              ) : (
                <div className="w-16 h-16 rounded-full bg-red-500/20 border border-red-500 flex items-center justify-center animate-pulse">
                  <Loader2 className="h-8 w-8 text-red-600 dark:text-red-400 animate-spin" />
                </div>
              )}
            </div>
            <h3 className="text-center text-base font-bold text-foreground mb-1">
              {deleteOverlay.phase === 'done'  ? 'تم حذف الكروت بنجاح!' :
               deleteOverlay.phase === 'error' ? 'تعذر الحذف' :
               'جارٍ حذف الكروت…'}
            </h3>
            {deleteOverlay.phase === 'deleting' && (
              <>
                <p className="text-center text-xs text-muted-foreground mt-1">يرجى عدم إغلاق هذه الصفحة</p>
                {deleteOverlay.label && <p className="text-center text-xs text-muted-foreground mt-2 font-medium">{deleteOverlay.label}</p>}
              </>
            )}
            {deleteOverlay.phase === 'done' && (
              <div className="mt-4 p-3 bg-green-500/10 border border-green-500/30 rounded-lg text-center">
                <p className="text-sm font-semibold text-green-600 dark:text-green-400">{deleteOverlay.count.toLocaleString()} كرت تم حذفه</p>
                <p className="text-xs text-muted-foreground mt-0.5">ستُحدّث الصفحة تلقائيًا…</p>
              </div>
            )}
            {deleteOverlay.phase === 'error' && (
              <div className="mt-4 space-y-3">
                <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-lg text-center">
                  <p className="text-sm text-red-600 dark:text-red-400">{deleteOverlay.errorMsg}</p>
                </div>
                <Button variant="outline" size="sm" className="w-full" onClick={() => setDeleteOverlay({ open: false, phase: '', count: 0, label: '', errorMsg: '' })}>إغلاق</Button>
              </div>
            )}
          </div>
        </div>
      )}
      {/* ─── Generate Progress Overlay ─── */}
      {genOverlay.open && (
        <div dir="rtl" role="status" aria-live="polite" className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-950/45 dark:bg-black/60 backdrop-blur-sm">
          <div className="bg-card border border-border rounded-2xl p-4 sm:p-8 max-w-sm w-full mx-4 ">
            {/* Icon */}
            <div className="flex justify-center mb-5">
              {genOverlay.phase === 'done' ? (
                <div className="w-16 h-16 rounded-full bg-green-500/20 border border-green-400 flex items-center justify-center">
                  <Check className="h-8 w-8 text-green-600 dark:text-green-400" />
                </div>
              ) : genOverlay.phase === 'error' ? (
                <div className="w-16 h-16 rounded-full bg-red-500/20 border border-red-400 flex items-center justify-center">
                  <Ticket className="h-8 w-8 text-red-600 dark:text-red-400" />
                </div>
              ) : (
                <div className="w-16 h-16 rounded-full bg-primary/10 border border-primary flex items-center justify-center">
                  <Loader2 className="h-8 w-8 text-primary animate-spin" />
                </div>
              )}
            </div>
            {/* Title */}
            <h3 className="text-center text-base font-bold text-foreground mb-1">
              {genOverlay.phase === 'done'  ? 'تم إنشاء الكروت بنجاح!' :
               genOverlay.phase === 'error' ? 'توقّف تأكيد الإصدار' :
               'جارٍ إنشاء الكروت…'}
            </h3>
            {genOverlay.phase === 'generating' && (
              <p className="text-center text-xs text-muted-foreground mb-5">المتبقي للتأكيد {(genOverlay.total - genOverlay.current).toLocaleString()} كرت. يمكنك استئناف هذه الدفعة بعد انقطاع الاتصال.</p>
            )}
            {/* Progress bar */}
            {genOverlay.phase !== 'error' && (
              <div className="mt-4">
                <div className="flex justify-between text-xs text-muted-foreground mb-1.5">
                  <span>الكروت المُنشأة</span>
                  <span className="font-medium text-foreground">{genOverlay.current.toLocaleString()} / {genOverlay.total.toLocaleString()}</span>
                </div>
                <div className="w-full bg-muted rounded-full h-3 overflow-hidden">
                  <div
                    className="h-3 rounded-full transition duration-500 bg-primary"
                    style={{ width: `${genOverlay.total > 0 ? Math.round((genOverlay.current / genOverlay.total) * 100) : 0}%` }}
                  />
                </div>
                <p className="text-center text-sm font-bold text-brand-500 mt-2">
                  {genOverlay.total > 0 ? Math.round((genOverlay.current / genOverlay.total) * 100) : 0}%
                </p>
              </div>
            )}
            {/* Success info */}
            {genOverlay.phase === 'done' && (
              <div className="mt-4 p-3 bg-green-500/10 border border-green-500/30 rounded-lg text-center">
                <p className="text-sm font-semibold text-green-600 dark:text-green-400">{genOverlay.count.toLocaleString()} كرت تم إنشاؤه</p>
                {genOverlay.batchCode && <p className="text-xs text-muted-foreground mt-1">الدفعة <bdi className="break-all">{genOverlay.batchCode}</bdi></p>}
                <p className="text-xs text-muted-foreground mt-0.5">ستُحدّث الصفحة تلقائيًا…</p>
              </div>
            )}
            {/* Error info */}
            {genOverlay.phase === 'error' && (
              <div className="mt-4 space-y-3">
                <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-lg text-center">
                  <p className="text-sm text-red-600 dark:text-red-400">{genOverlay.errorMsg}</p>
                  <p className="text-xs text-muted-foreground mt-1">آخر تأكيد {genOverlay.current.toLocaleString()} من {genOverlay.total.toLocaleString()} · بانتظار التأكيد {(genOverlay.total - genOverlay.current).toLocaleString()}</p>
                  <bdi className="text-xs font-mono break-all">{genOverlay.batchCode}</bdi>
                </div>
                {drafts.filter(d => d.operatorId === operatorId && d.batchCode === genOverlay.batchCode).map(d => (
                  <Button key={d.batchCode} className="w-full" onClick={() => runGeneration(d)}>استئناف بنفس رقم الدفعة</Button>
                ))}
                <Button variant="outline" size="sm" className="w-full" onClick={() => setGenOverlay({ open: false, current: 0, total: 0, phase: '', batchCode: '', count: 0, errorMsg: '' })}>
                  إغلاق
                </Button>
              </div>
            )}
          </div>
        </div>
      )}
      <div dir="rtl" className="relative z-10 space-y-4 min-w-0">
      {batchPdf && batchPdf.batchCode === filterBatch && operatorId && !isPlaceholderData && !pdf && (
        <section className="ao-card p-3 text-sm flex flex-wrap items-center gap-3">
          <span>الدفعة الكاملة · {batchPdf.total} كرت · ملفات PDF المجهزة {batchPdf.printCount}</span>
          {batchPdf.lastPdfAt && <span>آخر إعداد {formatLocal(batchPdf.lastPdfAt, 'dd/MM/yyyy HH:mm')}</span>}
          <Button disabled={generating} variant="outline" onClick={() => {
            const draft = {operatorId, batchCode:batchPdf.batchCode,totalQuantity:batchPdf.total,options:{profileId:batchPdf.profileId},pdfTemplateId:batchPdf.printCount?'@original':''}
            setPdf({draft,busy:false})
          }}>اختيار قالب للدفعة</Button>
        </section>
      )}
      {(canIssue || canReadProfiles) && pdf && pdf.draft.operatorId === operatorId && (
        <section className="ao-card p-4 space-y-2 text-sm" aria-live="polite">
          <p>صدرت الدفعة · <bdi className="break-all">{pdf.draft.batchCode}</bdi> · {pdf.draft.totalQuantity} كرت</p>
          {pdf.busy ? <p>جارٍ تجهيز ملف PDF…</p> : <>
            {batchPdf && batchPdf.batchCode===pdf.draft.batchCode && batchPdf.printCount>0 && <p>سبق تجهيز هذه الدفعة. إعادة الإخراج تطبع الأرقام نفسها. تحقّق من النسخ الموزعة قبل الطباعة.</p>}
            {pdf.error && <p role="alert">{pdf.error} الكروت محفوظة ولا تحتاج إلى إصدارها مجددًا.</p>}
            <div className="flex flex-wrap items-center gap-3">
              {pdf.url && <>
                <a className="text-primary font-bold underline" href={pdf.url} target="_blank" rel="noopener">فتح PDF</a>
                <a className="underline" href={pdf.url} download={pdf.draft.batchCode + '.pdf'}>تنزيل الملف</a>
              </>}
              <select aria-label="تغيير قالب الدفعة" className="max-w-full p-2 bg-background border rounded"
                value={pdf.draft.pdfTemplateId || ''} onChange={e => setPdf({ busy: false, draft: { ...pdf.draft, pdfTemplateId: e.target.value } })}>
                {batchPdf?.printCount && batchPdf.batchCode===pdf.draft.batchCode ? <option value="@original">تصميم أول ملف محفوظ</option> : null}
                {templateOptions(pdf.draft.options.profileId)}
              </select>
              <Button variant="outline" disabled={generating} onClick={() => void openBatchPdf(pdf.draft, reserveWindow(), true)}>تجهيز PDF لنفس الكروت</Button>
              <Button variant="ghost" onClick={() => setPdf(undefined)}>إغلاق</Button>
            </div>
          </>}
        </section>
      )}
      {canIssue && !genOverlay.open && drafts.filter(d => d.operatorId === operatorId).map(draft => (
        <section key={draft.batchCode} className="ao-card p-4 border border-primary/30 text-sm space-y-2">
          <h2 className="font-bold">إصدار يحتاج تأكيدًا · <bdi className="font-mono text-xs break-all">{draft.batchCode}</bdi></h2>
          <p>{profiles.find(p => p.id === draft.options.profileId)?.name || draft.options.profileId} · آخر تأكيد {draft.confirmed.toLocaleString()} من {draft.totalQuantity.toLocaleString()} · بانتظار التأكيد {(draft.totalQuantity - draft.confirmed).toLocaleString()}</p>
          <div className="flex gap-2 flex-wrap">
            <Button disabled={pdf?.busy} onClick={() => runGeneration(draft)}>استئناف الدفعة</Button>
            <Button variant="outline" onClick={() => { clearFilters(); setFilterBatch(draft.batchCode); }}>عرض الكروت</Button>
            <Button variant="outline" onClick={async () => {
              if (await showConfirm('إزالة تذكير الاستئناف من هذا المتصفح؟ ستبقى الكروت الصادرة محفوظة. راجع الدفعة قبل إنشاء أخرى.')) forgetDraft(draft);
            }}>إزالة التذكير</Button>
          </div>
        </section>
      ))}
      {/* Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-card rounded-xl border border-border p-3  hover:border-border transition relative">
          <div className="flex items-center justify-between"><div><p className="text-[13px] font-medium text-muted-foreground">إجمالي كروت الهوتسبوت</p><p className="text-lg sm:text-2xl font-bold text-foreground drop-shadow-none mt-1">{stats.total}</p><p className="text-xs text-muted-foreground">منها {stats.sold} مباعة</p></div><Ticket className="h-6 w-6 text-brand-500" /></div>
          {isSSEConnected && <div className="absolute top-2 end-2" title="التحديث المباشر متصل"><Wifi className="h-3 w-3 text-green-600 dark:text-green-400 animate-pulse" /></div>}
        </div>
        <div className="ao-card p-3">
          <div className="flex items-center justify-between"><div><p className="text-[13px] font-medium text-muted-foreground">الكروت غير المستخدمة</p><p className="text-lg sm:text-2xl font-bold text-foreground drop-shadow-none mt-1">{stats.waiting}</p></div><Ticket className="h-6 w-6 text-amber-400" /></div>
        </div>
        <div className="ao-card p-3">
          <div className="flex items-center justify-between"><div><p className="text-[13px] font-medium text-muted-foreground">الكروت النشطة</p><p className="text-lg sm:text-2xl font-bold text-foreground drop-shadow-none mt-1">{stats.active}</p></div><Ticket className="h-6 w-6 text-green-600 dark:text-green-400" /></div>
        </div>
        <div className="ao-card p-3">
          <div className="flex items-center justify-between"><div><p className="text-[13px] font-medium text-muted-foreground">الكروت المنتهية</p><p className="text-lg sm:text-2xl font-bold text-foreground drop-shadow-none mt-1">{stats.expired}</p></div><Ticket className="h-6 w-6 text-red-600 dark:text-red-400 drop-shadow-md " /></div>
        </div>
        <div className="bg-card rounded-xl border border-border p-3  hover:border-border transition col-span-2 lg:col-span-1">
          <div className="flex items-center justify-between"><div><p className="text-[13px] font-medium text-muted-foreground">قيمة النتائج المثبتة</p><p className="text-xl font-bold text-foreground drop-shadow-none mt-1">{formatCurrency(stats.matchedValue)}</p></div><Ticket className="h-6 w-6 text-pink-500" /></div>
        </div>
      </div>

      {/* Header */}
      <div className="ao-card p-4 flex flex-col gap-3">
        <div>
          <h1 className="text-[1.375rem] sm:text-2xl font-bold text-foreground tracking-tight">إدارة المستخدمين والكروت</h1>
          <p className="text-xs sm:text-sm text-muted-foreground mt-1">البحث والتصفية وإدارة كروت الهوتسبوت</p>
        </div>
        <nav aria-label="إدارة الهوتسبوت" className="flex flex-wrap gap-2 text-sm">
          <span aria-current="page" className="rounded-lg bg-primary px-3 py-2 text-primary-foreground">المستخدمون والكروت</span>
          <Link href="/admin/sessions/hotspot" className="rounded-lg border border-border px-3 py-2 hover:bg-muted">الجلسات</Link>
          <Link href="/admin/hotspot/rekap-voucher" className="rounded-lg border border-border px-3 py-2 hover:bg-muted">ملخص الكروت</Link>
        </nav>
        <div className="flex gap-1.5 flex-wrap">
          <Button variant="outline" size="sm" onClick={handleDownloadTemplate} className="h-7 text-[11px] px-2"><Download className="h-3 w-3 mr-1" />{t('nav.template')}</Button>
          <Button variant="outline" size="sm" onClick={handleExportExcel} disabled={listPending || !voucherSnapshot || !!exporting} aria-busy={exporting === 'excel'} className="h-7 text-[11px] px-2 border-success text-success hover:bg-success/10">{exporting === 'excel' ? <Loader2 className="h-3 w-3 mr-1 animate-spin" /> : <Download className="h-3 w-3 mr-1" />}Excel</Button>
          <Button variant="outline" size="sm" onClick={handleExportPDFList} disabled={listPending || !voucherSnapshot || !!exporting} aria-busy={exporting === 'pdf'} className="h-7 text-[11px] px-2 border-destructive text-destructive hover:bg-destructive/10">{exporting === 'pdf' ? <Loader2 className="h-3 w-3 mr-1 animate-spin" /> : <Download className="h-3 w-3 mr-1" />}PDF</Button>
          <Button variant="outline" size="sm" onClick={handleExportVoucherCards} disabled={listPending} className="h-7 text-[11px] px-2 border-primary text-primary hover:bg-primary/10"><Printer className="h-3 w-3 mr-1" />طباعة كروت الصفحة</Button>
          <Button variant="outline" size="sm" onClick={handlePrintBatch} disabled={filtersPending} className="h-7 text-[11px] px-2 border-[#800020] text-[#800020] hover:bg-[#800020]/10 dark:border-[#e5989b] dark:text-[#e5989b]"><Layers className="h-3 w-3 me-1" />طباعة دفعية (25,000)</Button>
          {canIssue && <Button variant="outline" size="sm" title="استيراد CSV وExcel وPDF أو لصق الكروت" onClick={() => setIsImportDialogOpen(true)} className="h-7 text-[11px] px-2"><Upload className="h-3 w-3 mr-1" />استيراد الكروت</Button>}
          {canIssue ? <>
          <Button variant="outline" size="sm" onClick={() => { setFormData(prev => ({...prev, quantity: '1'})); setIsGenerateDialogOpen(true); }} className="h-7 text-[11px] px-2"><Plus className="h-3 w-3 me-1" />إضافة مستخدم واحد</Button>
          <Dialog open={isGenerateDialogOpen} onOpenChange={setIsGenerateDialogOpen} modal={false}>
            <DialogTrigger asChild><Button size="sm" className="h-7 text-[11px] px-2"><Plus className="h-3 w-3 mr-1" />إضافة مجموعة</Button></DialogTrigger>
            <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
              <DialogHeader className="border-b pb-3">
                <DialogTitle className="text-base font-semibold">{t('hotspot.generateVoucher')}</DialogTitle>
                <DialogDescription className="text-xs text-muted-foreground">{t('hotspot.bulkGenerate')}</DialogDescription>
              </DialogHeader>
              <form onSubmit={handleGenerate} className="space-y-4 pt-2">
                {/* Profile & Quantity - Most Important */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-4 bg-primary/5 rounded-lg border border-primary/20">
                  <div>
                    <Label className="text-sm font-medium text-foreground">{t('hotspot.profile')} *</Label>
                    <Select value={formData.profileId} onValueChange={(v) => setFormData({ ...formData, profileId: v, agentId: '' })} required>
                      <SelectTrigger className="h-10 text-sm mt-1.5">
                        <SelectValue placeholder={t('common.select')} />
                      </SelectTrigger>
                      <SelectContent>
                        {profiles.filter(p => p.isActive !== false).map(p => (
                          <SelectItem key={p.id} value={p.id} className="text-sm">
                            <div className="flex items-center justify-between w-full">
                              <span>{p.name}</span>
                              <span className="ml-2 text-primary font-medium">{formatCurrency(p.sellingPrice)}</span>
                            </div>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label className="text-sm font-medium text-foreground">{t('common.quantity')} *</Label>
                    <Input
                      type="number"
                      inputMode="numeric"
                      min="1"
                      max={formData.agentId ? 500 : 25000}
                      {...LTR_ENGLISH_INPUT_PROPS}
                      value={formData.quantity}
                      onChange={(e) => setFormData({ ...formData, quantity: sanitizeIntegerInput(e.target.value) })}
                      className="h-10 text-sm mt-1.5 font-mono"
                      placeholder="1 - 25000"
                      required
                    />
                    <p className="text-xs text-muted-foreground mt-1">{formData.agentId ? 'حتى 500 كرت عند التخصيص المباشر' : t('hotspot.maxPerBatch')}</p>
                  </div>
                </div>

                {/* Total Price Display */}
                {selectedProfile && formData.quantity && (
                  <div className="p-4 bg-teal-500 rounded-lg text-white">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-xs opacity-90">{t('hotspot.totalValue')}</p>
                        <p className="text-lg sm:text-2xl font-bold">{formatCurrency(selectedProfile.sellingPrice * parseInt(formData.quantity || '0'))}</p>
                      </div>
                      <div className="text-right">
                        <p className="text-xs opacity-90">{t('hotspot.items')}</p>
                        <p className="text-xl font-semibold">{parseInt(formData.quantity || '0').toLocaleString()}</p>
                      </div>
                    </div>
                  </div>
                )}

                {/* Code Configuration */}
                <div className="space-y-3">
                  <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
                    <Ticket className="h-4 w-4 text-primary" />
                    {t('hotspot.codeConfiguration')}
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <Label className="text-xs text-muted-foreground">{t('common.type')}</Label>
                      <Select value={formData.voucherType} onValueChange={(v) => setFormData({ ...formData, voucherType: v })}>
                        <SelectTrigger className="h-9 text-sm mt-1">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="username-only">اسم المستخدم فقط</SelectItem>
                          <SelectItem value="same">{t('hotspot.userPassSame')}</SelectItem>
                          <SelectItem value="different">{t('hotspot.userPassDiff')}</SelectItem>
                        </SelectContent>
                      </Select>
                      {formData.voucherType === 'username-only' && <p className="mt-1 text-xs text-muted-foreground">يدخل المشترك اسم المستخدم (رمز الكرت) فقط دون كلمة مرور، ويتم التحقق منه مركزيًا عبر RADIUS.</p>}
                    </div>
                    <div>
                      <Label className="text-xs text-muted-foreground">{t('hotspot.code')} {t('common.type')}</Label>
                      <Select value={formData.codeType} onValueChange={(v) => setFormData({ ...formData, codeType: v })}>
                        <SelectTrigger className="h-9 text-sm mt-1">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="alpha-upper">حروف إنجليزية كبيرة (A-Z)</SelectItem>
                          <SelectItem value="alpha-lower">حروف إنجليزية صغيرة (a-z)</SelectItem>
                          <SelectItem value="alpha-mixed">حروف إنجليزية كبيرة وصغيرة (A-Za-z)</SelectItem>
                          <SelectItem value="numeric">أرقام إنجليزية فقط (1-9)</SelectItem>
                          <SelectItem value="clear">رموز واضحة للطباعة بأحرف وأرقام متباعدة الشكل</SelectItem>
                          <SelectItem value="alphanumeric-upper">حروف كبيرة وأرقام إنجليزية (A-Z, 0-9)</SelectItem>
                          <SelectItem value="alphanumeric-lower">حروف صغيرة وأرقام إنجليزية (a-z, 0-9)</SelectItem>
                          <SelectItem value="alphanumeric-mixed">حروف كبيرة وصغيرة وأرقام إنجليزية (A-Za-z, 0-9)</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <Label className="text-xs text-muted-foreground">{t('hotspot.prefixOptional')}</Label>
                      <Input
                        {...LTR_ENGLISH_INPUT_PROPS}
                        value={formData.prefix}
                        onChange={(e) => setFormData({ ...formData, prefix: sanitizeVoucherPrefix(e.target.value, 5) })}
                        maxLength={5}
                        className="h-9 text-sm mt-1 font-mono"
                        placeholder="HS- (A-Z, a-z, 0-9)"
                      />
                      <p className="text-[11px] text-muted-foreground mt-0.5">يُسمح بالحروف الإنجليزية والأرقام والرموز (- _ .)</p>
                    </div>
                    <div>
                      <Label className="text-xs text-muted-foreground">{t('hotspot.lengthLabel')}</Label>
                      <Input
                        type="number"
                        inputMode="numeric"
                        min="4"
                        max="12"
                        {...LTR_ENGLISH_INPUT_PROPS}
                        value={formData.codeLength}
                        onChange={(e) => setFormData({ ...formData, codeLength: sanitizeIntegerInput(e.target.value) })}
                        className="h-9 text-sm mt-1 font-mono"
                        required
                      />
                      <p className="text-[11px] text-muted-foreground mt-0.5">يشمل البادئة؛ مثال: البادئة <bdi dir="ltr">"HS-"</bdi> مع طول 7 = <bdi dir="ltr">"HS-"</bdi> + 4 رموز عشوائية إنجليزية</p>
                    </div>
                  </div>
                </div>

                <p className="text-xs text-muted-foreground" aria-live="polite">السعة النظرية قبل طرح الرموز المحجوزة · <bdi>{capacity.toLocaleString('en-US')}</bdi>
                  {Number(formData.quantity)>capacity && <strong className="text-destructive"> · زد الطول أو قصّر البادئة</strong>}</p>
                {/* Assignment & Options */}
                <div className="space-y-3">
                  <h3 className="text-sm font-semibold text-foreground">{t('hotspot.assignmentOptions')}</h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <Label className="text-xs text-muted-foreground">نطاق استخدام الكرت</Label>
                      <Select value={allRadius?'all':formData.routerId} onValueChange={v=>{
                        setAllRadius(v==='all');setExtraRouters([])
                        setFormData({...formData,routerId:v==='all'?'':v,agentId:''})
                      }}>
                        <SelectTrigger className="mt-1 h-10 text-sm"><SelectValue placeholder="اختر الراوتر الرئيسي" /></SelectTrigger>
                        <SelectContent>
                          {globalAdmin && <SelectItem value="all">جميع شبكات RADIUS بما فيها أي شبكة تضاف لاحقًا</SelectItem>}
                          {radiusRouters.map(r=><SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>)}
                        </SelectContent>
                      </Select>
                      <p className="mt-1 text-xs text-muted-foreground">يُحفظ الكرت في حضرموت فقط. يحدد الاختيار مكان الدخول.</p>
                      {globalAdmin && formData.routerId && !formData.agentId && radiusRouters.length>1 &&
                        <details className="mt-2 rounded-lg border p-2 text-xs">
                          <summary className="cursor-pointer">السماح براوترات إضافية ({extraRouters.length})</summary>
                          {radiusRouters.filter(r=>r.id!==formData.routerId).map(r=>
                            <label key={r.id} className="flex min-h-10 items-center gap-2">
                              <input type="checkbox" checked={extraRouters.includes(r.id)}
                                disabled={extraRouters.length>=32&&!extraRouters.includes(r.id)}
                                onChange={e=>setExtraRouters(e.target.checked?[...extraRouters,r.id]:extraRouters.filter(id=>id!==r.id))}/>{r.name}
                            </label>)}
                        </details>}
                    </div>
                    {canManage && <label className="block text-xs font-medium text-muted-foreground">
                      الموزع (اختياري)
                      <select className="mt-1 block h-9 w-full rounded-md border border-border bg-card px-2 text-sm text-foreground"
                        value={formData.agentId} onChange={event => {
                          const agent = eligibleAgents.find(a => a.id === event.target.value)
                          if(agent){setExtraRouters([]);setAllRadius(false)}
                          setFormData({ ...formData, agentId:agent?.id ?? '', routerId:agent?.routerId ?? formData.routerId })
                        }}>
                        <option value="">دون موزع</option>
                        {eligibleAgents.map(a => <option key={a.id} value={a.id}>{a.name} · {a.router?.name}</option>)}
                      </select>
                      <span className="mt-1 block">{eligibleAgents.length ? 'اختيار الموزع يحدّد شبكته تلقائيًا.' : 'لا يوجد موزع متاح لهذه الشبكة والباقة.'}</span>
                    </label>}
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={stockOnly} onChange={e => setStockOnly(e.target.checked)} />
                      إصدار الكروت دون تجهيز PDF
                    </label>
                  </div>
                  {stockOnly ? <p className="text-xs text-muted-foreground">{formData.agentId ? 'تُحفظ الدفعة للموزع بعد مراجعة الصافي.' : 'يمكن تخصيص المخزون لاحقًا من خيار تعديل الكروت.'}</p> :
                  <label className="block space-y-1 text-sm">قالب الصورة لملف PDF
                    <select aria-label="قالب الصورة لملف PDF" className="block w-full border rounded bg-background p-2"
                      value={pdfTemplateId} onChange={e => setPdfTemplateId(e.target.value)}>
                      {templateOptions(formData.profileId)}
                    </select>
                    <span className="block text-xs text-muted-foreground">يفتح الملف بعد اكتمال الدفعة. اختيار قالب آخر هنا يخص هذه الدفعة فقط.</span>
                  </label>}
                  <div className="flex items-center justify-between p-3 bg-muted rounded-lg border border-border">
                    <div>
                      <p className="text-sm font-medium">ربط الكرت بأول جهاز</p>
                      <p className="text-xs text-muted-foreground mt-1">خدمة الإصدار الحالية لا تفرض الربط. يمكن استخدام الكرت من جهاز آخر وفق ضوابط الباقة.</p>
                    </div>
                  </div>
                </div>

                <DialogFooter className="gap-2 pt-4 border-t">
                  <Button 
                    type="button" 
                    variant="outline" 
                    size="sm" 
                    onClick={() => setIsGenerateDialogOpen(false)} 
                    className="h-9 text-sm"
                  >
                    {t('common.cancel')}
                  </Button>
                  <Button 
                    type="submit" 
                    size="sm" 
                    disabled={reviewing || pdf?.busy || generating || !operatorId || Number(formData.quantity)>capacity}
                    className="h-9 text-sm px-6"
                  >
                    {reviewing ? 'جارٍ التحقق…' : formData.agentId && !generating ? 'مراجعة التخصيص' : generating ? (
                      <>
                        <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                        {t('common.loading')}
                      </>
                    ) : (
                      <>
                        <Plus className="h-4 w-4 mr-2" />
                        {t('hotspot.generateVoucher')}
                      </>
                    )}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
          </> : <p className="text-xs text-muted-foreground">إصدار الكروت يتطلب صلاحية التوليد وعرض باقات الهوت سبوت في هذه الشبكة.</p>}
        </div>
      </div>

      {canManage && <RadiusStockAudit routers={radiusRouters} globalAdmin={globalAdmin}/> }
      {/* Filters */}
      <div className="ao-card p-3">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-[repeat(6,minmax(0,1fr))_minmax(150px,1.3fr)] [&_select]:min-w-0 [&_select]:w-full">
          <div className="relative col-span-2 xl:col-span-1">
            <Search className="absolute start-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
            <input type="text" placeholder={t('common.search')} value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className="h-full w-full ps-7 pe-6 py-1.5 text-xs bg-card border border-border rounded focus:outline-none focus:ring-4 focus:ring-primary/15 hover:border-primary/40" />
            {searchQuery && <button onClick={() => setSearchQuery('')} className="absolute end-1.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground" aria-label="إغلاق"><X className="h-3 w-3" /></button>}
          </div>
          <select value={filterProfile || 'all'} onChange={(e) => setFilterProfile(e.target.value)} className="px-2 py-1.5 text-xs bg-muted border border-border rounded"><option value="all">{t('common.all')} {t('nav.profiles')}</option>{profiles.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
          <select value={filterRouter || 'all'} onChange={(e) => setFilterRouter(e.target.value)} className="px-2 py-1.5 text-xs bg-muted border border-border rounded"><option value="all">{t('common.all')} {t('nav.routers')}</option>{routers.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
          <select value={filterAgent || 'all'} onChange={(e) => setFilterAgent(e.target.value)} className="px-2 py-1.5 text-xs bg-muted border border-border rounded"><option value="all">{t('common.all')} {t('nav.agent')}</option>{agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
          <select value={filterBatch || 'all'} onChange={(e) => setFilterBatch(e.target.value)} className="px-2 py-1.5 text-xs bg-muted border border-border rounded"><option value="all">جميع الدفعات</option>{batches.map(b => <option key={b} value={b}>{b}</option>)}</select>
          <select value={filterStatus || 'all'} onChange={(e) => setFilterStatus(e.target.value)} className="px-2 py-1.5 text-xs bg-muted border border-border rounded"><option value="all">{t('common.all')} {t('common.status')}</option><option value="ACTIVE">{t('hotspot.active')}</option><option value="EXPIRED">{t('hotspot.expired')}</option><option value="WAITING">{t('hotspot.waiting')}</option><option value="SOLD">مباعة</option><option value="PAUSED">الموقوفة من إدارة الكروت</option><option value="DISABLED">موقوفة (معطلة)</option></select>
          <div className="flex min-w-0 items-center rounded border border-border bg-muted focus-within:ring-2 focus-within:ring-primary/40">
            <label className="relative flex min-w-0 flex-1 items-center focus-within:[&_span]:sr-only">
              <span className={filterCreatedOn ? "sr-only" : "pointer-events-none absolute inset-x-5 text-center text-xs"}>تاريخ الإنشاء</span>
              <input type="date" dir="ltr" min="2000-01-01" max="2100-12-31"
                value={filterCreatedOn}
                onChange={e => { if (e.target.validity.valid) setFilterCreatedOn(e.target.value) }}
                title="تاريخ الإنشاء بتوقيت عدن"
                className={`min-h-9 w-full min-w-0 bg-transparent px-1 text-xs outline-none ${filterCreatedOn ? 'text-foreground' : 'text-transparent focus:text-foreground'}`}
              />
            </label>
            {filterCreatedOn && <button type="button" aria-label="مسح تاريخ الإنشاء"
              className="flex h-9 w-7 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground"
              onClick={() => setFilterCreatedOn('')}><X className="h-4 w-4" aria-hidden /></button>}
          </div>
        </div>
      </div>

      {hasFilters&&<div className="ao-card p-3 flex items-center justify-between gap-2 flex-wrap"><span className="text-sm">النتائج مطابقة للفلاتر الحالية: {totalVouchers} · سعر غير مثبت {stats.matchedUnknown}{filterCreatedOn && <> · تاريخ الإنشاء بتوقيت عدن <bdi>{filterCreatedOn}</bdi></>}</span><Button variant="outline" size="sm" onClick={clearFilters}>عرض جميع الكروت</Button></div>}
      {/* Vouchers Table */}
      <div className="ao-card overflow-hidden">
        <div className="px-3 py-2 border-b border-border flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2"><span className="text-xs font-medium">الكروت في الصفحة ({vouchers.length})</span><HotspotDisplayMode value={view} onChange={setView} /></div>
          <div className="flex gap-1 flex-wrap">
            {selectedVouchers.length > 0 && (
              <>
                {canDelete && <button onClick={handleDeleteSelected} disabled={deletingVouchers} className="px-2 py-1 text-[11px] bg-destructive text-destructive-foreground rounded flex items-center gap-0.5">{deletingVouchers ? <Loader2 className="h-2.5 w-2.5 animate-spin" /> : <Trash2 className="h-2.5 w-2.5" />}{t('common.delete')} ({selectedVouchers.length})</button>}
                {canManage && <button onClick={openEditBatch} className="px-2 py-1 text-[11px] ao-gradient-primary text-white rounded flex items-center gap-0.5"><Pencil className="h-2.5 w-2.5" />تعديل ({selectedVouchers.length})</button>}
                {canSend && <button onClick={handleSendWhatsApp} className="px-2 py-1 text-[11px] bg-success text-success-foreground rounded flex items-center gap-0.5"><MessageCircle className="h-2.5 w-2.5" />واتساب ({selectedVouchers.length})</button>}
                <button onClick={handlePrintSelected} className="px-2 py-1 text-[11px] ao-gradient-primary text-white rounded flex items-center gap-0.5"><Printer className="h-2.5 w-2.5" />طباعة المحدد من الصفحة ({selectedVouchers.length})</button>
              </>
            )}
            {filterBatch && filterBatch !== 'all' && <button onClick={handlePrintBatch} disabled={filtersPending} className="px-2 py-1 text-[11px] bg-muted-foreground text-background rounded flex items-center gap-0.5"><Printer className="h-2.5 w-2.5" />طباعة المتاح من الدفعة عبر كل الصفحات</button>}
            {canDelete && stats.expired > 0 && (!voucherFilters.status || voucherFilters.status === 'EXPIRED') && (
              <button onClick={handleDeleteExpired} disabled={deletingVouchers || filtersPending}
                className="px-2 py-1 text-[11px] bg-destructive text-destructive-foreground rounded flex items-center gap-0.5 disabled:opacity-50">
                <Trash2 className="h-2.5 w-2.5" />معاينة حذف المنتهية ({stats.expired})
              </button>
            )}
            {canDelete && voucherFilters.batchCode && !voucherFilters.createdOn && !voucherFilters.search && !filtersPending && !voucherFilters.status && !voucherFilters.routerId && !voucherFilters.agentId && !voucherFilters.profileId && <button onClick={() => setDeleteBatchCode(filterBatch)} className="px-2 py-1 text-[11px] bg-destructive text-destructive-foreground rounded flex items-center gap-0.5"><Trash2 className="h-2.5 w-2.5" />حذف الدفعة كاملة</button>}
          </div>
        </div>

        {/* Mobile Card View */}
        <div hidden={view!=='cards'} className="space-y-3 p-3">
          {vouchers.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground"><Ticket className="w-8 h-8 mx-auto mb-2 opacity-40" /><p className="text-xs">{t('table.noResults')}</p></div>
          ) : (
            vouchers.map((v) => (
              <div key={v.id} className="bg-card rounded-xl border border-border p-3 space-y-2">
                {/* Header: Checkbox + Code + Status + Delete */}
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <div className="flex items-center gap-2 min-w-0">
                    {!v.pausedAt && v.status === 'WAITING' && (
                      <input type="checkbox" checked={selectedIds.has(v.id)} onChange={() => handleSelectVoucher(v.id)} className="rounded border-border w-4 h-4 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <span className="font-mono font-bold text-sm text-foreground">{v.code}</span>
                      {v.password && v.voucherType === 'different' && (
                        <div className="text-[11px] text-muted-foreground">P: {v.password}</div>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {!v.pausedAt && v.status === 'WAITING' && <Badge className="text-[11px] px-1.5 py-0.5 bg-warning/10 text-warning">{t('hotspot.waiting')}</Badge>}
                    {!v.pausedAt && v.status === 'ACTIVE' && <Badge className="text-[11px] px-1.5 py-0.5 bg-success/10 text-success">{t('hotspot.active')}</Badge>}
                    {!v.pausedAt && v.status === 'SOLD' && <Badge className="text-[11px] px-1 bg-primary/10 text-primary">مباع</Badge>}
                    {v.status === 'EXPIRED' && <Badge className="text-[11px] px-1.5 py-0.5 bg-destructive/10 text-destructive">{t('hotspot.expired')}</Badge>}
                    {canManage && <button disabled={!!v.pausedAt || v.status !== 'WAITING'} onClick={() => openEditSingle(v)} className="p-2 text-primary hover:bg-primary/10 rounded" title="تعديل الكرت"><Pencil className="h-4 w-4" /></button>}
                    {canDelete && <button disabled={!!v.pausedAt} onClick={() => handleDeleteVoucher(v.id, v.code)} className="p-2 text-destructive hover:bg-destructive/10 rounded" title="حذف الكرت">
                      <Trash2 className="h-4 w-4" />
                    </button>}
                  </div>
                </div>

                {access(v)}
                {/* Details Grid */}
                <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
                  <div className="flex flex-col">
                    <span className="text-[11px] text-muted-foreground">{t('hotspot.profile')}</span>
                    <span className="text-sm text-foreground font-medium truncate">{v.profile.name}</span>
                  </div>
                  <div className="flex flex-col">
                    <span className="text-[11px] text-muted-foreground">{t('hotspot.price')}</span>
                    <span className="text-sm text-foreground font-medium">{v.profile.sellingPrice == null ? 'غير مثبت' : formatCurrency(v.profile.sellingPrice)}</span>
                  </div>
                  <div className="flex flex-col">
                    <span className="text-[11px] text-muted-foreground">{t('nav.router')}</span>
                    <span>{v.router ? <Badge variant="outline" className="text-[11px] px-1 mt-0.5"><bdi className="whitespace-normal break-words">{v.router.name?.trim() || '—'}</bdi>{!!v.extraRouterIds?.length&&<span className="whitespace-normal break-words"> · {v.extraRouterIds.map(id=>routers.find(r=>r.id===id)?.name||'غير متاح').join('، ')}</span>}</Badge> : <span className="text-xs text-muted-foreground">عام</span>}</span>
                  </div>
                  <div className="flex flex-col">
                    <span className="text-[11px] text-muted-foreground">{t('nav.agent')}</span>
                    <span>{v.agent ? <Badge variant="secondary" className="text-[11px] px-1 mt-0.5">{v.agent.name}</Badge> : <span className="text-xs text-muted-foreground">-</span>}</span>
                  </div>
                  <div className="flex flex-col">
                    <span className="text-[11px] text-muted-foreground">{t('hotspot.generated')}</span>
                    <span className="text-[11px]">{formatLocal(v.createdAt, 'dd/MM/yy HH:mm')}</span>
                  </div>
                  {v.firstLoginAt && (
                    <div className="flex flex-col">
                      <span className="text-[11px] text-muted-foreground">{t('hotspot.firstLogin')}</span>
                      <span className="text-[11px]">{formatLocal(v.firstLoginAt, 'dd/MM/yy HH:mm')}</span>
                    </div>
                  )}
                  {v.expiresAt && (
                    <div className="flex flex-col col-span-2">
                      <span className="text-[11px] text-muted-foreground">{t('hotspot.validUntil')}</span>
                      <div className="flex items-center gap-2">
                        <span className="text-[11px]">{formatLocal(v.expiresAt, 'dd/MM/yy HH:mm')}</span>
                        {v.status === 'ACTIVE' && <span className="text-primary font-medium text-[11px]">{timeLeft(v.expiresAt)}</span>}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Desktop Table View */}
        <div hidden={view!=='table'} className="min-w-0">
          <Table dir="rtl" className="min-w-[950px] [&_th]:border-e [&_td]:border-e [&_th]:border-border [&_td]:border-border [&_th]:text-start">
            <TableHeader className="hr-sticky">
              <TableRow>
                <TableHead className="w-8 py-2"><input type="checkbox" checked={allSelected} onChange={handleSelectAll} className="rounded border-border w-3 h-3" /></TableHead>
                <TableHead className="text-[11px] py-2">#</TableHead>
                <TableHead className="text-[11px] py-2">المستخدم</TableHead>
                <TableHead className="text-[11px] py-2">المرور</TableHead>
                <TableHead className="text-[11px] py-2">الباقة</TableHead>
                <TableHead className="text-[11px] py-2">{t('nav.router')}</TableHead>
                <TableHead className="text-[11px] py-2">{t('nav.agent')}</TableHead>
                <TableHead className="text-[11px] py-2">{t('hotspot.price')}</TableHead>
                <TableHead className="text-[11px] py-2">{t('common.status')}</TableHead>
                <TableHead className="text-[11px] py-2">{t('hotspot.generated')}</TableHead>
                <TableHead className="text-[11px] py-2">{t('hotspot.firstLogin')}</TableHead>
                <TableHead className="text-[11px] py-2">{t('hotspot.validUntil')}</TableHead>
                <TableHead className="text-[11px] py-2 text-right"></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {vouchers.length === 0 ? (
                <TableRow><TableCell colSpan={13} className="text-center py-8 text-muted-foreground text-xs">{t('table.noResults')}</TableCell></TableRow>
              ) : (
                vouchers.map((v,index) => (
                  <TableRow key={v.id}>
                    <TableCell className="py-1.5">{!v.pausedAt && v.status === 'WAITING' && <input type="checkbox" checked={selectedIds.has(v.id)} onChange={() => handleSelectVoucher(v.id)} className="rounded border-border w-3 h-3" />}</TableCell>
                    <TableCell className="py-1.5 text-xs tabular-nums">{(currentPage-1)*pageSize+index+1}</TableCell>
                    <TableCell className="py-1.5 font-mono font-bold text-xs"><bdi>{v.code}</bdi></TableCell>
                    <TableCell className="py-1.5 font-mono text-xs"><bdi>{v.password && v.voucherType === 'different' ? v.password : '—'}</bdi></TableCell>
                    <TableCell className="py-1.5 text-xs">{v.profile.name}</TableCell>
                    <TableCell className="py-1.5">{v.router ? <Badge variant="outline" className="text-[11px] px-1"><bdi className="whitespace-normal break-words">{v.router.name?.trim() || '—'}</bdi>{!!v.extraRouterIds?.length&&<span className="whitespace-normal break-words"> · {v.extraRouterIds.map(id=>routers.find(r=>r.id===id)?.name||'غير متاح').join('، ')}</span>}</Badge> : <span className="text-[11px] text-muted-foreground">عام</span>}</TableCell>
                    <TableCell className="py-1.5">{v.agent ? <Badge variant="secondary" className="text-[11px] px-1">{v.agent.name}</Badge> : <span className="text-[11px] text-muted-foreground">-</span>}</TableCell>
                    <TableCell className="py-1.5 text-xs font-medium">{v.profile.sellingPrice == null ? 'غير مثبت' : formatCurrency(v.profile.sellingPrice)}</TableCell>
                    <TableCell className="py-1.5">
                      {access(v)}
                      {!v.pausedAt && v.status === 'WAITING' && <Badge className="text-[11px] px-1 bg-warning/10 text-warning">{t('hotspot.waiting')}</Badge>}
                      {!v.pausedAt && v.status === 'ACTIVE' && <Badge className="text-[11px] px-1 bg-success/10 text-success">{t('hotspot.active')}</Badge>}
                      {!v.pausedAt && v.status === 'SOLD' && <Badge className="text-[11px] px-1 bg-primary/10 text-primary">مباع</Badge>}
                      {v.status === 'EXPIRED' && <Badge className="text-[11px] px-1 bg-destructive/10 text-destructive">{t('hotspot.expired')}</Badge>}
                    </TableCell>
                    <TableCell className="py-1.5 text-[11px]">{v.createdAt ? <div><div>{formatLocal(v.createdAt, 'dd/MM/yyyy')}</div><div className="text-muted-foreground">{formatLocal(v.createdAt, 'HH:mm:ss')}</div></div> : <span className="text-muted-foreground">-</span>}</TableCell>
                    <TableCell className="py-1.5 text-[11px]">{v.firstLoginAt ? <div><div>{formatLocal(v.firstLoginAt, 'dd/MM/yyyy')}</div><div className="text-muted-foreground">{formatLocal(v.firstLoginAt, 'HH:mm:ss')}</div></div> : <span className="text-muted-foreground italic">-</span>}</TableCell>
                    <TableCell className="py-1.5 text-[11px]">{v.expiresAt ? <div><div>{formatLocal(v.expiresAt, 'dd MMM yyyy HH:mm')}</div>{v.status === 'ACTIVE' && <div className="text-primary font-medium">{timeLeft(v.expiresAt)}</div>}</div> : <span className="text-muted-foreground">-</span>}</TableCell>
                    <TableCell className="py-1.5 text-right">
                      <div className="flex items-center justify-end gap-0.5">
                        {canManage && <button disabled={!!v.pausedAt || v.status !== 'WAITING'} onClick={() => openEditSingle(v)} className="p-1 text-primary hover:bg-primary/10 rounded" title="تعديل الكرت"><Pencil className="h-3 w-3" /></button>}
                        {canDelete && <button disabled={!!v.pausedAt} onClick={() => handleDeleteVoucher(v.id, v.code)} className="p-1 text-destructive hover:bg-destructive/10 rounded" title="حذف الكرت"><Trash2 className="h-3 w-3" /></button>}
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>

        {/* Pagination */}
        <div className="px-3 sm:px-4 py-3 border-t border-border bg-card">
          <Pagination
            page={currentPage}
            totalPages={totalPages}
            total={totalVouchers}
            limit={pageSize}
            onPageChange={(p) => setCurrentPage(p)}
            disabled={loading}
            pageSizeOptions={[50, 100, 200, 500, 1000]}
            onLimitChange={(v) => { setPageSize(v); setCurrentPage(1); }}
            alwaysVisible
          />
        </div>
      </div>

      {/* Edit Dialog */}
      <Dialog open={isEditDialogOpen} onOpenChange={setIsEditDialogOpen} modal={false}>
        <DialogContent className="max-w-md">
          <DialogHeader className="border-b pb-3">
            <DialogTitle className="text-base font-semibold flex items-center gap-2">
              <Pencil className="h-4 w-4 text-primary" />
              {editMode === 'batch' ? `تعديل ${editTargetIds.length} كرت` : 'تعديل الكرت'}
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              {editMode === 'batch'
                ? `تعديل البيانات لـ ${editTargetIds.length} كرت دفعة واحدة. الحقول الفارغة لن يتم تعديلها.`
                : 'تعديل تعيين الوكيل أو الراوتر أو الباقة لهذا الكرت.'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 pt-2">
            {/* Profile */}
            <div>
              <Label className="text-xs font-medium">{t('hotspot.profile')}{editMode === 'batch' && <span className="text-muted-foreground ml-1">(فارغ = بدون تغيير)</span>}</Label>
              <Select
                value={editForm.profileId || 'keep'}
                onValueChange={(v) => setEditForm({ ...editForm, profileId: v === 'keep' ? '' : v })}
              >
                <SelectTrigger className="h-9 text-sm mt-1">
                  <SelectValue placeholder={editMode === 'batch' ? 'بدون تغيير' : t('common.select')} />
                </SelectTrigger>
                <SelectContent>
                  {editMode === 'batch' && <SelectItem value="keep">- بدون تغيير -</SelectItem>}
                  {profiles.map(p => (
                    <SelectItem key={p.id} value={p.id}>{p.name} ({formatCurrency(p.sellingPrice)})</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {/* Router */}
            <div>
              <Label className="text-xs font-medium">{t('nav.router')}{editMode === 'batch' && <span className="text-muted-foreground ml-1">(فارغ = بدون تغيير)</span>}</Label>
              <Select
                value={editForm.clearRouter ? 'clear' : editForm.routerId || 'keep'}
                onValueChange={(v) => {setEditExtra(undefined);setEditForm({ ...editForm, routerId: v === 'keep' || v === 'clear' ? '' : v, clearRouter: v === 'clear' })}}
              >
                <SelectTrigger className="h-9 text-sm mt-1">
                  <SelectValue placeholder={editMode === 'batch' ? 'بدون تغيير' : t('common.all')} />
                </SelectTrigger>
                <SelectContent>
                  {editMode === 'batch' && <SelectItem value="keep">- بدون تغيير -</SelectItem>}
                  {globalAdmin&&<SelectItem value="clear">عام (جميع شبكات RADIUS)</SelectItem>}
                  {radiusRouters.map(r => (
                    <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {globalAdmin && editForm.routerId && !editForm.agentId && <details className="rounded-lg border p-2 text-xs">
              <summary className="cursor-pointer">نطاق الدخول الإضافي</summary>
              <label className="flex min-h-10 items-center gap-2">
                <input type="checkbox" checked={editExtra!==undefined} onChange={e=>setEditExtra(e.target.checked?[]:undefined)}/>
                استبدال القائمة كاملة (اتركها فارغة للاكتفاء بالراوتر الرئيسي)
              </label>
              {editExtra && radiusRouters.filter(r=>r.id!==editForm.routerId).map(r=>
                <label key={r.id} className="flex min-h-10 items-center gap-2">
                  <input type="checkbox" checked={editExtra.includes(r.id)}
                    disabled={editExtra.length>=32&&!editExtra.includes(r.id)}
                    onChange={e=>setEditExtra(e.target.checked?[...editExtra,r.id]:editExtra.filter(id=>id!==r.id))}/>{r.name}
                </label>)}
            </details>}
            {/* Agent */}
            <div>
              <Label className="text-xs font-medium">{t('nav.agent')}{editMode === 'batch' && <span className="text-muted-foreground ml-1">(فارغ = بدون تغيير)</span>}</Label>
              <Select
                value={editForm.clearAgent ? 'clear' : editForm.agentId || 'keep'}
                onValueChange={(v) => setEditForm({ ...editForm, agentId: v === 'keep' || v === 'clear' ? '' : v, clearAgent: v === 'clear' })}
              >
                <SelectTrigger className="h-9 text-sm mt-1">
                  <SelectValue placeholder={editMode === 'batch' ? 'بدون تغيير' : t('hotspot.noAgent')} />
                </SelectTrigger>
                <SelectContent>
                  {editMode === 'batch' && <SelectItem value="keep">- بدون تغيير -</SelectItem>}
                  <SelectItem value="clear">{t('hotspot.noAgent')} (إزالة الوكيل)</SelectItem>
                  {agents.map(a => (
                    <SelectItem key={a.id} value={a.id}>{a.name} ({a.phone})</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter className="gap-2 pt-4 border-t">
            <Button variant="outline" size="sm" onClick={() => setIsEditDialogOpen(false)} className="h-9 text-sm">{t('common.cancel')}</Button>
            <Button size="sm" onClick={handleEditSave} disabled={editSaving} className="h-9 text-sm px-6">
              {editSaving ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" />{t('common.loading')}</> : <><Check className="h-4 w-4 mr-2" />حفظ</>}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* WhatsApp Dialog */}
      <Dialog open={isWhatsAppDialogOpen} onOpenChange={setIsWhatsAppDialogOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle className="text-sm">{t('whatsapp.send')}</DialogTitle><DialogDescription className="text-xs">{t('whatsapp.send')} {selectedVouchers.length} voucher(s)</DialogDescription></DialogHeader>
          <div><Label className="text-[11px]">{t('whatsapp.phoneNumber')}</Label><Input type="tel" placeholder="+967XXXXXXXXX" value={whatsappPhone} onChange={(e) => setWhatsappPhone(e.target.value)} className="h-8 text-xs" /></div>
          <DialogFooter className="gap-2"><Button variant="outline" size="sm" onClick={() => { setIsWhatsAppDialogOpen(false); setWhatsappPhone(''); }} className="h-7 text-xs">{t('common.cancel')}</Button><Button size="sm" onClick={handleWhatsAppSubmit} disabled={sendingWhatsApp || !whatsappPhone} className="h-7 text-xs">{sendingWhatsApp ? <><Loader2 className="h-3 w-3 mr-1 animate-spin" />{t('common.loading')}</> : <><MessageCircle className="h-3 w-3 mr-1" />{t('whatsapp.send')}</>}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Batch Print / Export Job Modal (up to 25,000 vouchers in <=500-voucher chunks) */}
      <BatchPrintJobModal
        open={isBatchPrintModalOpen}
        onOpenChange={setIsBatchPrintModalOpen}
        batches={batches}
        profiles={profiles}
        routers={routers}
        agents={agents}
        templates={templates}
        defaultBatch={filterBatch}
        defaultProfile={filterProfile}
        defaultRouter={filterRouter}
        defaultAgent={filterAgent}
        defaultSearch={searchQuery.trim()}
        createdOn={voucherFilters.createdOn}
        selection={printSelection}
      />

      {canIssue && isImportDialogOpen && <VoucherImport profiles={profiles} routers={routers}
        onClose={() => setIsImportDialogOpen(false)}
        onSaved={(batchCode, count) => {
          setIsImportDialogOpen(false)
          clearFilters()
          setFilterBatch(batchCode)
          void queryClient.invalidateQueries({ queryKey: ['/api/hotspot/voucher'] })
          void showSuccess('تم استيراد ' + count + ' كرت. تعرض القائمة هذه الدفعة فقط.')
        }} />}

      {/* Delete Batch Confirmation */}
      <AlertDialog open={!!deleteBatchCode} onOpenChange={() => setDeleteBatchCode(null)}>
        <AlertDialogContent className="max-w-sm">
          <AlertDialogHeader><AlertDialogTitle className="text-sm">{t('common.delete')} Batch</AlertDialogTitle><AlertDialogDescription className="text-xs">{t('common.delete')} {t('hotspot.unused')}: <strong>{deleteBatchCode}</strong></AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel className="h-7 text-xs">{t('common.cancel')}</AlertDialogCancel><AlertDialogAction onClick={handleDeleteBatch} className="h-7 text-xs bg-destructive hover:bg-destructive/90">{t('common.delete')}</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      </div>
    </div>
  )
}
