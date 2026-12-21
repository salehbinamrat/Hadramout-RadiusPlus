'use client'

import { useState } from 'react'
import { ClipboardPaste, FileSpreadsheet, Loader2, Upload } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { apiAdmin, buildUrl } from '@/lib/api'

interface Option { id: string; name: string; isActive?: boolean; authMode?: string }
interface Receipt { batchCode: string; count: number; saved: boolean }
interface Preview extends Receipt {
  profile: string; router: string; total: number; repeated: number; occupied: number
  passwords: number; usernameOnly: number; ignored: number; snapshot: string
  sample: { line: number; suffix: string; length: number }[]; skippedLines: number[]
}
const endpoint = '/api/hotspot/voucher/import'
const input = 'block mt-1 w-full rounded-md border border-input bg-background p-2 text-sm'
const modes = [
  ['file', 'رفع ملف', Upload],
  ['paste', 'لصق الكروت', ClipboardPaste],
] as const

export function VoucherImport({ profiles, routers, onClose, onSaved }: {
  profiles: Option[]; routers: Option[]; onClose: () => void
  onSaved: (batchCode: string, count: number) => void
}) {
  const networks = routers.filter(r => r.isActive !== false && (!r.authMode || r.authMode === 'radius'))
  const [routerId, setRouter] = useState(networks.length === 1 ? networks[0].id : '')
  const [profileId, setProfile] = useState('')
  const [batch, setBatch] = useState('')
  const [voucherType, setType] = useState('same')
  const [mode, setMode] = useState<'file' | 'paste'>('file')
  const [text, setText] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<Preview>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const ready = routerId && profileId && (mode === 'file' ? file : text.trim())

  async function send() {
    if (!ready || busy) return
    setBusy(true)
    setError('')
    const body = new FormData()
    if (mode === 'file' && file) body.append('file', file)
    else body.append('text', text)
    body.append('profileId', profileId)
    body.append('routerId', routerId)
    body.append('voucherType', voucherType)
    body.append('action', preview ? 'commit' : 'preview')
    if (batch.trim() && !preview) body.append('batchCode', batch.trim())
    if (preview) {
      body.append('batchCode', preview.batchCode)
      body.append('snapshot', preview.snapshot)
    }
    try {
      const result = await apiAdmin<Preview | Receipt>(endpoint, { method: 'POST', body })
      if (result.saved && preview && result.batchCode === preview.batchCode && result.count === preview.count)
        onSaved(result.batchCode, result.count)
      else if (!preview && 'snapshot' in result && result.snapshot) setPreview(result)
      else setError('تعذّر تأكيد النتيجة. راجع الدفعة وأعد المحاولة.')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'تعذّر الاتصال. أعد المحاولة بنفس الدفعة.')
    } finally { setBusy(false) }
  }

  return <Dialog open onOpenChange={open => { if (!busy && !open) onClose() }}>
    <DialogContent dir="rtl" className="max-h-[92dvh] max-w-xl overflow-y-auto text-right text-sm">
      <DialogHeader className="sm:text-right sm:pr-14">
        <DialogTitle>{preview ? 'مراجعة الدفعة' : 'استيراد الكروت'}</DialogTitle>
        <DialogDescription>اجمع كروت الباقة الواحدة، سواء كانت جديدة أو مستخدمة في User Manager.</DialogDescription>
      </DialogHeader>

      <fieldset disabled={busy} hidden={!!preview} className="min-w-0 space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <label>الباقة
            <select value={profileId} className={input} onChange={e => setProfile(e.target.value)}>
              <option value="">اختر الباقة</option>
              {profiles.filter(p => p.isActive !== false).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label>الراوتر
            <select value={routerId} className={input} onChange={e => setRouter(e.target.value)}>
              <option value="">اختر راوتر RADIUS</option>
              {networks.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </label>
        </div>
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
          {modes.map(([id, label, Icon]) => <Button key={id} type="button" size="sm" aria-pressed={id === mode}
            variant={id === mode ? 'secondary' : 'ghost'} className={id === mode ? 'bg-background shadow-sm' : ''}
            onClick={() => { if (id === mode) return; setMode(id); setError(''); setFile(null); setText('') }}><Icon className="h-4 w-4" />{label}</Button>)}
        </div>
        {mode === 'file' ? <div className="space-y-2 rounded-lg border border-dashed p-3">
          <label className="relative flex cursor-pointer flex-col items-center gap-1 rounded-lg bg-muted p-3 focus-within:ring-2 focus-within:ring-primary">
            <Upload className="h-5 w-5 text-primary" />
            <span className="font-semibold">{file ? 'تغيير الملف' : 'اختر ملف الكروت'}</span>
            <span className="max-w-full break-all text-xs" dir="auto">{file?.name ?? 'Excel ‏(XLSX) أو PDF نصي أو CSV'}</span>
            <input type="file" className="absolute inset-0 h-full w-full cursor-pointer opacity-0" accept=".xlsx,.csv,.pdf,.tsv,.txt"
              onChange={e => { setFile(e.target.files?.[0] ?? null); setError('') }} />
          </label>
          <a className="inline-flex items-center gap-1 text-primary underline" href={buildUrl(endpoint)} download="Hadramout-vouchers.xlsx">
            <FileSpreadsheet className="h-4 w-4" />تنزيل نموذج Excel فارغ
          </a>
          <p className="text-xs text-muted-foreground">حتى 4 ميغابايت. استخدم نصًا قابلًا للتحديد في PDF، ونسّق الأرقام في Excel كنص لحفظ الأصفار الأولى.</p>
        </div> : <label className="block">ألصق رقمًا في كل سطر أو انسخ عمودي الرقم وكلمة المرور من Excel
          <textarea className={input + ' font-mono'} rows={5} dir="ltr" spellCheck={false} autoComplete="off"
            value={text} onChange={e => setText(e.target.value)} />
        </label>}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">عند غياب كلمة المرور
            <select className={input} value={voucherType} onChange={e => setType(e.target.value)}>
              <option value="same">كلمة المرور هي رقم الكرت</option>
              <option value="username_only">الدخول بالرقم فقط</option>
            </select>
          </label>
          <label>رمز الدفعة (اختياري)
            <input className={input} dir="ltr" placeholder="تلقائي" value={batch} maxLength={64} onChange={e => setBatch(e.target.value)} />
          </label>
        </div>
        <p className="text-xs text-muted-foreground">حتى 2000 كرت. استخدم «رقم الكرت» أو username و«كلمة المرور» أو password عند وجود أعمدة أخرى. نعتمد الباقة المختارة لجميع الصفوف.</p>
      </fieldset>

      {preview && <div className="space-y-3">
        <p className="font-semibold">{preview.profile} · {preview.router}</p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {([['الصفوف', preview.total], ['جاهز للإضافة', preview.count], ['مكرر بالملف', preview.repeated], ['محجوز سابقًا', preview.occupied]] as const).map(([label, n]) =>
            <div key={label} className="rounded-lg bg-muted p-2 text-center text-xs">{label}<strong className="block text-lg">{n}</strong></div>)}
        </div>
        {preview.skippedLines.length > 0 && <details><summary className="cursor-pointer">صفوف سيتم تجاوزها دون تغيير الكروت الموجودة</summary>
          <p dir="ltr" className="max-h-24 overflow-auto break-words">{preview.skippedLines.join(', ')}</p>
        </details>}
        {preview.count > 0 && <>
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
            <span>كلمة مرور مستقلة ({preview.passwords})</span>
            <span>مطابقة للرقم ({preview.count - preview.passwords - preview.usernameOnly})</span>
            <span>رقم فقط ({preview.usernameOnly})</span>
          </div>
          <div className="flex flex-wrap gap-2 text-xs">{preview.sample.map(s =>
            <span className="rounded border p-1" key={s.line}>صف {s.line} · <bdi dir="ltr">•••{s.suffix}</bdi> ({s.length} خانات)</span>)}</div>
        </>}
        {preview.ignored > 0 && <p>سيتم تجاهل {preview.ignored} من الأعمدة الإضافية، بما فيها أي باقة أو استهلاك سابق.</p>}
        <p className="break-all text-xs text-muted-foreground" dir="ltr">{preview.batchCode}</p>
      </div>}

      <p className="mx-4 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs leading-5">يبدأ كل كرت مضاف برصيد الباقة كاملًا من أول دخول هنا. لا تُنقل الجلسات أو تواريخ الاستخدام السابقة. استبعد أي كرت لا تريد إعادة صلاحيته.</p>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" disabled={busy} onClick={preview ? () => { setPreview(undefined); setError('') } : onClose}>{preview ? 'تعديل' : 'إلغاء'}</Button>
        <Button className="bg-primary text-primary-foreground" disabled={busy || !ready || preview?.count === 0} onClick={send}>
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          {preview ? 'استيراد ' + preview.count + ' كرت' : 'معاينة الكروت'}
        </Button>
      </div>
    </DialogContent>
  </Dialog>
}
