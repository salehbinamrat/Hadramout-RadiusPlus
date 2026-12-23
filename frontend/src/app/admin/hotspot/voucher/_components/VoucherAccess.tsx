'use client'
import { useRef, useState } from 'react'
import { apiAdmin } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'

export type AccessCard = {
  id: string; code: string; status: string; pausedAt?: string | null; pauseRevision?: number
  pauseFreeze?: boolean; frozenMs?: number | null; disconnectState?: string | null; pauseLeaseUntil?: string | null
}
const labels = { pause: 'تعليق وتجميد المدة', stop: 'إيقاف دون تجميد', resume: 'إعادة التفعيل', retry: 'إعادة محاولة الفصل' }
type Action = keyof typeof labels
const explain = {
  pause: 'سيُمنع الدخول وتُطلب مغادرة جميع الجلسات. تُحفظ المدة المتبقية حتى التفعيل. الكرت غير المستخدم يبقى دون بدء للصلاحية.',
  stop: 'سيُمنع الدخول وتُفصل الجلسات مع استمرار احتساب الصلاحية. اختر التعليق إذا أردت حفظ المدة.',
  resume: 'يُسمح بالدخول مجددًا بعد إغلاق الجلسات المعلّقة. يستطيع المشترك إعادة الاتصال بنفس بيانات الكرت. لا يتغير الاستهلاك السابق.',
  retry: 'ستتم محاولة فصل الجلسات التي ما زالت مفتوحة فقط. لن يتغير وقت التعليق.',
}
export function balance(ms?: number | null) {
  if (ms == null) return 'لم تبدأ الصلاحية'
  const s = Math.ceil(ms / 1000)
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map(n=>String(n).padStart(2,'0')).join(':')
}

export function VoucherAccess({card, canManage, refresh}: {card: AccessCard; canManage: boolean; refresh: () => void}) {
  const [choice,setChoice] = useState<{action: Action; revision: number}>()
  const [reason,setReason] = useState('')
  const [error,setError] = useState('')
  const [notice,setNotice] = useState('')
  const [busy,setBusy] = useState(false)
  const lock = useRef(false)
  const working = card.disconnectState === 'working' && Date.parse(card.pauseLeaseUntil || '') > Date.now()
  const begin = (action: Action) => {
    setReason(''); setError(''); setNotice(''); setChoice({action,revision:card.pauseRevision ?? 0})
  }
  async function submit() {
    if (!choice || !reason.trim() || lock.current) return
    lock.current = true
    setBusy(true)
    try {
      const reply = await apiAdmin<{paused:boolean; remaining:number; outstanding?:number; revision:number; disconnectState?:string}>('/api/hotspot/voucher/access',{
        method:'POST',body:JSON.stringify({ id:card.id, ...choice, reason:reason.trim() }),
      })
      if (reply.paused !== (choice.action !== 'resume') || reply.revision !== choice.revision + (choice.action === 'retry' ? 0 : 1))
        throw new Error('تعذّر مطابقة النتيجة. حدّث القائمة.')
      if (reply.disconnectState === 'awaiting_stop')
        setNotice('أكّد الراوتر الفصل. انتظر المحاسبة النهائية ثم حدّث القائمة. يمكن إعادة إرسال الطلب بعد 5 دقائق إذا بقيت الجلسة مفتوحة.')
      else if (reply.remaining) setNotice('الكرت موقوف. عدد الجلسات التي لم يؤكّد الراوتر فصلها ' + (reply.outstanding ?? reply.remaining) + '. راجع المحاسبة ثم أعد المحاولة بعد 30 ثانية.')
      setChoice(undefined)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'تعذّر تأكيد النتيجة. حدّث القائمة.')
    } finally {
      lock.current = false
      setBusy(false)
      refresh()
    }
  }
  if (!card.pausedAt && card.status === 'EXPIRED') return null
  return <div className="flex flex-wrap items-center gap-2 text-xs">
    {card.pausedAt && <div className="space-y-1">
      <strong className="text-destructive">{card.pauseFreeze ? 'معلّق · المدة مجمّدة' : 'موقوف · الصلاحية مستمرة'}</strong>
      {card.pauseFreeze && <p>المتبقي <bdi className="font-mono">{balance(card.frozenMs)}</bdi></p>}
      <p>{working ? 'جارٍ التحقق من الفصل' : card.disconnectState === 'confirmed' ? 'تأكد فصل الجلسات' :
        card.disconnectState === 'awaiting_stop' ? 'أكّد الراوتر الفصل · بانتظار المحاسبة النهائية' :
        card.disconnectState === 'idle' ? 'لا جلسات مفتوحة' : 'الفصل غير مؤكد'}</p>
    </div>}
    {notice && card.pausedAt && ['pending','awaiting_stop'].includes(card.disconnectState ?? '') && <p role="status">{notice}</p>}
    {canManage && !working && (card.pausedAt ? <>
      {card.status !== 'EXPIRED' && <button type="button" className="underline py-2 text-primary" onClick={()=>begin('resume')}>إعادة التفعيل</button>}
      <button type="button" className="underline py-2" onClick={()=>begin('retry')}>إعادة محاولة الفصل</button>
    </> : <button type="button" className="underline py-2 text-primary" onClick={()=>begin('pause')}>إيقاف أو تعليق</button>)}
    {choice && <Dialog open onOpenChange={open=>{if(!open && !busy)setChoice(undefined)}}>
      <DialogContent dir="rtl" className="max-w-md">
        <DialogHeader><DialogTitle>{labels[choice.action]} · <bdi>{card.code}</bdi></DialogTitle>
          <DialogDescription>{explain[choice.action]}</DialogDescription></DialogHeader>
        {['pause','stop'].includes(choice.action) && <label>طريقة الإيقاف
          <select disabled={busy} className="w-full bg-background p-2 rounded border" value={choice.action}
            onChange={e=>setChoice({...choice,action:e.target.value as Action})}>
            <option value="pause">{labels.pause}</option><option value="stop">{labels.stop}</option>
          </select></label>}
        <label>سبب الإجراء<input maxLength={180} required disabled={busy} className="w-full bg-background p-2 border rounded"
          value={reason} onChange={e=>setReason(e.target.value)}/></label>
        {error && <p role="alert" className="text-destructive text-sm">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy || !!error || !reason.trim() || (card.pauseRevision ?? 0)!==choice.revision} onClick={submit}>
            {busy ? 'جارٍ التحقق…' : 'تأكيد ' + labels[choice.action]}
          </Button>
          <Button variant="outline" disabled={busy} onClick={()=>setChoice(undefined)}>إغلاق</Button>
        </div>
      </DialogContent>
    </Dialog>}
  </div>
}
