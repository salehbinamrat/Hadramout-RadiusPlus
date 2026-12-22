"use client"

import { useState, useEffect, useCallback, useRef } from "react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Printer,
  Download,
  Loader2,
  CheckCircle2,
  AlertCircle,
  XCircle,
  RotateCcw,
  Layers,
  Play,
  Square,
  History,
  FileSpreadsheet,
} from "lucide-react"
import { buildUrl } from "@/lib/api"
import { showError, showSuccess } from "@/lib/sweetalert"
import { nextPrintChunk, showVoucherPreview, readVoucherFile, type PrintJobFormat, type PrintChunkStatus } from "@/lib/voucher-print-preview"

export type { PrintJobFormat }
export type PrintJobPaper = "a4" | "80" | "58"
export type PrintJobStatus = "queued" | "running" | "completed" | "cancelled" | "failed"
export type { PrintChunkStatus }

export interface PrintJobChunk {
  index: number
  pageCount?: number
  startOffset: number
  count: number
  status: PrintChunkStatus
  renderedAt: string | null
  attemptId?: string
  copy?: number
  copies?: Array<{ copy: number; at: string; confirmedAt?: string }>
  error: string | null
}

export interface VoucherPrintJobSummary {
  id: string
  idempotencyKey: string | null
  ownerUserId: string
  ownerIsGlobal: boolean
  routerId: string | null
  batchCode: string | null
  templateId: string | null
  paper: PrintJobPaper
  format: PrintJobFormat
  chunkSize: number
  issueProgress?: { issued: number; total: number }
  totalVouchers: number
  totalChunks: number
  status: PrintJobStatus
  createdAt: string
  updatedAt: string
  chunks: PrintJobChunk[]
  requiresReview?: boolean
  completedChunks: number
  failedChunks: number
  pendingChunks: number
  progressPercent: number
}

function formatLabel(job: VoucherPrintJobSummary) {
  const type = job.format.toUpperCase()
  return job.format === "html" || job.format === "pdf" ? type + " · " + job.paper.toUpperCase() : type
}

interface BatchPrintJobModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  batches: string[]
  profiles: Array<{ id: string; name: string; sellingPrice: number }>
  routers: Array<{ id: string; name: string; shortname: string }>
  agents: Array<{ id: string; name: string; phone: string }>
  templates: Array<{ id: string; name: string; isDefault?: boolean }>
  defaultBatch?: string
  defaultProfile?: string
  defaultRouter?: string
  defaultAgent?: string
  selection?: Array<{ id: string; code: string }> | null
  defaultSearch?: string
  createdOn?: string
}

const STATUS_META: Record<
  PrintJobStatus,
  { label: string; className: string }
> = {
  queued: {
    label: "جاهزة للبدء",
    className: "bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30",
  },
  running: {
    label: "قيد التنفيذ",
    className: "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30",
  },
  completed: {
    label: "مكتملة",
    className: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
  },
  cancelled: {
    label: "ملغاة",
    className: "bg-zinc-500/15 text-zinc-700 dark:text-zinc-300 border-zinc-500/30",
  },
  failed: {
    label: "بها أخطاء",
    className: "bg-red-500/15 text-red-700 dark:text-red-300 border-red-500/30",
  },
}

const CHUNK_META: Record<
  PrintChunkStatus,
  { label: string; className: string }
> = {
  pending: {
    label: "بانتظار",
    className: "bg-muted text-muted-foreground border-border",
  },
  rendered: {
    label: "تم التجهيز",
    className: "bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30",
  },
  opened: {
    label: "بانتظار تأكيدك",
    className: "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30",
  },
  confirmed: {
    label: "طباعة مؤكدة",
    className: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
  },
  failed: {
    label: "فشل",
    className: "bg-red-500/15 text-red-700 dark:text-red-300 border-red-500/30",
  },
  cancelled: {
    label: "ملغى",
    className: "bg-zinc-500/15 text-zinc-600 dark:text-zinc-400 border-zinc-500/30",
  },
}

function makeIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `bpj-${crypto.randomUUID()}`
  }
  return `bpj-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

export function BatchPrintJobModal({
  open,
  onOpenChange,
  batches,
  profiles,
  routers,
  agents,
  templates,
  defaultBatch = "",
  defaultProfile = "",
  defaultRouter = "",
  defaultAgent = "",
  selection,
  defaultSearch = "",
  createdOn,
}: BatchPrintJobModalProps) {
  const [batchCode, setBatchCode] = useState<string>("all")
  const [profileId, setProfileId] = useState<string>("all")
  const [routerId, setRouterId] = useState<string>("all")
  const [agentId, setAgentId] = useState<string>("all")
  const [search, setSearch] = useState("")
  const [groupByTemplate,setGroupByTemplate]=useState(false)
  const [templateId, setTemplateId] = useState<string>("__profile__")
  const [format, setFormat] = useState<PrintJobFormat>("html")
  const [paper, setPaper] = useState<PrintJobPaper>("a4")
  const [chunkSize, setChunkSize] = useState<string>("500")

  const [creating, setCreating] = useState(false)
  const [activeJob, setActiveJob] = useState<VoucherPrintJobSummary | null>(null)
  const [recentJobs, setRecentJobs] = useState<VoucherPrintJobSummary[]>([])
  const [loadingJobs, setLoadingJobs] = useState(false)
  const [processingChunk, setProcessingChunk] = useState<number | null>(null)
  const [autoRunning, setAutoRunning] = useState(false)
  const [mutatingJob, setMutatingJob] = useState(false)

  const stopAutoRef = useRef(false)
  const idempotencyKeyRef = useRef<string>(makeIdempotencyKey())

  const resetIdempotencyKey = useCallback(() => {
    idempotencyKeyRef.current = makeIdempotencyKey()
  }, [])

  const fetchRecentJobs = useCallback(async () => {
    setLoadingJobs(true)
    try {
      const res = await fetch(buildUrl("/api/hotspot/voucher/print-jobs"), {
        credentials: "include",
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
      })
      const data = await res.json().catch(() => null)
      if (res.ok && data?.success && Array.isArray(data.jobs)) {
        setRecentJobs(data.jobs)
      }
    } catch {
      // Non-fatal; user can still create a new job
    } finally {
      setLoadingJobs(false)
    }
  }, [])

  const refreshJob = useCallback(async (jobId: string): Promise<VoucherPrintJobSummary | null> => {
    try {
      const res = await fetch(
        buildUrl(`/api/hotspot/voucher/print-jobs/${encodeURIComponent(jobId)}`),
        { credentials: "include", cache: "no-store", signal: AbortSignal.timeout(15_000) }
      )
      const data = await res.json().catch(() => null)
      if (res.ok && data?.success && data.job) {
        setActiveJob(data.job)
        setRecentJobs((prev) => {
          const exists = prev.some((j) => j.id === data.job.id)
          return exists
            ? prev.map((j) => (j.id === data.job.id ? data.job : j))
            : [data.job, ...prev]
        })
        return data.job as VoucherPrintJobSummary
      }
    } catch {
      // Ignore transient refresh failure
    }
    return null
  }, [])

  // Sync defaults and load recent jobs whenever modal opens
  useEffect(() => {
    if (!open) {
      stopAutoRef.current = true
      setAutoRunning(false)
      return
    }
    setBatchCode(defaultBatch && defaultBatch !== "all" ? defaultBatch : "all")
    setProfileId(defaultProfile && defaultProfile !== "all" ? defaultProfile : "all")
    setRouterId(defaultRouter && defaultRouter !== "all" ? defaultRouter : "all")
    setAgentId(defaultAgent && defaultAgent !== "all" ? defaultAgent : "all")
    setActiveJob(null)
    setSearch(defaultSearch)
    resetIdempotencyKey()
    void fetchRecentJobs()
  }, [
    open,
    defaultBatch,
    defaultProfile,
    defaultRouter,
    defaultAgent,
    selection,
    defaultSearch,
    createdOn,
    fetchRecentJobs,
    resetIdempotencyKey,
  ])

  const handleCreateJob = async () => {
    setCreating(true)
    try {
      const res = await fetch(buildUrl("/api/hotspot/voucher/print-jobs"), {
        method: "POST",
        credentials: "include",
        signal: AbortSignal.timeout(60_000),
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKeyRef.current,
        },
        body: JSON.stringify({
          batchCode: batchCode !== "all" ? batchCode : undefined,
          profileId: profileId !== "all" ? profileId : undefined,
          routerId: routerId !== "all" ? routerId : undefined,
          agentId: agentId !== "all" ? agentId : undefined,
          status: "WAITING",
          codes: selection?.map(card => card.code),
          voucherIds: selection?.map(card => card.id),
          search: search.trim() || undefined,
          createdOn,
          templateId: (format === "html" || format === "pdf") && templateId !== "__profile__" ? templateId : null,
          paper,
          groupByTemplate: format==="pdf" && paper==="a4" && templateId==="__profile__" && groupByTemplate,
          format,
          chunkSize: selection ? 500 : Math.min(500, Math.max(50, Number.parseInt(chunkSize, 10) || 500)),
        }),
      })

      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.success || !data.job) {
        await showError(data?.error || "تعذر تجهيز مهمة الطباعة الدفعية.")
        return
      }

      setActiveJob(data.job)
      resetIdempotencyKey()
      void fetchRecentJobs()
      await showSuccess(
        data.message ||
          `تم تجهيز مهمة الطباعة لعدد ${Number(data.job.totalVouchers).toLocaleString("en-US")} كرت.`
      )
    } catch {
      await showError("تعذر الاتصال بالخادم لتجهيز مهمة الطباعة.")
    } finally {
      setCreating(false)
    }
  }

  const acknowledge = useCallback(async (
    jobId: string, chunkIndex: number, attemptId: string, action: "opened" | "confirm",
  ) => {
    const res = await fetch(buildUrl(`/api/hotspot/voucher/print-jobs/${encodeURIComponent(jobId)}`), {
      method: "PATCH",
      credentials: "include",
      signal: AbortSignal.timeout(15_000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, chunkIndex, attemptId }),
    })
    const data = await res.json().catch(() => null)
    if (!res.ok || !data?.success || data.job?.id !== jobId) {
      throw new Error(data?.error || "لم تُحفظ حالة الجزء. راجع المهمة قبل إعادة الطباعة.")
    }
    setActiveJob(data.job)
    setRecentJobs((jobs) => jobs.map((item) => item.id === jobId ? data.job : item))
  }, [])

  const runSingleChunk = useCallback(
    async (job: VoucherPrintJobSummary, chunkIndex: number): Promise<boolean> => {
      const chunk = job.chunks[chunkIndex]
      if (!chunk || job.status === "cancelled") return false
      if (job.format === "html" && chunk.attemptId) {
        if (!window.confirm(`قد يكون الجزء ${chunkIndex + 1} قد طُبع. هل راجعت الورق وتريد فتح النسخة ${(chunk.copy ?? 1) + 1} من نفس الكروت؟`)) {
          return false
        }
      }
      setProcessingChunk(chunkIndex)
      try {
        const params = new URLSearchParams({ chunk: String(chunkIndex), expectedStatus: chunk.status })
        if (chunk.attemptId) params.set("reprintOf", chunk.attemptId)
        const url = buildUrl(
          `/api/hotspot/voucher/print-jobs/${encodeURIComponent(job.id)}?${params}`
        )
        const load = () => fetch(url, {
          credentials: "include", cache: "no-store", signal: AbortSignal.timeout(90_000),
        })
        if (job.format === "html") {
          await showVoucherPreview(load, chunk.count, (attemptId) =>
            acknowledge(job.id, chunkIndex, attemptId, "opened")
          )
        } else {
          const blob = await readVoucherFile(await load(), job.format)
          const objectUrl = URL.createObjectURL(blob)
          const a = document.createElement("a")
          a.href = objectUrl
          a.download = `vouchers-${job.batchCode || job.id}-part-${chunkIndex + 1}.${job.format}`
          document.body.appendChild(a)
          a.click()
          document.body.removeChild(a)
          setTimeout(() => URL.revokeObjectURL(objectUrl), 2000)
          await refreshJob(job.id)
        }
        return true
      } catch (error) {
        await refreshJob(job.id)
        await showError(error instanceof Error && error.name === "Error"
          ? error.message
          : `تعذر معالجة الجزء ${chunkIndex + 1}. راجع حالة الجزء قبل إعادة المحاولة.`)
        return false
      } finally {
        setProcessingChunk(null)
      }
    },
    [acknowledge, refreshJob]
  )

  const handleRunAllRemainingFiles = async () => {
    if (!activeJob || activeJob.format === "html") return
    stopAutoRef.current = false
    setAutoRunning(true)
    try {
      const targetChunks = activeJob.chunks.filter(
        (c) => c.status === "pending" || c.status === "failed"
      )
      for (const chunk of targetChunks) {
        if (stopAutoRef.current) break
        const ok = await runSingleChunk(activeJob, chunk.index)
        if (!ok) break
        // Brief pause between downloads to keep browser responsive
        await new Promise((r) => setTimeout(r, 300))
      }
    } finally {
      setAutoRunning(false)
    }
  }

  const nextActionableChunk = activeJob && nextPrintChunk(activeJob.chunks, activeJob.format)

  const handlePrintNextHtmlChunk = async () => {
    if (!activeJob || !nextActionableChunk) return
    const { index, status, attemptId } = nextActionableChunk
    if (status !== "opened" || !attemptId) {
      await runSingleChunk(activeJob, index)
      return
    }
    if (!window.confirm(`هل تحققت من طباعة جميع كروت الجزء ${index + 1} وعددها ${nextActionableChunk.count}؟`)) return
    setMutatingJob(true)
    try {
      await acknowledge(activeJob.id, index, attemptId, "confirm")
    } catch (error) {
      await refreshJob(activeJob.id)
      await showError(error instanceof Error ? error.message : "تعذر التحقق من حفظ التأكيد. راجع حالة الجزء قبل أي إعادة للطباعة.")
    } finally {
      setMutatingJob(false)
    }
  }

  const handleJobAction = async (action: "cancel" | "retry") => {
    if (!activeJob) return
    if (action === "cancel") {
      stopAutoRef.current = true
      setAutoRunning(false)
    }
    setMutatingJob(true)
    try {
      const res = await fetch(
        buildUrl(`/api/hotspot/voucher/print-jobs/${encodeURIComponent(activeJob.id)}`),
        {
          method: "PATCH",
          credentials: "include",
          signal: AbortSignal.timeout(15_000),
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action }),
        }
      )
      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.success || !data.job) {
        await showError(data?.error || "تعذر تحديث حالة مهمة الطباعة.")
        return
      }
      setActiveJob(data.job)
      void fetchRecentJobs()
      await showSuccess(
        action === "cancel"
          ? "تم إلغاء الأجزاء المتبقية من المهمة."
          : "تمت إعادة تفعيل الأجزاء المتبقية للاستئناف."
      )
    } catch {
      await showError("تعذر الاتصال بالخادم لتحديث المهمة.")
    } finally {
      setMutatingJob(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange} modal={false}>
      <DialogContent
        dir="rtl"
        className="sm:max-w-3xl max-h-[90vh] overflow-y-auto bg-card text-foreground border-border"
      >
        <DialogHeader className="border-b border-border pb-3 text-right sm:text-right">
          <div className="flex items-center justify-between gap-2 ps-9">
            <div className="flex items-center gap-2">
              <div className="h-9 w-9 rounded-lg ao-gradient-primary text-white flex items-center justify-center shrink-0">
                <Layers className="h-5 w-5" />
              </div>
              <div>
                <DialogTitle className="text-base font-bold text-foreground">
                  الطباعة والتصدير الدفعي (حتى 25,000 كرت)
                </DialogTitle>
                <DialogDescription className="text-xs text-muted-foreground mt-0.5">
                  تقسيم تلقائي آمن إلى أجزاء بحد أقصى 500 كرت لكل جزء مع تتبع التقدم وإمكانية الإيقاف والاستئناف
                </DialogDescription>
              </div>
            </div>
            {activeJob && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 text-xs shrink-0"
                disabled={autoRunning || mutatingJob || processingChunk !== null}
                onClick={() => {
                  setActiveJob(null)
                  resetIdempotencyKey()
                }}
              >
                مهمة جديدة
              </Button>
            )}
          </div>
        </DialogHeader>

        {!activeJob ? (
          <div className="space-y-4 pt-2">
            <div className="rounded-lg bg-muted p-3 text-xs leading-6">
              <strong>{selection ? `المحدد من الصفحة الحالية · ${selection.length} كرت` : "الكروت المطابقة للمرشحات في كل الصفحات"}</strong>
              {createdOn && <p>تاريخ الإنشاء بتوقيت عدن <bdi>{createdOn}</bdi></p>}
              <p>تقتصر المهمة على الكروت المتاحة للبيع. سيظهر العدد الفعلي قبل بدء الطباعة.</p>
            </div>
            {!selection && <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 p-3.5 rounded-xl bg-muted/40 border border-border">
              <div>
                <Label className="text-xs font-medium text-foreground">الدفعة (Batch)</Label>
                <Select dir="rtl"
                  value={batchCode}
                  onValueChange={(v) => {
                    setBatchCode(v)
                    resetIdempotencyKey()
                  }}
                >
                  <SelectTrigger className="h-9 text-xs mt-1">
                    <SelectValue placeholder="جميع الدفعات" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">جميع الدفعات</SelectItem>
                    {batches.map((b) => (
                      <SelectItem key={b} value={b} className="font-mono text-xs">
                        {b}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label className="text-xs font-medium text-foreground">الباقة</Label>
                <Select dir="rtl"
                  value={profileId}
                  onValueChange={(v) => {
                    setProfileId(v)
                    resetIdempotencyKey()
                  }}
                >
                  <SelectTrigger className="h-9 text-xs mt-1">
                    <SelectValue placeholder="جميع الباقات" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">جميع الباقات</SelectItem>
                    {profiles.map((p) => (
                      <SelectItem key={p.id} value={p.id} className="text-xs">
                        {p.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label className="text-xs font-medium text-foreground">الشبكة / الراوتر</Label>
                <Select dir="rtl"
                  value={routerId}
                  onValueChange={(v) => {
                    setRouterId(v)
                    resetIdempotencyKey()
                  }}
                >
                  <SelectTrigger className="h-9 text-xs mt-1">
                    <SelectValue placeholder="جميع الشبكات المصرح بها" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">جميع الشبكات المصرح بها</SelectItem>
                    {routers.map((r) => (
                      <SelectItem key={r.id} value={r.id} className="text-xs">
                        {r.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label className="text-xs font-medium text-foreground">الوكيل</Label>
                <Select dir="rtl"
                  value={agentId}
                  onValueChange={(v) => {
                    setAgentId(v)
                    resetIdempotencyKey()
                  }}
                >
                  <SelectTrigger className="h-9 text-xs mt-1">
                    <SelectValue placeholder="جميع الوكلاء" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">جميع الوكلاء</SelectItem>
                    {agents.map((a) => (
                      <SelectItem key={a.id} value={a.id} className="text-xs">
                        {a.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label className="text-xs font-medium text-foreground">حجم الجزء الواحد</Label>
                <Select dir="rtl"
                  value={chunkSize}
                  onValueChange={(v) => {
                    setChunkSize(v)
                    resetIdempotencyKey()
                  }}
                >
                  <SelectTrigger className="h-9 text-xs mt-1 font-mono">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="500">500 كرت / جزء (الحد الأقصى الآمن)</SelectItem>
                    <SelectItem value="250">250 كرت / جزء</SelectItem>
                    <SelectItem value="100">100 كرت / جزء</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <label className="block text-xs font-medium text-foreground">
              البحث ضمن الدفعة
              <input
                type="search"
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value)
                  resetIdempotencyKey()
                }}
                className="mt-1 block h-9 w-full rounded-md border border-border bg-background px-3"
                placeholder="اتركه فارغًا لعرض كل الكروت المطابقة للفلاتر"
              />
            </label>

            </>}
            {/* Output Format & Template */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-xl bg-[#800020]/5 dark:bg-[#800020]/15 border border-[#800020]/20">
              <div>
                <Label className="text-xs font-medium text-foreground">صيغة الإخراج</Label>
                <Select dir="rtl"
                  value={format}
                  onValueChange={(v) => {
                    setFormat(v as PrintJobFormat)
                    resetIdempotencyKey()
                  }}
                >
                  <SelectTrigger className="h-9 text-xs mt-1">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="html">طباعة مباشرة (HTML)</SelectItem>
                    <SelectItem value="pdf">قالب الكرت (PDF)</SelectItem>
                    <SelectItem value="xlsx">جدول Excel ‏(XLSX)</SelectItem>
                    <SelectItem value="csv">جدول CSV</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label className="text-xs font-medium text-foreground">مقاس الورق</Label>
                <Select dir="rtl"
                  value={paper}
                  disabled={format === "csv" || format === "xlsx"}
                  onValueChange={(v) => {
                    setPaper(v as PrintJobPaper)
                    resetIdempotencyKey()
                  }}
                >
                  <SelectTrigger className="h-9 text-xs mt-1">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="a4">ورق A4 (شبكة كروت)</SelectItem>
                    <SelectItem value="80">طابعة حرارية 80mm</SelectItem>
                    <SelectItem value="58">طابعة حرارية 58mm</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label className="text-xs font-medium text-foreground">قالب الكرت</Label>
                <Select dir="rtl"
                  value={templateId}
                  disabled={format === "csv" || format === "xlsx"}
                  onValueChange={(v) => {
                    setTemplateId(v)
                    resetIdempotencyKey()
                  }}
                >
                  <SelectTrigger className="h-9 text-xs mt-1">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__profile__">قالب الباقة تلقائيًا</SelectItem>
                    {templates.map((tpl) => (
                      <SelectItem key={tpl.id} value={tpl.id} className="text-xs">
                        {tpl.name} {tpl.isDefault ? "(افتراضي)" : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {format==="pdf" && paper==="a4" && templateId==="__profile__" && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={groupByTemplate} onChange={e=>{setGroupByTemplate(e.target.checked);resetIdempotencyKey()}}/>
                تجميع الكروت حسب القالب لتقليل الورق (يغيّر ترتيب التحديد)
              </label>
            )}
            {format !== "html" && (
              <p className="text-xs text-muted-foreground">
                {format === "pdf" && "يستخدم PDF القوالب المحفوظة من المصمم المرئي. "}
                تحتوي الملفات على بيانات الدخول. احفظها في مكان آمن وتحقق من كل تنزيل.
              </p>
            )}

            {/* Recent Resumable Jobs */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                  <History className="h-3.5 w-3.5 text-[#800020] dark:text-[#e5989b]" />
                  المهام الأخيرة (قابلة للاستئناف)
                </h4>
                {loadingJobs && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
              </div>
              {recentJobs.length === 0 ? (
                <p className="text-xs text-muted-foreground bg-muted/30 border border-dashed border-border rounded-lg p-3 text-center">
                  لا توجد مهام طباعة دفعية مسجلة في الجلسة الحالية.
                </p>
              ) : (
                <div className="space-y-1.5 max-h-40 overflow-y-auto pe-1">
                  {recentJobs.map((job) => {
                    const meta = STATUS_META[job.status]
                    return (
                      <div
                        key={job.id}
                        className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-border bg-background/60 hover:bg-muted/40 transition"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-semibold text-foreground font-mono">
                              {job.totalVouchers.toLocaleString("en-US")} كرت
                            </span>
                            <Badge variant="outline" className={`text-[10px] ${meta.className}`}>
                              {meta.label}
                            </Badge>
                            <Badge variant="outline" className="text-[10px] font-mono uppercase">
                              {formatLabel(job)}
                            </Badge>
                            {job.batchCode && (
                              <span className="text-[11px] text-muted-foreground font-mono truncate">
                                {job.batchCode}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-muted-foreground mt-0.5 font-mono">
                            {job.completedChunks}/{job.totalChunks} أجزاء ({job.progressPercent}%)
                          </p>
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 text-xs shrink-0"
                          onClick={() => void refreshJob(job.id)}
                        >
                          فتح ومتابعة
                        </Button>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            <DialogFooter className="gap-2 pt-3 border-t border-border">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onOpenChange(false)}
                className="h-9 text-xs"
              >
                إغلاق
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={creating}
                onClick={handleCreateJob}
                className="h-9 text-xs px-5 ao-gradient-primary text-white"
              >
                {creating ? (
                  <>
                    <Loader2 className="h-4 w-4 ms-1.5 animate-spin" />
                    جارٍ تجهيز المهمة...
                  </>
                ) : format !== "html" ? (
                  <>
                    <FileSpreadsheet className="h-4 w-4 ms-1.5" />
                    إنشاء مهمة التصدير الدفعي
                  </>
                ) : (
                  <>
                    <Printer className="h-4 w-4 ms-1.5" />
                    إنشاء مهمة الطباعة الدفعية
                  </>
                )}
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <div className="space-y-4 pt-2">
            {activeJob.issueProgress && (
              <p role="alert" className="rounded-lg border border-amber-500 p-3 text-xs">
                لم يكتمل إصدار الدفعة عند التحضير. أُصدر {activeJob.issueProgress.issued} من {activeJob.issueProgress.total} كرت.
                تقتصر هذه المهمة على المخزون المتاح وقت التحضير. راجع العدد قبل الطباعة.
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              المهمة <bdi>{activeJob.id}</bdi>{activeJob.batchCode && <> · الدفعة <bdi>{activeJob.batchCode}</bdi></>}
            </p>
            {activeJob.format==="pdf" && activeJob.chunks.every(c=>c.pageCount!=null) && (
              <p className="text-sm font-bold">عدد الصفحات قبل التنزيل {activeJob.chunks.reduce((total,c)=>total+(c.pageCount??0),0)}</p>
            )}
            {/* Active Job Header & Progress */}
            <div className="p-4 rounded-xl border border-[#800020]/25 bg-[#800020]/5 dark:bg-[#800020]/15 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-bold text-foreground font-mono">
                    {activeJob.totalVouchers.toLocaleString("en-US")} كرت
                  </span>
                  <span className="text-xs text-muted-foreground">
                    في{" "}
                    <strong className="font-mono text-foreground">
                      {activeJob.totalChunks.toLocaleString("en-US")}
                    </strong>{" "}
                    جزء (حتى {activeJob.chunkSize} كرت/جزء)
                  </span>
                  <Badge
                    variant="outline"
                    className={`text-[11px] ${STATUS_META[activeJob.status].className}`}
                  >
                    {STATUS_META[activeJob.status].label}
                  </Badge>
                </div>
                <Badge variant="outline" className="font-mono text-[11px] uppercase">
                  {formatLabel(activeJob)}
                </Badge>
              </div>

              {/* Progress bar */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-muted-foreground">
                    {activeJob.format === "html" ? "أجزاء أكدت طباعتها" : "أجزاء أُعدّت للتنزيل"}{" "}
                    <strong className="font-mono text-foreground">
                      {activeJob.completedChunks} / {activeJob.totalChunks}
                    </strong>
                    {activeJob.failedChunks > 0 && (
                      <span className="text-red-600 dark:text-red-400 ms-2">
                        (فشل: {activeJob.failedChunks})
                      </span>
                    )}
                  </span>
                  <span className="font-mono font-bold text-[#800020] dark:text-[#e5989b]">
                    {activeJob.progressPercent}%
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-label={activeJob.format === "html" ? "نسبة الأجزاء المؤكدة" : "نسبة الأجزاء المجهّزة"}
                  aria-valuenow={activeJob.progressPercent}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  className="h-2.5 w-full rounded-full bg-muted overflow-hidden"
                >
                  <div
                    className="h-full bg-[#800020] transition-all duration-300"
                    style={{ width: `${Math.min(100, Math.max(0, activeJob.progressPercent))}%` }}
                  />
                </div>
              </div>
              <p className="text-[11px] text-muted-foreground">
                {activeJob.format === "html"
                  ? "بعد خروج الورق ومراجعة الكروت، أكّد طباعة الجزء هنا. إن ألغيت الطباعة أو لم تكتمل، اختر إعادة الفتح. تبقى الأجزاء غير المؤكدة ضمن المهمة."
                  : "يتتبع المؤشر تجهيز الملفات. تحقّق من حفظها في مجلد التنزيلات."}
              </p>

              {activeJob.requiresReview && (
                <p className="text-xs text-amber-800 dark:text-amber-300">
                  تنقص هذه المهمة القديمة هوية الكرت أو إصدار القالب. راجع المطبوع وجهّز مهمة جديدة للمتبقي فقط.
                </p>
              )}

              {/* Primary Job Controls */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {activeJob.format !== "html" ? (
                  autoRunning ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        stopAutoRef.current = true
                      }}
                      className="h-8 text-xs border-amber-500/40 text-amber-700 dark:text-amber-300"
                    >
                      <Square className="h-3.5 w-3.5 ms-1.5" />
                      إيقاف التحميل التلقائي
                    </Button>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      {activeJob.format === "csv" && (
                      <Button
                        type="button"
                        size="sm"
                        disabled={activeJob.requiresReview || activeJob.status === "cancelled" || mutatingJob || processingChunk !== null}
                        onClick={async () => {
                          if (!activeJob) return
                          setProcessingChunk(-1)
                          try {
                            const url = buildUrl(`/api/hotspot/voucher/print-jobs/${encodeURIComponent(activeJob.id)}?download=all-csv`)
                            const res = await fetch(url, {
                              credentials: "include", cache: "no-store", signal: AbortSignal.timeout(90_000),
                            })
                            if (!res.ok || !res.headers.get("content-type")?.includes("text/csv")) {
                              const errData = await res.json().catch(() => null)
                              showError(errData?.error || "تعذر تنزيل ملف CSV الموحد.")
                              return
                            }
                            const blob = await res.blob()
                            const dlUrl = URL.createObjectURL(blob)
                            const a = document.createElement("a")
                            a.href = dlUrl
                            a.download = `vouchers-${activeJob.id}-all-${activeJob.totalVouchers}.csv`
                            document.body.appendChild(a)
                            a.click()
                            a.remove()
                            setTimeout(() => URL.revokeObjectURL(dlUrl), 2000)
                            await refreshJob(activeJob.id)
                            showSuccess("بدأ تنزيل ملف CSV الموحد. تحقّق من اكتماله في المتصفح.")
                          } catch {
                            showError("تعذر الاتصال بالخادم لتنزيل الملف الموحد.")
                          } finally {
                            setProcessingChunk(null)
                          }
                        }}
                        className="h-8 text-xs ao-gradient-primary text-white"
                      >
                        <Download className="h-3.5 w-3.5 ms-1.5" />
                        تنزيل ملف CSV موحد (كل الكروت)
                      </Button>
                      )}
                      {activeJob.format !== "csv" && nextActionableChunk && (
                        <Button type="button" size="sm" className="h-8 text-xs ao-gradient-primary text-white"
                          disabled={mutatingJob || !!activeJob.requiresReview || activeJob.status === "cancelled" || processingChunk !== null}
                          onClick={() => runSingleChunk(activeJob, nextActionableChunk.index)}>
                          {processingChunk !== null ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
                          تنزيل {activeJob.format.toUpperCase()} · الجزء {nextActionableChunk.index + 1}
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={
                          !nextActionableChunk || mutatingJob ||
                          activeJob.requiresReview || activeJob.status === "cancelled" ||
                          processingChunk !== null
                        }
                        onClick={handleRunAllRemainingFiles}
                        className="h-8 text-xs"
                      >
                        <Play className="h-3.5 w-3.5 ms-1.5" />
                        تنزيل الأجزاء المتبقية بالتتابع
                      </Button>
                    </div>
                  )
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    disabled={
                      !nextActionableChunk || mutatingJob ||
                      activeJob.requiresReview || activeJob.status === "cancelled" ||
                      processingChunk !== null
                    }
                    onClick={handlePrintNextHtmlChunk}
                    className="h-8 text-xs ao-gradient-primary text-white"
                  >
                    {processingChunk !== null ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 ms-1.5 animate-spin" />
                        جارٍ تجهيز الجزء {processingChunk + 1}...
                      </>
                    ) : (
                      <>
                        {nextActionableChunk?.status === "opened"
                          ? <CheckCircle2 className="h-3.5 w-3.5 ms-1.5" />
                          : <Printer className="h-3.5 w-3.5 ms-1.5" />}
                        {activeJob.status === "cancelled"
                          ? "المهمة ملغاة"
                          : nextActionableChunk?.status === "opened"
                            ? `أؤكد طباعة الجزء ${nextActionableChunk.index + 1}`
                            : nextActionableChunk
                              ? `فتح الجزء ${nextActionableChunk.index + 1} للطباعة`
                              : "تأكدت طباعة كل الأجزاء"}
                      </>
                    )}
                  </Button>
                )}

                {!activeJob.requiresReview && activeJob.status !== "cancelled" && nextActionableChunk?.status === "opened" && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={mutatingJob || processingChunk !== null}
                    onClick={() => runSingleChunk(activeJob, nextActionableChunk.index)}
                    className="h-8 text-xs"
                  >
                    <RotateCcw className="h-3.5 w-3.5 ms-1.5" />
                    إعادة فتح الجزء {nextActionableChunk.index + 1}
                  </Button>
                )}

                {activeJob.status !== "completed" && activeJob.status !== "cancelled" && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={mutatingJob || processingChunk !== null || autoRunning}
                    onClick={() => handleJobAction("cancel")}
                    className="h-8 text-xs border-destructive/40 text-destructive hover:bg-destructive/10"
                  >
                    <XCircle className="h-3.5 w-3.5 ms-1.5" />
                    إلغاء المهمة
                  </Button>
                )}

                {!activeJob.requiresReview && (activeJob.status === "cancelled" ||
                  activeJob.status === "failed" ||
                  activeJob.failedChunks > 0) && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={mutatingJob || processingChunk !== null || autoRunning}
                    onClick={() => handleJobAction("retry")}
                    className="h-8 text-xs"
                  >
                    <RotateCcw className="h-3.5 w-3.5 ms-1.5" />
                    استئناف / إعادة المحاولة
                  </Button>
                )}
              </div>
            </div>

            {/* Chunks Grid */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold text-foreground">
                  قائمة الأجزاء ({activeJob.totalChunks})
                </h4>
                <span className="text-[11px] text-muted-foreground">
                  راجع رقم الجزء ونطاق الكروت قبل أي إعادة
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-64 overflow-y-auto pe-1">
                {activeJob.chunks.map((chunk) => {
                  const meta = CHUNK_META[chunk.status]
                  const isBusy = processingChunk === chunk.index
                  const done = chunk.status === "confirmed" || (activeJob.format !== "html" && chunk.status === "rendered")
                  const rangeStart = chunk.startOffset + 1
                  const rangeEnd = chunk.startOffset + chunk.count
                  return (
                    <div
                      key={chunk.index}
                      className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-border bg-background/70"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          {done ? (
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                          ) : chunk.status === "failed" ? (
                            <AlertCircle className="h-3.5 w-3.5 text-red-600 dark:text-red-400 shrink-0" />
                          ) : null}
                          <span className="text-xs font-semibold text-foreground">
                            الجزء {chunk.index + 1}{chunk.copy ? ` · نسخة ${chunk.copy}` : ""}
                          </span>
                          <Badge variant="outline" className={`text-[10px] px-1.5 py-0 ${meta.className}`}>
                            {meta.label}
                          </Badge>
                        </div>
                        <p className="text-[11px] text-muted-foreground font-mono mt-0.5">
                          {rangeStart.toLocaleString("en-US")} – {rangeEnd.toLocaleString("en-US")} ({chunk.count})
                        </p>
                        {chunk.error === "MISSING_VOUCHERS_OR_CHANGED" && <p className="text-xs text-destructive">تغيّر المخزون. راجع الجزء قبل طباعته.</p>}
                        {(chunk.copies?.length ?? 0) > 1 && <details className="text-[11px]">
                          <summary>سجل النسخ</summary>
                          {chunk.copies?.map(c => <p key={c.copy}>نسخة {c.copy} · {c.confirmedAt ? "مؤكدة" : "بلا تأكيد"} · {new Date(c.at).toLocaleString("ar-YE")}</p>)}
                        </details>}
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant={done ? "outline" : "default"}
                        disabled={
                          isBusy ||
                          mutatingJob ||
                          autoRunning ||
                          activeJob.requiresReview || activeJob.status === "cancelled" ||
                          (processingChunk !== null && !isBusy)
                        }
                        onClick={() => runSingleChunk(activeJob, chunk.index)}
                        className={
                          done
                            ? "h-7 text-[11px] px-2 shrink-0"
                            : "h-7 text-[11px] px-2 shrink-0 ao-gradient-primary text-white"
                        }
                      >
                        {isBusy ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : activeJob.format !== "html" ? (
                          <>
                            <Download className="h-3 w-3 ms-1" />
                            {chunk.status === "rendered" ? "إعادة" : activeJob.format.toUpperCase()}
                          </>
                        ) : (
                          <>
                            <Printer className="h-3 w-3 ms-1" />
                            {chunk.attemptId ? "نسخة أخرى" : "طباعة"}
                          </>
                        )}
                      </Button>
                    </div>
                  )
                })}
              </div>
            </div>

            <DialogFooter className="gap-2 pt-3 border-t border-border">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onOpenChange(false)}
                className="h-8 text-xs"
              >
                إغلاق
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
