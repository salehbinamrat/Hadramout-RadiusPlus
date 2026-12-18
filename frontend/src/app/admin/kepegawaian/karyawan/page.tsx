'use client';

import { useMemo, useState } from 'react';
import { Search, RefreshCw, Plus, Pencil } from 'lucide-react';
import { showSuccess, showError, showConfirm } from '@/lib/sweetalert';
import { apiAdmin } from '@/lib/api';
import { LoadError } from '@/components/kepegawaian/LoadError';
import { PageHeader, Panel, Sheet, StatusPill, EmptyState, LoadingBlock, KV, btnPrimary, btnSecondary, btnIcon, inputCls, labelCls, hintCls, textareaCls } from '@/components/kepegawaian/ui';
import { useApiQuery, useQueryClient, buildQueryKey } from '@/lib/api/hooks';
import { usePermissions } from '@/hooks/usePermissions';
import { PERMISSIONS } from '@/lib/permissions';
import {
  type Employee,
  type EmployeeListResponse,
  type EmployeeType,
  type WorkShift,
} from '@/types/api/kepegawaian';

const EMPLOYEE_TYPE_LABEL: Record<EmployeeType,string> = { TECHNICIAN: 'فني', COLLECTOR: 'محصل', OFFICE: 'موظف مكتب' };
const TYPES: EmployeeType[] = ['TECHNICIAN', 'COLLECTOR', 'OFFICE'];

const emptyForm = {
  account: '', // "t:<technicianId>" or "a:<adminUserId>" (new profile only)
  employeeType: 'TECHNICIAN' as EmployeeType,
  employeeCode: '',
  position: '',
  joinDate: '',
  supervisorId: '',
  defaultShiftId: '',
  trackingEnabled: false,
  notes: '',
};

export default function KaryawanPage() {
  const queryClient = useQueryClient();
  const { hasPermission } = usePermissions();
  const canManage = hasPermission(PERMISSIONS.ATTENDANCE_MANAGE);

  const { data, isLoading: loading, error: loadError, refetch } = useApiQuery<EmployeeListResponse>('/api/admin/employees', { staleTime: 30000 });
  const { data: shiftData } = useApiQuery<{ shifts?: WorkShift[] }>('/api/admin/shifts', { staleTime: 30000 });
  const employees = data?.employees || [];
  const candidates = data?.candidates;
  const shifts = (shiftData?.shifts || []).filter((s) => s.isActive);

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'ALL' | EmployeeType>('ALL');
  const [showInactive, setShowInactive] = useState(false);
  const [modal, setModal] = useState(false);
  const [editing, setEditing] = useState<Employee | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);

  const invalidate = () => queryClient.invalidateQueries({ queryKey: buildQueryKey('/api/admin/employees') });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return employees.filter((e) => {
      if (!showInactive && !e.isActive) return false;
      if (typeFilter !== 'ALL' && e.employeeType !== typeFilter) return false;
      if (!q) return true;
      return (
        e.name.toLowerCase().includes(q) ||
        (e.username || '').toLowerCase().includes(q) ||
        (e.employeeCode || '').toLowerCase().includes(q) ||
        (e.position || '').toLowerCase().includes(q)
      );
    });
  }, [employees, search, typeFilter, showInactive]);

  const supervisorOptions = employees.filter((e) => e.isActive && e.id !== editing?.id);
  const inactiveProfiles = employees.filter((e) => !e.isActive);
  const noCandidates = !!candidates && candidates.technicians.length === 0 && candidates.adminUsers.length === 0;

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm);
    setModal(true);
  };

  const openEdit = (e: Employee) => {
    setEditing(e);
    setForm({
      account: '',
      employeeType: e.employeeType,
      employeeCode: e.employeeCode || '',
      position: e.position || '',
      joinDate: e.joinDate || '',
      supervisorId: e.supervisorId || '',
      defaultShiftId: e.defaultShiftId || '',
      trackingEnabled: e.trackingEnabled,
      notes: e.notes || '',
    });
    setModal(true);
  };

  const pickAccount = (value: string) => {
    let type = form.employeeType;
    if (value.startsWith('t:')) {
      type = 'TECHNICIAN';
    } else if (value.startsWith('a:')) {
      const a = candidates?.adminUsers.find((u) => u.id === value.slice(2));
      if (a) type = a.suggestedType;
    }
    setForm((f) => ({ ...f, account: value, employeeType: type }));
  };

  const submit = async () => {
    if (!editing && !form.account) {
      showError('اختر حساب الموظف');
      return;
    }
    const common = {
      employeeType: form.employeeType,
      employeeCode: form.employeeCode.trim(),
      position: form.position.trim(),
      joinDate: form.joinDate || null,
      supervisorId: form.supervisorId || null,
      defaultShiftId: form.defaultShiftId || null,
    };
    setSaving(true);
    try {
      if (editing) {
        await apiAdmin(`/api/admin/employees/${editing.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...common, trackingEnabled: form.trackingEnabled, notes: form.notes.trim() }),
        });
        showSuccess('تم تحديث ملف الموظف');
      } else {
        const isTech = form.account.startsWith('t:');
        await apiAdmin('/api/admin/employees', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...common,
            ...(isTech ? { technicianId: form.account.slice(2) } : { adminUserId: form.account.slice(2) }),
          }),
        });
        showSuccess('تم إنشاء ملف الموظف');
      }
      setModal(false);
      invalidate();
    } catch (err: any) {
      showError(err?.message || 'تعذر حفظ ملف الموظف');
    } finally {
      setSaving(false);
    }
  };

  const resetFace = async (e: Employee) => {
    if (!canManage) return;
    const ok = await showConfirm(
      `إعادة ضبط صورة وجه «${e.name}»؟ يجب على الموظف تسجيل صورة جديدة في التطبيق قبل تسجيل الحضور مجددًا.`,
      'إعادة ضبط صورة الوجه'
    );
    if (!ok) return;
    try {
      await apiAdmin(`/api/admin/employees/${e.id}/face`, { method: 'DELETE' });
      showSuccess('تمت إعادة ضبط صورة الوجه');
      invalidate();
    } catch (err: any) {
      showError(err?.message || 'تعذرت إعادة ضبط صورة الوجه');
    }
  };

  const faceCell = (e: Employee) =>
    e.faceRefPhoto ? (
      <span className="inline-flex items-center gap-2">
        <a href={e.faceRefPhoto} target="_blank" rel="noreferrer" aria-label={`صورة الوجه ${e.name}`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={e.faceRefPhoto} alt="" className="h-8 w-8 rounded-full border border-border object-cover" />
        </a>
        {canManage && <button type="button" onClick={() => resetFace(e)} className="text-xs font-medium text-muted-foreground hover:text-red-600">إعادة ضبط</button>}
      </span>
    ) : (
      <StatusPill tone="warn">لم تسجل بعد</StatusPill>
    );

  const toggleActive = async (e: Employee) => {
    if (!canManage) return;
    if (e.isActive) {
      const ok = await showConfirm(
        `تعطيل «${e.name}»؟ يبقى السجل محفوظًا ولا يتغير حساب الدخول.`,
        'تعطيل الموظف'
      );
      if (!ok) return;
    }
    try {
      await apiAdmin(`/api/admin/employees/${e.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: !e.isActive }),
      });
      showSuccess(e.isActive ? 'تم تعطيل الموظف' : 'تم تفعيل الموظف');
      invalidate();
    } catch (err: any) {
      showError(err?.message || 'تعذر تغيير حالة الموظف');
    }
  };

  const statusBtn = (e: Employee) => (
    <button
      onClick={() => toggleActive(e)}
      disabled={!canManage}
      title={canManage ? (e.isActive ? 'تعطيل' : 'تفعيل') : undefined}
      className="rounded-md px-1 py-0.5 -mx-1 hover:bg-muted disabled:pointer-events-none"
    >
      <StatusPill tone={e.isActive ? 'good' : 'neutral'}>{e.isActive ? 'نشط' : 'معطل'}</StatusPill>
    </button>
  );

  return (
    <div dir="rtl" className="space-y-5">
      <PageHeader
        title="إدارة الموظفين"
        description="ملفات الفنيين والمحصلين وموظفي المكتب. تُدار حسابات الدخول من إدارة الفنيين أو المحصلين أو الإدارة والصلاحيات."
        actions={
          <>
            <button onClick={invalidate} aria-label="إعادة التحميل" className={btnIcon}>
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            {canManage && (
              <button onClick={openCreate} className={btnPrimary}>
                <Plus className="h-4 w-4" /> إضافة موظف
              </button>
            )}
          </>
        }
      />
      <LoadError error={loadError} onRetry={() => refetch()} />

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث بالاسم أو المستخدم أو الرمز أو المسمى الوظيفي"
            aria-label="البحث عن موظف"
            className={`${inputCls} ps-9`}
          />
        </div>
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value as 'ALL' | EmployeeType)}
          aria-label="تصفية حسب نوع الموظف"
          className={`${inputCls} sm:w-44`}
        >
          <option value="ALL">جميع الأنواع</option>
          {TYPES.map((t) => <option key={t} value={t}>{EMPLOYEE_TYPE_LABEL[t]}</option>)}
        </select>
        <label className="flex h-10 items-center gap-2 text-sm text-muted-foreground">
          <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} className="h-4 w-4" />
          عرض المعطلين
        </label>
      </div>

      {!showInactive && inactiveProfiles.length > 0 && (
        <p className="text-sm text-muted-foreground">
          {inactiveProfiles.length} ملف معطل مخفي.{' '}
          <button type="button" onClick={() => setShowInactive(true)} className="font-medium text-primary hover:underline">عرض</button>
        </p>
      )}

      {loading ? (
        <LoadingBlock />
      ) : loadError ? null : filtered.length === 0 ? (
        <Panel>
          <EmptyState
            title={employees.length === 0 ? 'لا توجد ملفات موظفين' : 'لا يوجد موظفون مطابقون'}
            hint={employees.length === 0 ? 'اختر من حسابات الفنيين أو المحصلين أو الإدارة الموجودة.' : 'غيّر عبارة البحث أو التصفية.'}
            action={employees.length === 0 && canManage ? <button onClick={openCreate} className={btnPrimary}><Plus className="h-4 w-4" /> إضافة موظف</button> : undefined}
          />
        </Panel>
      ) : (
        <>
          {/* Desktop: tabel rapat */}
          <Panel className="hidden overflow-hidden md:block">
            <table className="ao-table w-full text-sm">
              <thead>
                <tr className="border-b border-border text-start">
                  <th className="px-4 py-2.5">الموظف</th>
                  <th className="px-4 py-2.5">النوع</th>
                  <th className="px-4 py-2.5">المسمى الوظيفي</th>
                  <th className="px-4 py-2.5">الوردية الافتراضية</th>
                  <th className="hidden px-4 py-2.5 lg:table-cell">المشرف</th>
                  <th className="hidden px-4 py-2.5 lg:table-cell">التتبع</th>
                  <th className="px-4 py-2.5">صورة الوجه</th>
                  <th className="px-4 py-2.5">الحالة</th>
                  {canManage && <th className="w-12 px-2 py-2.5"><span className="sr-only">الإجراءات</span></th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filtered.map((e) => (
                  <tr key={e.id}>
                    <td className="px-4 py-3">
                      <div className="font-medium text-foreground">{e.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {e.username ? `@${e.username}` : '-'}
                        {e.employeeCode ? ` · ${e.employeeCode}` : ''}
                      </div>
                      {!e.accountActive && <div className="mt-0.5 text-xs text-amber-700 dark:text-amber-400">حساب الدخول معطل أو محذوف</div>}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">{EMPLOYEE_TYPE_LABEL[e.employeeType]}</td>
                    <td className="px-4 py-3 text-muted-foreground">{e.position || '-'}</td>
                    <td className="px-4 py-3 text-muted-foreground">{e.defaultShiftName || '-'}</td>
                    <td className="hidden px-4 py-3 text-muted-foreground lg:table-cell">{e.supervisorName || '-'}</td>
                    <td className="hidden px-4 py-3 lg:table-cell">
                      <StatusPill tone={e.trackingEnabled ? 'good' : 'neutral'}>{e.trackingEnabled ? 'مفعل' : 'متوقف'}</StatusPill>
                    </td>
                    <td className="px-4 py-3">{faceCell(e)}</td>
                    <td className="px-4 py-3">{statusBtn(e)}</td>
                    {canManage && (
                      <td className="px-2 py-2 text-end">
                        <button onClick={() => openEdit(e)} aria-label={`تعديل ${e.name}`} className={btnIcon}><Pencil className="h-4 w-4" /></button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>

          {/* Mobile: daftar kartu */}
          <ul className="space-y-2 md:hidden">
            {filtered.map((e) => (
              <li key={e.id} className="rounded-xl border border-border bg-card p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="truncate font-medium text-foreground">{e.name}</div>
                    <div className="truncate text-xs text-muted-foreground">
                      {EMPLOYEE_TYPE_LABEL[e.employeeType]}
                      {e.position ? ` · ${e.position}` : ''}
                    </div>
                  </div>
                  {statusBtn(e)}
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2">
                  <KV label="الحساب">{e.username ? `@${e.username}` : '-'}{e.employeeCode ? ` · ${e.employeeCode}` : ''}</KV>
                  <KV label="الوردية الافتراضية">{e.defaultShiftName || '-'}</KV>
                  <KV label="المشرف">{e.supervisorName || '-'}</KV>
                  <KV label="التتبع">{e.trackingEnabled ? 'مفعل' : 'متوقف'}</KV>
                  <KV label="صورة الوجه">{faceCell(e)}</KV>
                </dl>
                {!e.accountActive && <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">حساب الدخول معطل أو محذوف</p>}
                {canManage && (
                  <button onClick={() => openEdit(e)} className={`${btnSecondary} mt-3 w-full`}>
                    <Pencil className="h-4 w-4" /> تعديل
                  </button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}

      <Sheet
        open={modal}
        onClose={() => setModal(false)}
        title={editing ? `تعديل ${editing.name}` : 'إضافة موظف'}
        footer={
          <>
            <button onClick={() => setModal(false)} className={btnSecondary}>إلغاء</button>
            <button disabled={saving} onClick={submit} className={btnPrimary}>{saving ? 'جارٍ الحفظ...' : editing ? 'حفظ' : 'إضافة'}</button>
          </>
        }
      >
        {!editing && (
          <div>
            <label className={labelCls}>الحساب</label>
            <select value={form.account} onChange={(e) => pickAccount(e.target.value)} className={inputCls}>
              <option value="">اختر حسابًا</option>
              {candidates && candidates.technicians.length > 0 && (
                <optgroup label="الفنيون">
                  {candidates.technicians.map((t) => <option key={t.id} value={`t:${t.id}`}>{t.name}{t.username ? ` (@${t.username})` : ''}</option>)}
                </optgroup>
              )}
              {candidates && candidates.adminUsers.length > 0 && (
                <optgroup label="حسابات الإدارة (المحصلون والمكتب)">
                  {candidates.adminUsers.map((u) => <option key={u.id} value={`a:${u.id}`}>{u.name} (@{u.username}, {u.role})</option>)}
                </optgroup>
              )}
            </select>
            {noCandidates && <p className={hintCls}>جميع الحسابات النشطة مرتبطة بملفات. أنشئ حسابًا جديدًا من الإدارة المختصة.</p>}
            {inactiveProfiles.length > 0 && (
              <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-foreground">
                <p className="font-medium">هل الحساب غير موجود في القائمة؟</p>
                <p className="mt-1 text-muted-foreground">
                  الحسابات ذات الملفات المعطلة لا تظهر هنا: {inactiveProfiles.map((e) => e.name).join(', ')}. أعد تفعيلها من قائمة الموظفين دون إضافة مكررة.
                </p>
                <button type="button" onClick={() => { setShowInactive(true); setModal(false); }} className="mt-2 text-sm font-medium text-primary hover:underline">
                  عرض الملفات المعطلة
                </button>
              </div>
            )}
          </div>
        )}

        <div>
          <label className={labelCls}>النوع</label>
          <select value={form.employeeType} onChange={(e) => setForm((f) => ({ ...f, employeeType: e.target.value as EmployeeType }))} className={inputCls}>
            {TYPES.map((t) => <option key={t} value={t}>{EMPLOYEE_TYPE_LABEL[t]}</option>)}
          </select>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className={labelCls}>رمز الموظف</label>
            <input value={form.employeeCode} onChange={(e) => setForm((f) => ({ ...f, employeeCode: e.target.value }))} placeholder="اختياري" className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>تاريخ الالتحاق</label>
            <input type="date" value={form.joinDate} onChange={(e) => setForm((f) => ({ ...f, joinDate: e.target.value }))} className={inputCls} />
          </div>
        </div>

        <div>
          <label className={labelCls}>المسمى الوظيفي</label>
          <input value={form.position} onChange={(e) => setForm((f) => ({ ...f, position: e.target.value }))} placeholder="مثال: فني ميداني" className={inputCls} />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className={labelCls}>الوردية الافتراضية</label>
            <select value={form.defaultShiftId} onChange={(e) => setForm((f) => ({ ...f, defaultShiftId: e.target.value }))} className={inputCls}>
              <option value="">بدون وردية افتراضية</option>
              {shifts.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.startTime}-{s.endTime})</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls}>المشرف</label>
            <select value={form.supervisorId} onChange={(e) => setForm((f) => ({ ...f, supervisorId: e.target.value }))} className={inputCls}>
              <option value="">بدون مشرف</option>
              {supervisorOptions.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
        </div>

        {editing && (
          <>
            <label className="flex items-start gap-3 rounded-lg border border-border p-3 text-sm text-foreground">
              <input type="checkbox" className="mt-0.5 h-4 w-4" checked={form.trackingEnabled} onChange={(e) => setForm((f) => ({ ...f, trackingEnabled: e.target.checked }))} />
              <span>
                تفعيل تتبع الموقع أثناء العمل
                <span className="mt-0.5 block text-xs text-muted-foreground">يبدأ بعد موافقة الموظف في التطبيق، وخلال الوردية فقط.</span>
              </span>
            </label>
            <div>
              <label className={labelCls}>ملاحظات</label>
              <textarea value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} rows={3} className={textareaCls} />
            </div>
          </>
        )}
      </Sheet>
    </div>
  );
}
