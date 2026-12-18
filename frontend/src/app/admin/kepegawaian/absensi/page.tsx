'use client';

import { useMemo, useState } from 'react';
import { RefreshCw, Loader2, Pencil, Image as ImageIcon, MapPin, Plus } from 'lucide-react';
import { showSuccess, showError } from '@/lib/sweetalert';
import { apiAdmin } from '@/lib/api';
import { useApiQuery, useQueryClient, buildQueryKey } from '@/lib/api/hooks';
import { usePermissions } from '@/hooks/usePermissions';
import { PERMISSIONS } from '@/lib/permissions';
import { PageHeader, Panel, Sheet, StatusPill, StatStrip, Segmented, EmptyState, LoadingBlock, KV, btnPrimary, btnSecondary, btnIcon, inputCls, labelCls, hintCls, textareaCls } from '@/components/kepegawaian/ui';
import {
  ATTENDANCE_FLAG_LABEL,
  ATTENDANCE_STATUS_LABEL,
  EMPLOYEE_TYPE_LABEL,
  type AttendanceListResponse,
  type AttendanceRow,
  type AttendanceStatus,
  type EmployeeType,
  type MissingAttendance,
} from '@/types/api/kepegawaian';

const ADEN_MS = 3 * 3600000;
const todayWib = () => new Date(Date.now() + ADEN_MS).toISOString().slice(0, 10);
const shiftDay = (d: string, n: number) => new Date(new Date(`${d}T00:00:00Z`).getTime() + n * 86400000).toISOString().slice(0, 10);
/** ISO instant -> 'YYYY-MM-DDTHH:mm' on the Jakarta clock, for datetime-local inputs. */
const toLocalInput = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() + ADEN_MS).toISOString().slice(0, 16) : '');
/** 'YYYY-MM-DDTHH:mm' read as Jakarta time -> ISO instant. */
const fromLocalInput = (v: string) => (v ? new Date(new Date(`${v}:00Z`).getTime() - ADEN_MS).toISOString() : null);
const hhmm = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() + ADEN_MS).toISOString().slice(11, 16) : '-');
const dateLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('ar-YE', { weekday: 'short', day: '2-digit', month: 'short', timeZone: 'UTC' });
const hours = (m: number) => (m ? `${Math.floor(m / 60)} س ${m % 60} د` : '-');

const STATUS_TONE: Record<AttendanceStatus, 'good' | 'warn' | 'info' | 'violet' | 'bad' | 'neutral'> = {
  PRESENT: 'good',
  LATE: 'warn',
  LEAVE: 'info',
  SICK: 'violet',
  ABSENT: 'bad',
  OFF: 'neutral',
};
const STATUSES: AttendanceStatus[] = ['PRESENT', 'LATE', 'LEAVE', 'SICK', 'ABSENT', 'OFF'];

interface Editor {
  mode: 'correct' | 'create';
  id?: string;
  employeeId: string;
  employeeName: string;
  workDate: string;
  status: AttendanceStatus;
  checkIn: string;
  checkOut: string;
  note: string;
}

export default function AbsensiPage() {
  const queryClient = useQueryClient();
  const { hasPermission } = usePermissions();
  const canManage = hasPermission(PERMISSIONS.ATTENDANCE_MANAGE);

  const [from, setFrom] = useState(todayWib());
  const [to, setTo] = useState(todayWib());
  const [type, setType] = useState<'ALL' | EmployeeType>('ALL');
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [saving, setSaving] = useState(false);

  const qs = `from=${from}&to=${to}${type !== 'ALL' ? `&type=${type}` : ''}`;
  const { data, isLoading: loading, error } = useApiQuery<AttendanceListResponse>(`/api/admin/attendance?${qs}`, { staleTime: 15000 });
  const rows = useMemo(
    () => (data?.attendance || []).filter((r) => !onlyFlagged || (r.flags && r.flags.length > 0)),
    [data, onlyFlagged],
  );
  const missing = data?.missing || [];
  const summary = data?.summary || {};

  const invalidate = () => queryClient.invalidateQueries({ queryKey: buildQueryKey('/api/admin/attendance') });

  const openCorrect = (r: AttendanceRow) =>
    setEditor({ mode: 'correct', id: r.id, employeeId: r.employeeId, employeeName: r.employeeName, workDate: r.workDate, status: r.status, checkIn: toLocalInput(r.checkInAt), checkOut: toLocalInput(r.checkOutAt), note: '' });
  const openCreate = (m: MissingAttendance) =>
    setEditor({ mode: 'create', employeeId: m.employeeId, employeeName: m.employeeName, workDate: m.workDate, status: 'ABSENT', checkIn: '', checkOut: '', note: '' });

  const save = async () => {
    if (!editor) return;
    if (!editor.note.trim()) {
      showError('الملاحظة مطلوبة');
      return;
    }
    setSaving(true);
    try {
      if (editor.mode === 'correct') {
        await apiAdmin(`/api/admin/attendance/${editor.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: editor.status, checkInAt: fromLocalInput(editor.checkIn), checkOutAt: fromLocalInput(editor.checkOut), note: editor.note.trim() }),
        });
        showSuccess('تم تصحيح سجل الحضور');
      } else {
        await apiAdmin('/api/admin/attendance', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ employeeId: editor.employeeId, workDate: editor.workDate, status: editor.status, note: editor.note.trim() }),
        });
        showSuccess('تم تسجيل الحضور');
      }
      setEditor(null);
      invalidate();
    } catch (err: any) {
      showError(err?.message || 'تعذر حفظ سجل الحضور');
    } finally {
      setSaving(false);
    }
  };

  const today = todayWib();
  const range: 'today' | 'yesterday' | 'week' | 'custom' =
    from === today && to === today ? 'today'
    : from === shiftDay(today, -1) && to === shiftDay(today, -1) ? 'yesterday'
    : from === shiftDay(today, -6) && to === today ? 'week'
    : 'custom';
  const pickRange = (v: string) => {
    if (v === 'today') { setFrom(today); setTo(today); }
    else if (v === 'yesterday') { setFrom(shiftDay(today, -1)); setTo(shiftDay(today, -1)); }
    else if (v === 'week') { setFrom(shiftDay(today, -6)); setTo(today); }
  };

  const evidence = (r: AttendanceRow) => (
    <div className="flex items-center gap-3">
      {r.employeeFacePhoto && <a href={r.employeeFacePhoto} target="_blank" rel="noreferrer" aria-label="صورة الوجه المسجلة" title="صورة الوجه المسجلة" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"><ImageIcon className="h-4 w-4" />مسجلة</a>}
      {r.checkInPhoto && <a href={r.checkInPhoto} target="_blank" rel="noreferrer" aria-label="صورة الدخول" title="صورة الدخول" className="text-primary hover:opacity-80"><ImageIcon className="h-4 w-4" /></a>}
      {r.checkOutPhoto && <a href={r.checkOutPhoto} target="_blank" rel="noreferrer" aria-label="صورة الانصراف" className="text-primary hover:opacity-80"><ImageIcon className="h-4 w-4" /></a>}
      {r.checkInLat !== null && r.checkInLng !== null && (
        <a href={`https://www.openstreetmap.org/?mlat=${r.checkInLat}&mlon=${r.checkInLng}#map=18/${r.checkInLat}/${r.checkInLng}`} target="_blank" rel="noreferrer" aria-label="موقع تسجيل الدخول" className="text-primary hover:opacity-80"><MapPin className="h-4 w-4" /></a>
      )}
      {r.checkInDistance !== null && <span className="text-xs text-muted-foreground">{r.checkInDistance} m</span>}
    </div>
  );

  const flagList = (r: AttendanceRow) =>
    r.flags && r.flags.length > 0 ? (
      <div className="mt-1.5 flex flex-wrap gap-1">
        {r.flags.map((f) => <span key={f} className="rounded border border-violet-500/30 px-1.5 py-0.5 text-[11px] text-violet-700 dark:text-violet-400">{ATTENDANCE_FLAG_LABEL[f] || f}</span>)}
      </div>
    ) : null;

  return (
    <div className="space-y-5">
      <PageHeader
        title="سجل الحضور والانصراف"
        description="ملخص حضور وانصراف الموظفين. العلامات للمراجعة فقط ولا يترتب عليها خصم تلقائي."
        actions={
          <button onClick={invalidate} aria-label="إعادة تحميل" className={btnIcon}>
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        }
      />

      <div className="flex flex-col gap-2 lg:flex-row lg:flex-wrap lg:items-center">
        <Segmented
          label="نطاق سريع"
          value={range}
          onChange={pickRange}
          options={[
            { value: 'today', label: 'اليوم' },
            { value: 'yesterday', label: 'أمس' },
            { value: 'week', label: '7 أيام' },
          ] as Array<{ value: 'today' | 'yesterday' | 'week' | 'custom'; label: string }>}
        />
        <div className="grid grid-cols-2 gap-2 sm:flex">
          <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} aria-label="من تاريخ" className={`${inputCls} sm:w-40`} />
          <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} aria-label="إلى تاريخ" className={`${inputCls} sm:w-40`} />
        </div>
        <select value={type} onChange={(e) => setType(e.target.value as 'ALL' | EmployeeType)} aria-label="نوع الموظف" className={`${inputCls} lg:w-44`}>
          <option value="ALL">جميع الأنواع</option>
          {(['TECHNICIAN', 'COLLECTOR', 'OFFICE'] as EmployeeType[]).map((t) => <option key={t} value={t}>{EMPLOYEE_TYPE_LABEL[t]}</option>)}
        </select>
        <label className="flex h-10 items-center gap-2 text-sm text-muted-foreground">
          <input type="checkbox" checked={onlyFlagged} onChange={(e) => setOnlyFlagged(e.target.checked)} className="h-4 w-4" /> السجلات المعلّمة فقط
        </label>
      </div>

      <StatStrip
        items={[
          { label: 'حاضر', value: summary.PRESENT ?? 0, tone: 'good' },
          { label: 'متأخر', value: summary.LATE ?? 0, tone: 'warn' },
          { label: 'إجازة / مرضي', value: (summary.LEAVE || 0) + (summary.SICK || 0), tone: 'info' },
          { label: 'غائب', value: summary.ABSENT ?? 0, tone: 'bad' },
          { label: 'عطلة', value: summary.OFF ?? 0, tone: 'neutral' },
          { label: 'لم يسجل حضورًا', value: summary.NO_RECORD ?? 0, tone: 'warn' },
          { label: 'معلّم للمراجعة', value: summary.FLAGGED ?? 0, tone: 'violet' },
        ]}
      />

      {error ? (
        <div role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-400">
          تعذر تحميل بيانات الحضور. تحقق من نطاق التاريخ (الحد الأقصى 62 يومًا).
        </div>
      ) : loading ? (
        <LoadingBlock />
      ) : (
        <>
          {rows.length === 0 ? (
            <Panel><EmptyState title="لا توجد سجلات حضور" hint="لا توجد بيانات في نطاق التاريخ والتصفية المحددين." /></Panel>
          ) : (
            <>
              {/* Desktop */}
              <Panel className="hidden overflow-x-auto md:block">
                <table className="ao-table w-full text-sm">
                  <thead>
                    <tr className="text-left">
                      <th className="px-4 py-2.5">الموظف</th>
                      <th className="px-4 py-2.5">التاريخ</th>
                      <th className="px-4 py-2.5">المناوبة</th>
                      <th className="px-4 py-2.5">دخول</th>
                      <th className="px-4 py-2.5">الانصراف</th>
                      <th className="px-4 py-2.5">المدة</th>
                      <th className="px-4 py-2.5">الحالة</th>
                      <th className="px-4 py-2.5">المرفقات</th>
                      {canManage && <th className="w-12 px-2 py-2.5"><span className="sr-only">إجراء</span></th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {rows.map((r) => (
                      <tr key={r.id} className="align-top">
                        <td className="px-4 py-3">
                          <div className="font-medium text-foreground">{r.employeeName}</div>
                          <div className="text-xs text-muted-foreground">{EMPLOYEE_TYPE_LABEL[r.employeeType]}</div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">{dateLabel(r.workDate)}</td>
                        <td className="whitespace-nowrap px-4 py-3">{r.shiftName || '-'}</td>
                        <td className="whitespace-nowrap px-4 py-3 tabular-nums">
                          {hhmm(r.checkInAt)}
                          {r.lateMinutes > 0 && <div className="text-xs text-amber-700 dark:text-amber-400">تأخير {r.lateMinutes} د</div>}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 tabular-nums">
                          {hhmm(r.checkOutAt)}
                          {r.earlyLeaveMinutes > 0 && <div className="text-xs text-amber-700 dark:text-amber-400">انصراف مبكر {r.earlyLeaveMinutes} د</div>}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 tabular-nums">{hours(r.workMinutes)}</td>
                        <td className="px-4 py-3">
                          <StatusPill tone={STATUS_TONE[r.status]}>{ATTENDANCE_STATUS_LABEL[r.status]}</StatusPill>
                          {r.source === 'ADMIN' && <div className="mt-1 text-xs text-muted-foreground">مسجل بواسطة الإدارة</div>}
                          {flagList(r)}
                          {r.note && <div className="mt-1 max-w-[220px] whitespace-pre-line text-xs text-muted-foreground">{r.note}</div>}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">{evidence(r)}</td>
                        {canManage && (
                          <td className="px-2 py-2 text-right">
                            <button onClick={() => openCorrect(r)} aria-label={`تصحيح حضور ${r.employeeName}`} className={btnIcon}><Pencil className="h-4 w-4" /></button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Panel>

              {/* Mobile */}
              <ul className="space-y-2 md:hidden">
                {rows.map((r) => (
                  <li key={r.id} className="rounded-xl border border-border bg-card p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="truncate font-medium text-foreground">{r.employeeName}</div>
                        <div className="text-xs text-muted-foreground">{dateLabel(r.workDate)} · {r.shiftName || 'بدون مناوبة'}</div>
                      </div>
                      <StatusPill tone={STATUS_TONE[r.status]}>{ATTENDANCE_STATUS_LABEL[r.status]}</StatusPill>
                    </div>
                    <dl className="mt-3 grid grid-cols-3 gap-x-3">
                      <KV label="دخول">{hhmm(r.checkInAt)}</KV>
                      <KV label="الانصراف">{hhmm(r.checkOutAt)}</KV>
                      <KV label="المدة">{hours(r.workMinutes)}</KV>
                    </dl>
                    {(r.lateMinutes > 0 || r.earlyLeaveMinutes > 0) && (
                      <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">
                        {r.lateMinutes > 0 && `تأخير ${r.lateMinutes} د`}{r.lateMinutes > 0 && r.earlyLeaveMinutes > 0 && ' · '}{r.earlyLeaveMinutes > 0 && `انصراف مبكر ${r.earlyLeaveMinutes} د`}
                      </p>
                    )}
                    {flagList(r)}
                    {r.source === 'ADMIN' && <p className="mt-1.5 text-xs text-muted-foreground">مسجل بواسطة الإدارة</p>}
                    {r.note && <p className="mt-1.5 whitespace-pre-line text-xs text-muted-foreground">{r.note}</p>}
                    <div className="mt-3 flex items-center justify-between gap-3 border-t border-border pt-3">
                      {evidence(r)}
                      {canManage && (
                        <button onClick={() => openCorrect(r)} className={btnSecondary}><Pencil className="h-4 w-4" /> تصحيح</button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}

          {missing.length > 0 && (
            <Panel title={`مجدولون ولم يسجلوا حضورهم (${missing.length})`}>
              <p className="px-4 pt-3 text-sm text-muted-foreground">سجّل الإجازة أو المرض أو الغياب لاستكمال الملخص. تظهر هنا أيضًا مناوبات اليوم التي لم تكتمل بعد.</p>
              <ul className="mt-2 divide-y divide-border">
                {missing.map((m) => (
                  <li key={`${m.employeeId}-${m.workDate}`} className="flex items-center justify-between gap-3 px-4 py-3">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-foreground">{m.employeeName}</div>
                      <div className="text-xs text-muted-foreground">{dateLabel(m.workDate)} · {m.shiftName} ({m.shiftTime})</div>
                    </div>
                    {canManage && (
                      <button onClick={() => openCreate(m)} className={`${btnSecondary} shrink-0`}><Plus className="h-4 w-4" /> تسجيل</button>
                    )}
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </>
      )}

      <Sheet
        open={!!editor}
        onClose={() => setEditor(null)}
        title={editor?.mode === 'correct' ? 'تصحيح الحضور' : 'تسجيل الحضور'}
        subtitle={editor ? `${editor.employeeName} · ${dateLabel(editor.workDate)}` : undefined}
        footer={
          <>
            <button onClick={() => setEditor(null)} className={btnSecondary}>إلغاء</button>
            <button onClick={save} disabled={saving} className={btnPrimary}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" />} حفظ
            </button>
          </>
        }
      >
        {editor && (
          <>
            <div>
              <label className={labelCls}>الحالة</label>
              <select value={editor.status} onChange={(e) => setEditor({ ...editor, status: e.target.value as AttendanceStatus })} className={inputCls}>
                {STATUSES.map((s) => <option key={s} value={s}>{ATTENDANCE_STATUS_LABEL[s]}</option>)}
              </select>
            </div>
            {editor.mode === 'correct' && (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className={labelCls}>وقت الدخول</label>
                  <input type="datetime-local" value={editor.checkIn} onChange={(e) => setEditor({ ...editor, checkIn: e.target.value })} className={inputCls} />
                </div>
                <div>
                  <label className={labelCls}>وقت الانصراف</label>
                  <input type="datetime-local" value={editor.checkOut} onChange={(e) => setEditor({ ...editor, checkOut: e.target.value })} className={inputCls} />
                </div>
              </div>
            )}
            <div>
              <label className={labelCls}>الملاحظة (إلزامي)</label>
              <textarea value={editor.note} onChange={(e) => setEditor({ ...editor, note: e.target.value })} rows={3} placeholder="سبب التصحيح أو تفاصيل الإجازة" className={textareaCls} />
              <p className={hintCls}>تُحفظ القيمة السابقة قبل التصحيح في سجل النشاط.</p>
            </div>
          </>
        )}
      </Sheet>
    </div>
  );
}
