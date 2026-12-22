'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { LoginLinks } from '@/components/admin/LoginLinks';
import { useSession } from 'next-auth/react';
import { useToast } from '@/components/cyberpunk/CyberToast';
import { useTranslation } from '@/hooks/useTranslation';
import { usePermissions } from '@/hooks/usePermissions';
import { PERMISSIONS } from '@/lib/permissions';
import {
  SimpleModal,
  ModalHeader,
  ModalTitle,
  ModalBody,
  ModalFooter,
  ModalInput,
  ModalSelect,
  ModalLabel,
  ModalButton,
} from '@/components/cyberpunk';
import { formatWIB } from '@/lib/timezone';
import { apiAdmin } from '@/lib/api';
import { useApiQuery, useQueryClient, buildQueryKey } from '@/lib/api/hooks';
import { staffAccess } from './staff-access';
import { permissionGroup, permissionLabel } from './permission-labels';

interface User {
  id: string;
  username: string;
  email: string | null;
  phone: string | null;
  role: string;
  areaId?: string | null;
  createdAt: string;
  updatedAt: string;
  permissions: string[];
}

interface Area {
  id: string;
  name: string;
}

interface Permission {
  id: string;
  key: string;
  name: string;
  description: string;
  category: string;
}

const ROLES = [
  { value: 'SUPER_ADMIN', translationKey: 'superAdmin' },
  { value: 'FINANCE', translationKey: 'finance' },
  { value: 'CUSTOMER_SERVICE', translationKey: 'customerService' },
  { value: 'TECHNICIAN', translationKey: 'technician' },
  { value: 'MARKETING', translationKey: 'marketing' },
  { value: 'VIEWER', translationKey: 'viewer' },
  { value: 'COLLECTOR', translationKey: 'collector' },
];

export default function ManagementPage() {
  const { data: session } = useSession();
  const { hasPermission, isSuperAdmin, loading, cacheScope } = usePermissions();
  const operatorId = session?.user?.id;
  if (loading) return <p role="status">جارٍ التحقق من الصلاحيات…</p>;
  if (!isSuperAdmin || !operatorId || !cacheScope || !hasPermission(PERMISSIONS.USERS_VIEW)) {
    return <p role="alert">إدارة الموظفين متاحة للمدير العام فقط.</p>;
  }
  return <StaffDirectory key={cacheScope} operatorId={operatorId} cacheScope={cacheScope} hasPermission={hasPermission} />;
}

function StaffDirectory({ operatorId, cacheScope, hasPermission }: {
  operatorId: string;
  cacheScope: string;
  hasPermission: (key: string) => boolean;
}) {
  const { t } = useTranslation();
  const { addToast, confirm } = useToast();
  const queryClient = useQueryClient();
  // Invalidate pending confirmations and responses before the next account can act.
  const sessionRequest = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    const controller = new AbortController();
    sessionRequest.current = controller;
    return () => controller.abort();
  }, []);
  const [permissionSearch, setPermissionSearch] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [editingUser, setEditingUser] = useState<(User & { effective: string[] }) | null>(null);
  const [formData, setFormData] = useState({
    username: '',
    email: '',
    phone: '',
    password: '',
    role: 'CUSTOMER_SERVICE',
    areaId: '',
    permissions: null as string[] | null,
  });

  // ─── React Query: Users list ─────────────────────────────────────────────────
  const { data: usersData, isLoading: loading, isError: directoryFailed, refetch: reloadDirectory } = useApiQuery<{ users: User[] } | User[]>('/api/admin/users', { cacheScope, staleTime: 30000 });
  // Collectors have their own page (Kelola Kolektor, with area assignment);
  // this one is for office staff. Technician admin accounts made before
  // technicians moved to Kelola Teknisi stay listed so they can be managed.
  const users: User[] = (Array.isArray(usersData) ? usersData : (usersData?.users || [])).filter((u) => u.role !== 'COLLECTOR');

  // ─── React Query: Permissions (rarely change - 5min stale) ──────────────────
  const { data: permissionsData } = useApiQuery<{ success: boolean; permissions: Record<string, Permission[]> } | Permission[]>('/api/permissions', { cacheScope, staleTime: 5 * 60 * 1000 });
  // API returns grouped object: { category1: [...], category2: [...] }
  // Convert to flat array for state
  const permissions: Permission[] = (() => {
    if (!permissionsData) return [];
    if (!Array.isArray(permissionsData) && permissionsData.success && permissionsData.permissions) {
      return Object.values(permissionsData.permissions).flat() as Permission[];
    }
    if (Array.isArray(permissionsData)) return permissionsData;
    return [];
  })();

  // ─── React Query: Role templates (rarely change - 5min stale) ───────────────
  const { data: templatesData } = useApiQuery<{ success: boolean; templates: Record<string, string[]> }>('/api/permissions/role-templates', { enabled: showModal, cacheScope, staleTime: 5 * 60 * 1000 });
  const roleTemplates: Record<string, string[]> = (templatesData?.success && templatesData.templates) ? templatesData.templates : {};
  const access = staffAccess(formData, editingUser, roleTemplates);

  // Office staff can be assigned a branch independently of their role template.
  const { data: areasData } = useApiQuery<{ areas: Area[] } | Area[]>('/api/pppoe/areas', { enabled: showModal, cacheScope, staleTime: 5 * 60 * 1000 });
  const areas: Area[] = Array.isArray(areasData) ? areasData : (areasData?.areas || []);

  const invalidateUsers = () => {
    queryClient.invalidateQueries({ queryKey: buildQueryKey('/api/admin/users', undefined, cacheScope) });
  };

  const [syncingPerms, setSyncingPerms] = useState(false);
  const handleSyncPermissions = async () => {
    const signal = sessionRequest.current?.signal;
    if (!signal || signal.aborted) return;
    setSyncingPerms(true);
    try {
      const res = await apiAdmin<{ success: boolean; created: number; userLinks: number }>('/api/admin/permissions/sync', { method: 'POST', signal });
      if (signal.aborted) return;
      addToast({
        type: 'success',
        title: 'تمت مزامنة الصلاحيات',
        description: `تمت إضافة ${res.created} صلاحية جديدة و${res.userLinks} ارتباط مستخدم. سجل الخروج ثم الدخول مجددًا لعرض القائمة.`,
        duration: 5000,
      });
    } catch (e: unknown) {
      if (signal.aborted) return;
      addToast({ type: 'error', title: 'فشل', description: e instanceof Error ? e.message : 'تعذرت مزامنة الصلاحيات', duration: 4000 });
    } finally {
      if (!signal.aborted) setSyncingPerms(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const signal = sessionRequest.current?.signal;
    if (!signal || signal.aborted || !access.fields) return;

    try {
      const url = editingUser ? `/api/admin/users/${editingUser.id}` : '/api/admin/users';
      const method = editingUser ? 'PUT' : 'POST';

      const submitData = {
        ...formData,
        ...access.fields,
        email: formData.email.trim() || (editingUser ? null : undefined),
        password: editingUser && !formData.password ? undefined : formData.password,
      };

      await apiAdmin(url, {
        method, signal,
        body: JSON.stringify(submitData),
      });
      if (signal.aborted) return;

      addToast({ type: 'success', title: t('common.success'), description: editingUser ? t('management.userUpdated') : t('management.userCreated'), duration: 2000 });
      setShowModal(false);
      resetForm();
      invalidateUsers();
    } catch (e: unknown) {
      if (signal.aborted) return;
      addToast({ type: 'error', title: t('common.error'), description: (e instanceof Error ? e.message : String(e)) || t('management.failedSaveUser') });
    }
  };

  const editRequest = useRef(0);
  const handleEdit = async (user: User) => {
    const signal = sessionRequest.current?.signal;
    if (!signal || signal.aborted) return;
    const request = ++editRequest.current;

    try {
      const data = await apiAdmin<{ success: boolean; userId: string; subjectId?: string; permissions: string[] }>(`/api/admin/users/${user.id}/permissions`, { signal, cache: 'no-store' });
      if (signal.aborted || request !== editRequest.current) return;
      if (data.success !== true || data.userId !== operatorId ||
          (data.subjectId ?? data.userId) !== user.id || !Array.isArray(data.permissions) ||
          !data.permissions.every(key => typeof key === 'string' && key.trim())) throw new Error();
      setPermissionSearch('');
      setEditingUser({ ...user, effective: data.permissions });

      setFormData({
        username: user.username,
        email: user.email ?? '',
        phone: user.phone || '',
        password: '',
        role: user.role,
        areaId: user.areaId || '',
        permissions: null,
      });
    } catch {
      if (!signal.aborted && request === editRequest.current) {
        addToast({ type: 'error', title: t('common.error'), description: 'تعذّر تحميل صلاحيات الحساب. أعد فتحه للمحاولة مجددًا.' });
      }
      return;
    }

    setShowModal(true);
  };

  const handleDelete = async (user: User) => {
    const signal = sessionRequest.current?.signal;
    if (!signal || signal.aborted) return;
    if (await confirm({
      title: t('management.deleteConfirm'),
      message: t('management.deleteMessage').replace('{username}', user.username),
      confirmText: t('common.delete'),
      cancelText: t('common.cancel'),
      variant: 'danger',
    })) {
      if (signal.aborted) return;
      try {
        await apiAdmin(`/api/admin/users/${user.id}`, {
          method: 'DELETE', signal,
        });
        if (signal.aborted) return;

        addToast({ type: 'success', title: t('common.success'), description: t('management.userDeleted'), duration: 2000 });
        invalidateUsers();
      } catch (e: unknown) {
        if (signal.aborted) return;
        addToast({ type: 'error', title: t('common.error'), description: (e instanceof Error ? e.message : String(e)) || t('management.failedSaveUser') });
      }
    }
  };

  const resetForm = () => {
    ++editRequest.current;
    setPermissionSearch('');
    setFormData({
      username: '',
      email: '',
      phone: '',
      password: '',
      role: 'CUSTOMER_SERVICE',
      areaId: '',
      permissions: null,
    });
    setEditingUser(null);
  };

  const handleRoleChange = (role: string) => {
    setFormData({ ...formData, role, permissions: null });
  };

  const openCreateModal = () => {
    resetForm();
    setShowModal(true);
  };

  const togglePermission = (permId: string) => {
    const selected = access.selected;
    if (!selected || access.global) return;
    setFormData({
      ...formData,
      permissions: selected.includes(permId)
        ? selected.filter(p => p !== permId)
        : [...selected, permId],
    });
  };

  const filter = permissionSearch.trim().toLowerCase();
  const permissionsByCategory = permissions.reduce((groups, perm) => {
    const label = permissionLabel(perm.key, perm.name);
    const group = permissionGroup(perm.category, perm.key);
    if (!filter || [label, group, perm.key, perm.name].some(value => value?.toLowerCase().includes(filter))) {
      (groups[group] ??= []).push({ ...perm, name: label });
    }
    return groups;
  }, {} as Record<string, Permission[]>);

  const getRoleBadgeColor = (role: string) => {
    switch (role) {
      case 'SUPER_ADMIN':
        return 'bg-destructive/10 text-destructive';
      case 'FINANCE':
        return 'bg-success/10 text-success';
      case 'CUSTOMER_SERVICE':
        return 'bg-info/10 text-info';
      case 'TECHNICIAN':
        return 'bg-primary/10 text-primary';
      case 'MARKETING':
        return 'bg-warning/10 text-warning';
      case 'VIEWER':
        return 'bg-muted text-muted-foreground';
      case 'COLLECTOR':
        return 'bg-orange-500/10 text-orange-600 dark:text-orange-400';
      default:
        return 'bg-muted text-muted-foreground';
    }
  };

  const getRoleLabel = (role: string) => {
    const roleConfig = ROLES.find((item) => item.value === role);
    return roleConfig ? t(`management.${roleConfig.translationKey}`) : role.replace('_', ' ');
  };

  const permissionNames = new Map(permissions.map(item => [item.key, item.name]));
  const getPermissionLabel = (key: string) => permissionLabel(key, permissionNames.get(key));

  if (directoryFailed) {
    return <div role="alert" className="ao-card p-4">
      تعذّر تحميل قائمة المستخدمين.
      <button className="ms-2 underline" onClick={() => void reloadDirectory()}>إعادة المحاولة</button>
    </div>;
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="flex flex-col items-center gap-2 relative z-10">
          <div className="w-12 h-12 border border-brand-500 dark:border-brand-500 border-t-transparent rounded-full animate-spin dark:drop-" />
          <span className="text-xs text-muted-foreground">{t('common.loading')}</span>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-background relative">
      <div className="max-w-7xl mx-auto relative z-10 space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-[1.375rem] sm:text-2xl font-bold text-foreground tracking-tight">{t('management.title')}</h1>
            <p className="text-xs sm:text-sm text-muted-foreground mt-1">{t('management.subtitle')}</p>
          </div>
          <button
            onClick={handleSyncPermissions}
            disabled={syncingPerms}
            className="h-8 px-3 border border-border hover:bg-muted text-foreground text-xs font-medium rounded-xl transition-colors disabled:opacity-60 self-start sm:self-auto"
          >
            {syncingPerms ? 'جاري المزامنة...' : 'مزامنة صلاحيات القوائم الجديدة'}
          </button>
          {hasPermission(PERMISSIONS.USERS_CREATE) && (
            <button
              onClick={openCreateModal}
              className="h-8 px-3 ao-gradient-primary hover:brightness-110 text-white text-xs font-medium rounded-xl transition-colors flex items-center gap-1.5 self-start sm:self-auto"
            >
              <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
              </svg>
              {t('management.addUser')}
            </button>
          )}
        </div>

        <p className="text-xs text-muted-foreground">
          هذه الصفحة لموظفي المكتب. يتم إدارة الفنيين الميدانيين من{' '}
          <Link href="/admin/technicians" className="font-medium text-primary hover:underline">الفنيين</Link>، والمحصّلين من{' '}
          <Link href="/admin/collectors" className="font-medium text-primary hover:underline">المحصّلين</Link>.
        </p>

        <LoginLinks pairApps={hasPermission(PERMISSIONS.SETTINGS_VIEW)} portals={['admin', 'technician', 'collector', 'agent', 'customer']} title="روابط تسجيل الدخول لكل بوابة" />

        {/* Stats */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3">
          <div className="ao-card p-2.5 sm:p-3">
            <div className="flex items-center gap-2">
              <div className="p-1.5 bg-primary/10 rounded">
                <svg className="w-3.5 h-3.5 text-primary" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197m13.5-9a2.5 2.5 0 11-5 0 2.5 2.5 0 015 0z" />
                </svg>
              </div>
              <div className="min-w-0">
                <p className="text-lg font-bold text-foreground">{users.length}</p>
                <p className="text-[11px] sm:text-[11px] text-muted-foreground truncate">{t('management.totalUsers')}</p>
              </div>
            </div>
          </div>
          <div className="ao-card p-2.5 sm:p-3">
            <div className="flex items-center gap-2">
              <div className="p-1.5 bg-destructive/10 rounded">
                <svg className="w-3.5 h-3.5 text-destructive" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
                </svg>
              </div>
              <div className="min-w-0">
                <p className="text-lg font-bold text-foreground">
                  {users.filter(u => u.role === 'SUPER_ADMIN').length}
                </p>
                <p className="text-[11px] sm:text-[11px] text-muted-foreground truncate">{t('management.superAdmin')}</p>
              </div>
            </div>
          </div>
          <div className="ao-card p-2.5 sm:p-3">
            <div className="flex items-center gap-2">
              <div className="p-1.5 bg-info/10 rounded">
                <svg className="w-3.5 h-3.5 text-info" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                </svg>
              </div>
              <div className="min-w-0">
                <p className="text-lg font-bold text-foreground">
                  {users.filter(u => u.role === 'CUSTOMER_SERVICE').length}
                </p>
                <p className="text-[11px] sm:text-[11px] text-muted-foreground truncate">{t('management.customerService')}</p>
              </div>
            </div>
          </div>
          <div className="ao-card p-2.5 sm:p-3">
            <div className="flex items-center gap-2">
              <div className="p-1.5 bg-primary/10 rounded">
                <svg className="w-3.5 h-3.5 text-primary" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                </svg>
              </div>
              <div className="min-w-0">
                <p className="text-lg font-bold text-foreground">
                  {users.filter(u => u.role === 'FINANCE').length}
                </p>
                <p className="text-[11px] sm:text-[11px] text-muted-foreground truncate">{t('management.finance')}</p>
              </div>
            </div>
          </div>
        </div>

        {/* Users Table */}
        <div className="ao-card overflow-hidden">
          {/* Mobile Card View */}
          <div className="block sm:hidden divide-y divide-border">
            {users.length === 0 ? (
              <div className="px-3 py-8 text-center text-xs text-muted-foreground">
                {t('management.noUsersFound')}
              </div>
            ) : (
              users.map((user) => (
                <div key={user.id} className="p-3 space-y-2 active:bg-muted transition-colors">
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="w-7 h-7 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0">
                        <span className="text-[11px] font-semibold text-primary">
                          {user.username.charAt(0)}
                        </span>
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-foreground truncate">{user.username}</p>
                        {user.email && <p className="text-[11px] text-muted-foreground truncate">{user.email}</p>}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 flex-shrink-0">
                      {hasPermission(PERMISSIONS.USERS_EDIT) && (
                        <button
                          onClick={() => handleEdit(user)}
                          className="p-1.5 text-primary hover:bg-primary/10 rounded transition-colors"
                          title={t('management.editTooltip')}
                        >
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                          </svg>
                        </button>
                      )}
                      {hasPermission(PERMISSIONS.USERS_DELETE) && user.role !== 'SUPER_ADMIN' && (
                        <button
                          onClick={() => handleDelete(user)}
                          className="p-1.5 text-destructive hover:bg-destructive/10 rounded transition-colors"
                          title={t('management.deleteTooltip')}
                        >
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                          </svg>
                        </button>
                      )}
                    </div>
                  </div>
                  {user.phone && (
                    <p className="text-[11px] text-muted-foreground font-mono">{user.phone}</p>
                  )}
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className={`inline-flex px-1.5 py-0.5 text-[11px] font-medium rounded ${getRoleBadgeColor(user.role)}`}>
                      {user.role.replace('_', ' ')}
                    </span>
                    {user.permissions && user.permissions.length > 0 && (
                      <span className="text-[11px] text-muted-foreground">
                        {user.permissions.length} {t('management.permissions').toLowerCase()}
                      </span>
                    )}
                    <span className="text-[11px] text-muted-foreground ml-auto">
                      {formatWIB(user.createdAt, 'dd MMM yyyy')}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Desktop Table */}
          <div className="overflow-x-auto hidden sm:block">
            <table className="ao-table w-full">
              <thead>
                <tr className="border-b border-border bg-muted">
                  <th className="px-3 py-2 text-left text-[11px] font-semibold text-muted-foreground">{t('management.username')}</th>
                  <th className="px-3 py-2 text-left text-[11px] font-semibold text-muted-foreground">{t('management.email')}</th>
                  <th className="px-3 py-2 text-left text-[11px] font-semibold text-muted-foreground hidden md:table-cell">{t('management.phoneNumber')}</th>
                  <th className="px-3 py-2 text-left text-[11px] font-semibold text-muted-foreground">{t('management.role')}</th>
                  <th className="px-3 py-2 text-left text-[11px] font-semibold text-muted-foreground hidden md:table-cell">{t('management.permissions')}</th>
                  <th className="px-3 py-2 text-left text-[11px] font-semibold text-muted-foreground hidden lg:table-cell">{t('management.createdAt')}</th>
                  <th className="px-3 py-2 text-center text-[11px] font-semibold text-muted-foreground">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {users.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-3 py-8 text-center text-xs text-muted-foreground">
                      {t('management.noUsersFound')}
                    </td>
                  </tr>
                ) : (
                  users.map((user) => (
                    <tr key={user.id} className="hover:bg-muted transition-colors">
                      <td className="px-3 py-1.5">
                        <div className="flex items-center gap-2">
                          <div className="w-6 h-6 rounded-full bg-primary/10 flex items-center justify-center">
                            <span className="text-[11px] font-semibold text-primary">
                              {user.username.charAt(0)}
                            </span>
                          </div>
                          <p className="text-xs font-medium text-foreground">{user.username}</p>
                        </div>
                      </td>
                      <td className="px-3 py-1.5">
                        <span className="text-xs text-muted-foreground">{user.email || '—'}</span>
                      </td>
                      <td className="px-3 py-1.5 hidden md:table-cell">
                        <span className="text-xs text-muted-foreground font-mono">{user.phone || '-'}</span>
                      </td>
                      <td className="px-3 py-1.5">
                        <span className={`inline-flex px-1.5 py-0.5 text-[11px] font-medium rounded ${getRoleBadgeColor(user.role)}`}>
                          {getRoleLabel(user.role)}
                        </span>
                      </td>
                      <td className="px-3 py-1.5 hidden md:table-cell">
                        <div className="flex flex-wrap gap-0.5 max-w-xs">
                          {user.permissions && user.permissions.length > 0 ? (
                            <>
                              {user.permissions.slice(0, 3).map((perm) => (
                                <span
                                  key={perm}
                                  className="inline-flex px-1 py-0.5 text-[11px] font-medium bg-muted text-muted-foreground rounded"
                                  title={getPermissionLabel(perm)}
                                >
                                  {getPermissionLabel(perm)}
                                </span>
                              ))}
                              {user.permissions.length > 3 && (
                                <span className="inline-flex px-1 py-0.5 text-[11px] font-medium bg-primary/10 text-primary rounded">
                                  +{user.permissions.length - 3}
                                </span>
                              )}
                            </>
                          ) : (
                            <span className="text-[11px] text-muted-foreground">-</span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-1.5 hidden lg:table-cell">
                        <span className="text-[11px] text-muted-foreground">
                          {formatWIB(user.createdAt, 'dd MMM yyyy')}
                        </span>
                      </td>
                      <td className="px-3 py-1.5">
                        <div className="flex items-center justify-center gap-1">
                          {hasPermission(PERMISSIONS.USERS_EDIT) && (
                            <button
                              onClick={() => handleEdit(user)}
                              className="p-1 text-primary hover:bg-primary/10 rounded transition-colors"
                              title={t('management.editTooltip')}
                            >
                              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                              </svg>
                            </button>
                          )}
                          {hasPermission(PERMISSIONS.USERS_DELETE) && user.role !== 'SUPER_ADMIN' && (
                            <button
                              onClick={() => handleDelete(user)}
                              className="p-1 text-destructive hover:bg-destructive/10 rounded transition-colors"
                              title={t('management.deleteTooltip')}
                            >
                              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                              </svg>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Modal */}
        <SimpleModal isOpen={showModal} onClose={() => { setShowModal(false); resetForm(); }} size="lg">
          <ModalHeader>
            <ModalTitle>{editingUser ? t('management.editUser') : t('management.addNewUser')}</ModalTitle>
          </ModalHeader>
          <form onSubmit={handleSubmit}>
            <ModalBody className="space-y-4">
              <div>
                <ModalLabel required>{t('management.username')}</ModalLabel>
                <ModalInput type="text" value={formData.username} onChange={(e) => setFormData({ ...formData, username: e.target.value })} required />
              </div>
              <div>
                <ModalLabel>{t('management.email')} ({t('common.optional')})</ModalLabel>
                <ModalInput type="email" dir="ltr" aria-label={t('management.email')} value={formData.email} onChange={(e) => setFormData({ ...formData, email: e.target.value })} />
              </div>
              <div>
                <ModalLabel>{t('management.phoneWhatsapp')} <span className="text-muted-foreground text-[11px]">({t('management.phoneWhatsappHint')})</span></ModalLabel>
                <ModalInput type="tel" placeholder={t('management.phoneWhatsappPlaceholder')} value={formData.phone} onChange={(e) => setFormData({ ...formData, phone: e.target.value })} />
              </div>
              <div>
                <ModalLabel required={!editingUser}>{t('management.password')} {editingUser && <span className="text-muted-foreground">({t('management.passwordHint')})</span>}</ModalLabel>
                <ModalInput type="password" value={formData.password} onChange={(e) => setFormData({ ...formData, password: e.target.value })} {...(!editingUser && { required: true })} />
              </div>
              <div>
                <ModalLabel required>{t('management.role')}</ModalLabel>
                <ModalSelect value={formData.role} onChange={(e) => handleRoleChange(e.target.value)}>
                  {ROLES.filter((role) =>
                    role.value !== 'COLLECTOR' &&
                    // Only an existing technician account keeps this role; new ones go in Kelola Teknisi.
                    (role.value !== 'TECHNICIAN' || editingUser?.role === 'TECHNICIAN')
                  ).map((role) => (<option key={role.value} value={role.value} className="dark:bg-card">{t(`management.${role.translationKey}`)}</option>))}
                </ModalSelect>
                <p className="text-[11px] text-muted-foreground mt-1">{t('management.roleAutoLoad')}</p>
              </div>
              {!access.global && (
                <div>
                  <ModalLabel>{t('management.assignedArea')}</ModalLabel>
                  <ModalSelect aria-label={t('management.assignedArea')} value={formData.areaId} onChange={(e) => setFormData({ ...formData, areaId: e.target.value })}>
                    <option value="" className="dark:bg-card">دون منطقة مخصّصة</option>
                    {formData.areaId && !areas.some(area => area.id === formData.areaId) && (
                      <option disabled value={formData.areaId}>المنطقة الحالية غير متاحة في القائمة</option>
                    )}
                    {areas.map((area) => (<option key={area.id} value={area.id} className="dark:bg-card">{area.name}</option>))}
                  </ModalSelect>
                  <p className="text-[11px] text-muted-foreground mt-1">إذا لم تُعيّن منطقة أو راوتر فلن تظهر بيانات المشتركين. عند تعيينهما معًا يظهر فقط مشتركو المنطقة على الراوترات المعيّنة.</p>
                </div>
              )}
              {access.global ? <p className="text-xs">للمدير العام جميع الصلاحيات في كل المناطق.</p> : <div>
                <ModalLabel>{t('management.permissions')}</ModalLabel>
                <p className="text-xs mb-2">{access.custom ? 'صلاحيات مخصّصة لهذا الحساب' : 'تُطبّق صلاحيات الدور تلقائيًا.'}</p>
                {!access.fields && <p role="alert" className="text-xs text-destructive">حدّد صلاحية واحدة على الأقل قبل الحفظ.</p>}
                {!access.selected ? <p role="status">معاينة الصلاحيات غير متاحة. سيطبّق الخادم قالب الدور المحدّد عند الحفظ.</p> :
                <div dir="rtl" className="space-y-2">
                  <div className="flex items-center gap-2">
                    <input type="search" aria-label="البحث في الصلاحيات" placeholder="ابحث عن صلاحية أو مجموعة"
                      className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
                      value={permissionSearch} onChange={e => setPermissionSearch(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }} />
                    <span className="text-xs text-muted-foreground" aria-live="polite">المحدّد {access.selected.length}</span>
                  </div>
                  <div className="max-h-64 overflow-y-auto rounded-xl border border-border bg-card p-3 space-y-4">
                    {Object.entries(permissionsByCategory).map(([category, perms]) => (
                      <fieldset key={category} className="min-w-0">
                        <legend className="mb-1.5 text-sm font-semibold text-foreground">{category}</legend>
                        <div className="grid gap-1.5 sm:grid-cols-2">
                          {perms.map(perm => {
                            const checked = access.selected.includes(perm.key);
                            return (
                              <label key={perm.id} className={`flex cursor-pointer items-center gap-2 rounded-lg border p-2 text-xs text-foreground focus-within:ring-2 focus-within:ring-primary ${checked ? 'border-primary bg-muted' : 'border-transparent hover:bg-muted'}`}>
                                <input type="checkbox" checked={checked} onChange={() => togglePermission(perm.key)} className="size-4 shrink-0 accent-brand-500" />
                                <span>{perm.name}</span>
                              </label>
                            );
                          })}
                        </div>
                      </fieldset>
                    ))}
                    {!Object.keys(permissionsByCategory).length && <p role="status" className="py-3 text-center text-xs text-muted-foreground">
                      {permissions.length ? 'لا توجد صلاحيات تطابق البحث.' : t('management.noPermissions')}
                    </p>}
                  </div>
                </div>}
              </div>}
            </ModalBody>
            <ModalFooter>
              <ModalButton type="button" variant="secondary" onClick={() => { setShowModal(false); resetForm(); }}>{t('common.cancel')}</ModalButton>
              <ModalButton type="submit" disabled={!access.fields} variant="primary">{editingUser ? t('management.saveChanges') : t('management.addUser')}</ModalButton>
            </ModalFooter>
          </form>
        </SimpleModal>
      </div>
    </div>
  );
}
