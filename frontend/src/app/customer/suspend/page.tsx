'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { formatWIB, getCurrentTimezone } from '@/lib/timezone';
import { formatInTimeZone } from 'date-fns-tz';
import { CyberCard, CyberButton } from '@/components/cyberpunk';
import { showConfirm } from '@/lib/sweetalert';
import { PauseCircle, CheckCircle2, XCircle, Clock, AlertCircle, Loader2, Calendar } from 'lucide-react';
import { apiCustomer, ApiError } from '@/lib/api';

interface SuspendRequest {
  id: string;
  status: string;
  reason: string | null;
  startDate: string;
  endDate: string;
  adminNotes: string | null;
  requestedAt: string;
}

const STATUS_LABEL: Record<string, { label: string; color: string; icon: React.ElementType }> = {
  PENDING:   { label: 'بانتظار الموافقة', color: 'text-yellow-600 dark:text-yellow-400',  icon: Clock },
  APPROVED:  { label: 'تمت الموافقة',           color: 'text-green-600 dark:text-green-400',   icon: CheckCircle2 },
  REJECTED:  { label: 'مرفوض',             color: 'text-red-600 dark:text-red-400',     icon: XCircle },
  CANCELLED: { label: 'ملغى',          color: 'text-gray-400',    icon: XCircle },
  COMPLETED: { label: 'مكتمل',             color: 'text-blue-600 dark:text-blue-400',    icon: CheckCircle2 },
};

const fmt = (d: string) => formatWIB(d, 'dd MMM yyyy');

export default function CustomerSuspendPage() {
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);
  const [current, setCurrent] = useState<SuspendRequest | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [form, setForm] = useState({ reason: '', startDate: '', endDate: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    const t = localStorage.getItem('customer_token');
    if (!t) { router.push('/customer/login'); return; }
    setToken(t);
    fetchCurrent(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const fetchCurrent = async (_tkn: string) => {
    setLoading(true);
    try {
      const data = await apiCustomer<{ data?: SuspendRequest | null }>('/api/customer/suspend-request');
      setCurrent(data.data || null);
    } catch { /* ignore */ }
    finally { setLoading(false); }
  };

  const validate = () => {
    const e: Record<string, string> = {};
    if (!form.startDate) e.startDate = 'تاريخ البداية إلزامي';
    if (!form.endDate) e.endDate = 'تاريخ النهاية إلزامي';
    if (form.startDate && form.endDate) {
      const s = new Date(form.startDate), en = new Date(form.endDate), now = new Date();
      now.setHours(0, 0, 0, 0);
      if (s < now) e.startDate = 'لا يجوز أن يكون تاريخ البداية في الماضي';
      else if (en <= s) e.endDate = 'يجب أن يكون تاريخ النهاية بعد تاريخ البداية';
      else {
        const diff = Math.ceil((en.getTime() - s.getTime()) / 86400000);
        if (diff > 90) e.endDate = 'الحد الأقصى 90 يومًا';
      }
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const handleSubmit = async () => {
    if (!validate() || !token) return;
    setSubmitting(true);
    setMsg(null);
    try {
      const _data = await apiCustomer<{ message?: string }>('/api/customer/suspend-request', {
        method: 'POST',
        body: JSON.stringify(form),
      });
      setMsg({ type: 'success', text: 'تم إرسال طلب تعليق الاشتراك بنجاح! بانتظار موافقة الإدارة.' });
      setForm({ reason: '', startDate: '', endDate: '' });
      await fetchCurrent(token);
    } catch (error) {
      if (error instanceof ApiError) setMsg({ type: 'error', text: error.message || 'تعذر إرسال الطلب' });
      else setMsg({ type: 'error', text: 'حدث خطأ في الاتصال بالشبكة' });
    }
    finally { setSubmitting(false); }
  };

  const handleCancel = async () => {
    if (!current || !token) return;
    if (!(await showConfirm('هل أنت متأكد من إلغاء طلب تعليق الاشتراك؟'))) return;
    setCancelling(true);
    setMsg(null);
    try {
      await apiCustomer(`/api/customer/suspend-request?id=${current.id}`, {
        method: 'DELETE',
      });
      setMsg({ type: 'success', text: 'تم إلغاء طلب تعليق الاشتراك بنجاح.' });
      setCurrent(null);
    } catch (error) {
      if (error instanceof ApiError) setMsg({ type: 'error', text: error.message || 'تعذر الإلغاء' });
      else setMsg({ type: 'error', text: 'حدث خطأ في الاتصال بالشبكة' });
    }
    finally { setCancelling(false); }
  };

  // Min date = today (WIB)
  const todayStr = formatInTimeZone(new Date(), getCurrentTimezone(), 'yyyy-MM-dd');

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <Loader2 className="w-8 h-8 animate-spin text-brand-500" />
      </div>
    );
  }

  return (
    <div className="p-4 lg:p-6 w-full space-y-4">
      {/* Header */}
      <div className="flex items-center gap-3">
        <PauseCircle className="w-8 h-8 text-brand-500" />
        <div>
          <h1 className="text-xl font-bold text-foreground">تعليق الاشتراك مؤقتًا</h1>
          <p className="text-sm text-muted-foreground/60">طلب إيقاف خدمة الإنترنت مؤقتًا</p>
        </div>
      </div>

      {/* Info Box */}
      <div className="bg-muted/80 border border-border rounded-xl p-4 text-sm text-muted-foreground/70 space-y-1">
        <p className="flex items-start gap-2"><AlertCircle className="w-4 h-4 text-primary shrink-0 mt-0.5" />
          <span>يوقف التعليق المؤقت خدمة الإنترنت لمدة محددة (90 يومًا كحد أقصى).</span></p>
        <p className="pl-6">• تستمر الفوترة أثناء التعليق.</p>
        <p className="pl-6">• يتطلب الطلب موافقة الإدارة أولًا.</p>
        <p className="pl-6">• تُفعّل الخدمة تلقائيًا بعد انتهاء الفترة وفق حالة الاشتراك.</p>
      </div>

      {/* Alert Message */}
      {msg && (
        <div className={`flex items-center gap-2 p-3 rounded-lg text-sm ${
          msg.type === 'success' ? 'bg-green-900/30 border border-green-500/50 text-green-700 dark:text-green-300' : 'bg-red-900/30 border border-red-500/50 text-red-700 dark:text-red-300'
        }`}>
          {msg.type === 'success' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <XCircle className="w-4 h-4 shrink-0" />}
          {msg.text}
        </div>
      )}

      {/* Current Request Status */}
      {current && (
        <CyberCard className="p-4 space-y-3">
          <p className="text-xs font-semibold text-muted-foreground/50">الطلب الحالي</p>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              {(() => {
                const s = STATUS_LABEL[current.status] || STATUS_LABEL.PENDING;
                const Icon = s.icon;
                return <>
                  <Icon className={`w-5 h-5 ${s.color}`} />
                  <span className={`font-semibold ${s.color}`}>{s.label}</span>
                </>;
              })()}
            </div>
            {current.status === 'PENDING' && (
              <CyberButton
                variant="ghost"
                size="sm"
                onClick={handleCancel}
                disabled={cancelling}
                className="text-xs text-red-600 dark:text-red-400 hover:text-red-300 border-red-500/30"
              >
                {cancelling ? <Loader2 className="w-3 h-3 animate-spin mr-1" /> : null}
                إلغاء الطلب
              </CyberButton>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm">
            <div>
              <p className="text-muted-foreground/40 text-xs">البداية</p>
              <p className="text-foreground font-medium">{fmt(current.startDate)}</p>
            </div>
            <div>
              <p className="text-muted-foreground/40 text-xs">النهاية</p>
              <p className="text-foreground font-medium">{fmt(current.endDate)}</p>
            </div>
          </div>
          {current.reason && (
            <div>
              <p className="text-muted-foreground/40 text-xs">السبب</p>
              <p className="text-muted-foreground text-sm">{current.reason}</p>
            </div>
          )}
          {current.adminNotes && (
            <div className="bg-card/60 rounded-lg p-3 mt-1">
              <p className="text-muted-foreground/40 text-xs mb-1">ملاحظات الإدارة</p>
              <p className="text-muted-foreground text-sm">{current.adminNotes}</p>
            </div>
          )}
          <p className="text-muted-foreground/30 text-xs">تاريخ التقديم: {fmt(current.requestedAt)}</p>
        </CyberCard>
      )}

      {/* Request Form - only show if no active PENDING/APPROVED request */}
      {(!current || ['REJECTED', 'CANCELLED', 'COMPLETED'].includes(current.status)) && (
        <CyberCard className="p-4 space-y-4">
          <p className="text-sm font-semibold text-brand-500">طلب تعليق جديد</p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-muted-foreground/60 mb-1 block">تاريخ البداية *</label>
              <div className="relative">
                <Calendar className="absolute left-2 top-1/2 -translate-y-1/2 w-4 h-4 text-primary/60" />
                <input
                  type="date"
                  min={todayStr}
                  value={form.startDate}
                  onChange={e => setForm(f => ({ ...f, startDate: e.target.value }))}
                  className={`[color-scheme:light] dark:[color-scheme:dark] w-full pl-8 pr-2 py-2 bg-card border rounded-lg text-sm text-white focus:outline-none ${
                    errors.startDate ? 'border-red-500' : 'border-border focus:border-violet-500'
                  }`}
                />
              </div>
              {errors.startDate && <p className="text-red-600 dark:text-red-400 text-xs mt-1">{errors.startDate}</p>}
            </div>
            <div>
              <label className="text-xs text-muted-foreground/60 mb-1 block">تاريخ النهاية *</label>
              <div className="relative">
                <Calendar className="absolute left-2 top-1/2 -translate-y-1/2 w-4 h-4 text-primary/60" />
                <input
                  type="date"
                  min={form.startDate || todayStr}
                  value={form.endDate}
                  onChange={e => setForm(f => ({ ...f, endDate: e.target.value }))}
                  className={`[color-scheme:light] dark:[color-scheme:dark] w-full pl-8 pr-2 py-2 bg-card border rounded-lg text-sm text-white focus:outline-none ${
                    errors.endDate ? 'border-red-500' : 'border-border focus:border-violet-500'
                  }`}
                />
              </div>
              {errors.endDate && <p className="text-red-600 dark:text-red-400 text-xs mt-1">{errors.endDate}</p>}
            </div>
          </div>

          <div>
            <label className="text-xs text-muted-foreground/60 mb-1 block">السبب (اختياري)</label>
            <textarea
              value={form.reason}
              onChange={e => setForm(f => ({ ...f, reason: e.target.value }))}
              placeholder="مثال: السفر في العيد، ترميم المنزل، رحلة عمل..."
              rows={3}
              className="w-full px-3 py-2 bg-card border border-border rounded-lg text-sm text-white placeholder-muted-foreground/30 focus:outline-none focus:border-violet-500 resize-none"
            />
          </div>

          <CyberButton onClick={handleSubmit} disabled={submitting} className="w-full">
            {submitting ? (
              <><Loader2 className="w-4 h-4 mr-2 animate-spin" />جارٍ الإرسال...</>
            ) : (
              <><PauseCircle className="w-4 h-4 mr-2" />إرسال طلب التعليق</>
            )}
          </CyberButton>
        </CyberCard>
      )}
    </div>
  );
}


