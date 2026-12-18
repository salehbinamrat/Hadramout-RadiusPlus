'use client';

import { useState } from 'react';
import { Users, Search, RefreshCw, Loader2, Plus, X, Phone, Mail, MapPin, Pencil, Trash2, Router } from 'lucide-react';
import { formatWIB } from '@/lib/timezone';
import { LoginLinks } from '@/components/admin/LoginLinks';
import { showSuccess, showError, showConfirm } from '@/lib/sweetalert';
import { apiAdmin } from '@/lib/api';
import { useApiQuery, useQueryClient, buildQueryKey } from '@/lib/api/hooks';

interface Collector {
  id: string;
  username: string;
  name: string;
  email: string | null;
  phone: string | null;
  isActive: boolean;
  areaId: string | null;
  areaName: string | null;
  collectorRouterIds: string[];
  routerNames: string[];
  lastLogin: string | null;
  createdAt: string;
}

interface Area {
  id: string;
  name: string;
}

const emptyForm = { username: '', name: '', email: '', phone: '', password: '', areaId: '', routerIds: [] as string[] };

export default function AdminCollectorsPage() {
  const queryClient = useQueryClient();
  const { data, isLoading: loading } = useApiQuery<{ collectors?: Collector[] }>('/api/collector/list', { staleTime: 30000 });
  const collectors = data?.collectors || [];

  const { data: areasData } = useApiQuery<{ areas: Area[] } | Area[]>('/api/pppoe/areas', { staleTime: 5 * 60 * 1000 });
  const areas: Area[] = Array.isArray(areasData) ? areasData : (areasData?.areas || []);

  const { data: routersData } = useApiQuery<{ routers?: Area[] }>('/api/network/routers', { staleTime: 5 * 60 * 1000 });
  const routers: Area[] = routersData?.routers || [];

  const [search, setSearch] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [editing, setEditing] = useState<Collector | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);

  const invalidate = () => queryClient.invalidateQueries({ queryKey: buildQueryKey('/api/collector/list') });

  const filtered = collectors.filter((c) =>
    c.name.toLowerCase().includes(search.toLowerCase()) ||
    c.username.toLowerCase().includes(search.toLowerCase()) ||
    (c.phone || '').includes(search)
  );

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm);
    setShowCreate(true);
  };

  const openEdit = (c: Collector) => {
    setEditing(c);
    setForm({ username: c.username, name: c.name, email: c.email || '', phone: c.phone || '', password: '', areaId: c.areaId || '', routerIds: c.collectorRouterIds || [] });
    setShowCreate(true);
  };

  const submit = async () => {
    if (!form.username.trim() || !form.name.trim()) {
      showError('Username واسم مطلوب');
      return;
    }
    if (!form.areaId && form.routerIds.length === 0) {
      showError('اختر منطقة أو راوتر/NAS واحداً على الأقل');
      return;
    }
    if (!editing && !form.password.trim()) {
      showError('كلمة المرور مطلوبة للمحصّل الجديد');
      return;
    }
    if (form.password.trim() && form.password.trim().length < 6) {
      showError('كلمة المرور يجب أن تكون 6 أحرف على الأقل');
      return;
    }
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        username: form.username.trim(),
        name: form.name.trim(),
        email: form.email.trim() || undefined,
        phone: form.phone.trim() || undefined,
        role: 'COLLECTOR',
        areaId: form.areaId || null,
        collectorRouterIds: form.routerIds,
      };
      if (form.password.trim()) payload.password = form.password.trim();

      if (editing) {
        await apiAdmin(`/api/admin/users/${editing.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        showSuccess('تم تحديث بيانات المحصّل بنجاح');
      } else {
        await apiAdmin('/api/admin/users', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        showSuccess('تم تسجيل المحصّل بنجاح');
      }
      setShowCreate(false);
      invalidate();
    } catch (err: any) {
      showError(err?.message || 'فشل حفظ بيانات المحصل');
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (c: Collector) => {
    try {
      await apiAdmin(`/api/admin/users/${c.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        // The update API clears email and phone when they are left out.
        body: JSON.stringify({ username: c.username, name: c.name, email: c.email, phone: c.phone, role: 'COLLECTOR', areaId: c.areaId, isActive: !c.isActive }),
      });
      showSuccess(c.isActive ? 'تم تعطيل المحصّل' : 'تم تفعيل المحصّل');
      invalidate();
    } catch {
      showError('فشل تغيير حالة المحصل');
    }
  };

  const remove = async (c: Collector) => {
    const ok = await showConfirm(`حذف حساب المحصل "${c.name}"? لا يمكن التراجع عن هذا الإجراء.`, 'حذف المحصل');
    if (!ok) return;
    try {
      await apiAdmin(`/api/admin/users/${c.id}`, { method: 'DELETE' });
      showSuccess('تم حذف المحصّل');
      invalidate();
    } catch (err: any) {
      showError(err?.message || 'فشل حذف المحصل');
    }
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-[1.375rem] sm:text-2xl font-bold text-foreground flex items-center gap-3 tracking-tight">
            <span aria-hidden className="ao-gradient-primary hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white shadow-sm sm:inline-flex"><Users className="h-5 w-5" /></span> إدارة المحصّلين
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground mt-1">
            حسابات المحصّلين الميدانيين مع المناطق والراوترات/NAS المسندة إليهم
          </p>
        </div>
        <div className="flex gap-2">
          <button onClick={invalidate} className="h-8 px-3 bg-muted hover:bg-muted/70 text-foreground text-xs font-medium rounded-md transition-colors flex items-center gap-1.5" aria-label="إعادة تحميل">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button onClick={openCreate} className="h-8 px-3 ao-gradient-primary hover:brightness-110 text-white text-xs font-medium rounded-xl transition-colors flex items-center gap-1.5">
            <Plus className="w-3.5 h-3.5" /> إضافة محصل
          </button>
        </div>
      </div>

      <LoginLinks portals={['collector']} title="روابط تسجيل دخول المحصّل" />

      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="ابحث بالاسم أو اسم المستخدم أو رقم الهاتف..."
          className="w-full pl-10 pr-3 py-2.5 bg-card border border-border rounded-xl text-sm text-foreground placeholder:text-muted-foreground"
        />
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-20">
          <Loader2 className="w-8 h-8 animate-spin text-primary" />
        </div>
      ) : filtered.length === 0 ? (
        <div className="text-center py-20 text-muted-foreground">
          <Users className="w-10 h-10 mx-auto mb-2 opacity-30" />
          <p className="text-sm">لا يوجد محصّلون مسجّلون</p>
        </div>
      ) : (
        <div className="overflow-auto bg-card border border-border rounded-2xl">
          <table className="ao-table w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left">
                <th className="px-4 py-3 font-semibold text-muted-foreground">الاسم</th>
                <th className="hidden md:table-cell px-4 py-3 font-semibold text-muted-foreground">جهة الاتصال</th>
                <th className="px-4 py-3 font-semibold text-muted-foreground">Area / Router</th>
                <th className="hidden md:table-cell px-4 py-3 font-semibold text-muted-foreground">آخر تسجيل دخول</th>
                <th className="px-4 py-3 font-semibold text-muted-foreground">الحالة</th>
                <th className="px-4 py-3 font-semibold text-muted-foreground">الإجراء</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((c) => (
                <tr key={c.id} className="border-b border-border/50">
                  <td className="px-4 py-3 font-medium text-foreground cursor-pointer hover:underline" onClick={() => openEdit(c)}>
                    {c.name}
                    <p className="text-xs text-muted-foreground font-normal">{c.username}</p>
                  </td>
                  <td className="hidden md:table-cell px-4 py-3 text-muted-foreground text-xs">
                    {c.phone && <p className="flex items-center gap-1"><Phone className="w-3 h-3" /> {c.phone}</p>}
                    {c.email && <p className="flex items-center gap-1 mt-0.5"><Mail className="w-3 h-3" /> {c.email}</p>}
                  </td>
                  <td className="px-4 py-3 text-xs">
                    {!c.areaName && c.routerNames.length === 0 && <span className="text-red-500">لم di-assign</span>}
                    {c.areaName && <span className="flex items-center gap-1 text-foreground"><MapPin className="w-3 h-3 shrink-0" /> {c.areaName}</span>}
                    {c.routerNames.length > 0 && (
                      <span className="flex items-center gap-1 text-foreground mt-0.5"><Router className="w-3 h-3 shrink-0" /> {c.routerNames.join(', ')}</span>
                    )}
                  </td>
                  <td className="hidden md:table-cell px-4 py-3 text-xs text-muted-foreground">
                    {c.lastLogin ? formatWIB(c.lastLogin, 'dd MMM yyyy HH:mm') : 'لم يسجل دخولًا بعد'}
                  </td>
                  <td className="px-4 py-3">
                    <button
                      onClick={() => toggleActive(c)}
                      className={`inline-flex px-2 py-0.5 rounded-full text-xs font-bold transition ${c.isActive ? 'bg-green-500/10 text-green-600 dark:text-green-400 hover:bg-green-500/20' : 'bg-red-500/10 text-red-600 dark:text-red-400 hover:bg-red-500/20'}`}
                    >
                      {c.isActive ? 'نشط' : 'غير نشط'}
                    </button>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1">
                      <button onClick={() => openEdit(c)} title="Edit" aria-label="Edit" className="inline-flex items-center gap-1 h-7 px-2 rounded-md text-xs font-medium text-foreground hover:bg-muted transition-colors">
                        <Pencil className="w-3.5 h-3.5" /> <span className="hidden sm:inline">Edit</span>
                      </button>
                      <button onClick={() => remove(c)} title="حذف" aria-label="حذف" className="inline-flex items-center gap-1 h-7 px-2 rounded-md text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-500/10 transition-colors">
                        <Trash2 className="w-3.5 h-3.5" /> <span className="hidden sm:inline">حذف</span>
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {showCreate && (
        <div className="fixed inset-0 bg-slate-950/45 dark:bg-black/60 flex items-center justify-center z-50 p-4" onClick={() => setShowCreate(false)}>
          <div className="bg-card rounded-2xl p-6 w-full max-w-md space-y-4 max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-foreground">{editing ? 'تعديل المحصل' : 'إضافة محصل'}</h2>
              <button onClick={() => setShowCreate(false)} aria-label="إغلاق"><X className="w-5 h-5 text-muted-foreground" /></button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="text-xs font-semibold text-muted-foreground mb-1 block">Username</label>
                <input
                  value={form.username}
                  onChange={(e) => setForm((f) => ({ ...f, username: e.target.value }))}
                  disabled={!!editing}
                  className="w-full px-3 py-2 bg-muted/50 border border-border rounded-lg text-sm text-foreground disabled:opacity-60"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-muted-foreground mb-1 block">الاسم</label>
                <input
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                  className="w-full px-3 py-2 bg-muted/50 border border-border rounded-lg text-sm text-foreground"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-muted-foreground mb-1 block">رقم الهاتف</label>
                <input
                  value={form.phone}
                  onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                  placeholder="+967 7XX XXX XXX"
                  className="w-full px-3 py-2 bg-muted/50 border border-border rounded-lg text-sm text-foreground"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-muted-foreground mb-1 block">البريد الإلكتروني (اختياري)</label>
                <input
                  value={form.email}
                  onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                  className="w-full px-3 py-2 bg-muted/50 border border-border rounded-lg text-sm text-foreground"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-muted-foreground mb-1 block">
                  Password {editing && <span className="text-muted-foreground">(اتركه فارغًا إذا لم ترغب بالتغيير)</span>}
                </label>
                <input
                  type="password"
                  value={form.password}
                  onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
                  className="w-full px-3 py-2 bg-muted/50 border border-border rounded-lg text-sm text-foreground"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-muted-foreground mb-1 block">المناطق المسندة</label>
                <select
                  value={form.areaId}
                  onChange={(e) => setForm((f) => ({ ...f, areaId: e.target.value }))}
                  className="w-full px-3 py-2 bg-muted/50 border border-border rounded-lg text-sm text-foreground"
                >
                  <option value="">جميع المناطق</option>
                  {areas.map((area) => (<option key={area.id} value={area.id}>{area.name}</option>))}
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold text-muted-foreground mb-1 block">الراوترات / NAS المسندة</label>
                <div className="max-h-40 overflow-y-auto rounded-lg border border-border bg-muted/30 divide-y divide-border/60">
                  {routers.length === 0 && <p className="px-3 py-2 text-xs text-muted-foreground">لا يوجد راوتر.</p>}
                  {routers.map((r) => (
                    <label key={r.id} className="flex items-center gap-2 px-3 py-2 text-sm text-foreground cursor-pointer hover:bg-muted/50">
                      <input
                        type="checkbox"
                        checked={form.routerIds.includes(r.id)}
                        onChange={(e) => setForm((f) => ({
                          ...f,
                          routerIds: e.target.checked ? [...f.routerIds, r.id] : f.routerIds.filter((id) => id !== r.id),
                        }))}
                        className="w-4 h-4"
                      />
                      {r.name}
                    </label>
                  ))}
                </div>
                <p className="text-[11px] text-muted-foreground mt-1 leading-relaxed">
                  يرى المحصّل فقط المشتركين المطابقين للمناطق والراوترات المحددة. بدون تحديد راوتر: جميع الراوترات في تلك المنطقة. بدون تحديد منطقة: جميع المناطق على الراوتر المحدد.
                </p>
              </div>
            </div>
            <div className="flex gap-2 pt-2">
              <button onClick={() => setShowCreate(false)} className="flex-1 px-3 py-2 bg-muted text-muted-foreground text-sm font-bold rounded-lg transition">
                إلغاء
              </button>
              <button disabled={saving} onClick={submit} className="flex-1 px-3 py-2 ao-gradient-primary hover:brightness-110 disabled:opacity-50 text-white text-sm font-bold rounded-xl transition">
                {saving ? 'جاري الحفظ...' : editing ? 'حفظ' : 'إضافة'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
