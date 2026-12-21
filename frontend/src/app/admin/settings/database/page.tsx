'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import {
  Database,
  Download,
  Upload,
  RefreshCw,
  Trash2,
  Activity,
  Clock,
  CheckCircle,
  AlertCircle,
  Shield,
  Loader2,
  CheckSquare,
  Square,
} from 'lucide-react';
import { showSuccess, showError, showConfirm } from '@/lib/sweetalert';
import { usePermissions } from '@/hooks/usePermissions';
import { PERMISSIONS } from '@/lib/permissions';
import { formatWIB } from '@/lib/timezone';
import { useTranslation } from '@/hooks/useTranslation';
import { apiAdmin } from '@/lib/api';
import { useApiQuery, useQueryClient, buildQueryKey } from '@/lib/api/hooks';

interface BackupHistory {
  id: string;
  filename: string;
  filesize: number;
  type: 'auto' | 'manual';
  status: 'success' | 'failed';
  method: string;
  createdAt: string;
  error?: string;
}

interface DatabaseHealth {
  status: 'healthy' | 'warning' | 'error';
  size: string;
  tables: number;
  connections: string;
  lastBackup: string | null;
  uptime: string;
}



export default function DatabaseSettingsPage() {
  const { hasPermission, loading: permLoading } = usePermissions();
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const canView = hasPermission('settings.view');
  const { data: historyData, isLoading: loading } = useApiQuery<{ success: boolean; history: BackupHistory[] }>('/api/backup/history', { staleTime: 30000, enabled: canView });
  const { data: healthData } = useApiQuery<{ success: boolean; health: DatabaseHealth }>('/api/backup/health', { staleTime: 30000, enabled: canView });
  const [backing, setBacking] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [backupHistory, setBackupHistory] = useState<BackupHistory[]>([]);
  const [dbHealth, setDbHealth] = useState<DatabaseHealth | null>(null);
  const [verification, setVerification] = useState<{sha256: string; schema: string; counts: { subscribers: number; invoices: number; payments: number }} | null>(null);
  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkDeleting, setBulkDeleting] = useState(false);

  useEffect(() => {
    if (historyData?.success) {
      setBackupHistory(historyData.history);
    }
  }, [historyData]);

  useEffect(() => {
    if (healthData?.success) {
      setDbHealth(healthData.health);
    }
  }, [healthData]);

  const loadData = () => {
    queryClient.invalidateQueries({ queryKey: buildQueryKey('/api/backup/history') });
    queryClient.invalidateQueries({ queryKey: buildQueryKey('/api/backup/health') });
  };

  const handleBackupNow = async () => {
    const confirmed = await showConfirm(t('settings.createBackupConfirm'));
    if (!confirmed) return;

    setBacking(true);
    try {
      const data = await apiAdmin<{ success: boolean; downloadUrl?: string; filename?: string; error?: string }>('/api/backup/create', { method: 'POST' });

      if (data.success) {
        await showSuccess(t('settings.backupCreated'));
        loadData();

        // Download file
        if (data.downloadUrl) {
          const link = document.createElement('a');
          link.href = data.downloadUrl;
          link.download = data.filename || '';
          link.click();
        }
      } else {
        await showError(data.error || t('settings.backupFailed'));
      }
    } catch (error: unknown) {
      await showError(t('settings.createBackupFailed') + ': ' + (error instanceof Error ? error.message : String(error)));
    } finally {
      setBacking(false);
    }
  };

  const handleRestore = async () => {
    if (!restoreFile) {
      await showError(t('settings.selectBackupFileFirst'));
      return;
    }

    if (!await showConfirm('هل تريد اختبار ملف النسخة في قاعدة مؤقتة معزولة؟ ستبقى بيانات الخادم كما هي.')) return;
    setVerification(null);
    setRestoring(true);
    try {
      const formData = new FormData();
      formData.append('preview', restoreFile);
      const data = await apiAdmin<NonNullable<typeof verification> & {verified: boolean; applied: boolean}>('/api/backup/restore', {
        method: 'POST',
        body: formData,
      });
      if (!data.verified || data.applied !== false) throw new Error('تعذّر إثبات نتيجة التحقق.');
      setVerification(data);
    } catch (error: unknown) {
      await showError(error instanceof Error ? error.message : 'تعذّر فحص النسخة.');
    } finally {
      setRestoring(false);
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedIds.size === backupHistory.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(backupHistory.map(b => b.id)));
    }
  };

  const handleBulkDelete = async () => {
    if (selectedIds.size === 0) return;
    const confirmed = await showConfirm(
      `حذف النسخ الاحتياطية المحددة (${selectedIds.size})؟ لا يمكن التراجع عن هذا الإجراء.`
    );
    if (!confirmed) return;

    setBulkDeleting(true);
    let successCount = 0;
    let failCount = 0;
    for (const id of selectedIds) {
      try {
        const data = await apiAdmin<{ success: boolean }>(`/api/backup/delete/${id}`, { method: 'DELETE' });
        if (data.success) successCount++; else failCount++;
      } catch {
        failCount++;
      }
    }
    setBulkDeleting(false);
    setSelectedIds(new Set());
    if (failCount === 0) {
      await showSuccess(`تم حذف ${successCount} نسخة احتياطية.`);
    } else {
      await showError(`نجح حذف ${successCount} وفشل حذف ${failCount}.`);
    }
    loadData();
  };

  const handleDeleteBackup = async (id: string, filename: string) => {
    const confirmed = await showConfirm(`${t('settings.deleteBackupConfirm')}: ${filename}?`);
    if (!confirmed) return;

    try {
      const data = await apiAdmin<{ success: boolean; error?: string }>(`/api/backup/delete/${id}`, { method: 'DELETE' });

      if (data.success) {
        await showSuccess(t('settings.backupDeleted'));
        loadData();
      } else {
        await showError(data.error || t('settings.deleteFailed'));
      }
    } catch (error: unknown) {
      await showError(t('settings.deleteBackupFailed') + ': ' + (error instanceof Error ? error.message : String(error)));
    }
  };

  const formatFileSize = (bytes: number) => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return Math.round(bytes / Math.pow(k, i) * 100) / 100 + ' ' + sizes[i];
  };

  // Permission check
  const canEdit = hasPermission(PERMISSIONS.SETTINGS_EDIT);

  if (!permLoading && !canView) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh]">
        <div className="relative z-10 text-center">
          <Shield className="w-16 h-16 text-red-600 dark:text-red-400 mx-auto mb-4" />
          <h2 className="text-xl sm:text-2xl font-bold text-foreground mb-2">
            الوصول مرفوض
          </h2>
          <p className="text-muted-foreground">
            ليس لديك صلاحية عرض إعدادات قاعدة البيانات.
          </p>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <Loader2 className="w-12 h-12 animate-spin text-brand-500 dark:text-brand-500 dark:drop- relative z-10" />
      </div>
    );
  }

  return (
    <div className="bg-background relative">
      <div className="relative z-10 space-y-6">
        {/* Header */}
      <div>
        <h1 className="text-[1.375rem] sm:text-2xl font-bold text-foreground tracking-tight flex items-center gap-3">
          <span aria-hidden className="ao-gradient-primary hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white shadow-sm sm:inline-flex"><Database className="h-5 w-5" /></span>
          إدارة قاعدة البيانات
        </h1>
        <p className="text-xs sm:text-sm text-muted-foreground mt-1">
          النسخ الاحتياطي واختبار الاستعادة ومراقبة حالة القاعدة
        </p>
      </div>

      {/* سلامة قاعدة البيانات Status */}
      {dbHealth && (
        <div className="ao-card p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-semibold text-foreground flex items-center gap-2">
              <Activity className="w-5 h-5" />
              سلامة قاعدة البيانات
            </h2>
            <div className="flex items-center gap-2">
              {dbHealth.status === 'healthy' && (
                <span className="flex items-center gap-1 text-success dark:text-success">
                  <CheckCircle className="w-5 h-5" />
                  سليمة
                </span>
              )}
              {dbHealth.status === 'warning' && (
                <span className="flex items-center gap-1 text-warning dark:text-warning">
                  <AlertCircle className="w-5 h-5" />
                  تحذير
                </span>
              )}
              {dbHealth.status === 'error' && (
                <span className="flex items-center gap-1 text-destructive dark:text-destructive">
                  <AlertCircle className="w-5 h-5" />
                  خطأ
                </span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
            <div className="space-y-1">
              <p className="text-xs text-muted-foreground">{t('settings.databaseSize')}</p>
              <p className="text-lg font-semibold text-foreground">{dbHealth.size}</p>
            </div>
            <div className="space-y-1">
              <p className="text-xs text-muted-foreground">{t('settings.tablesLabel')}</p>
              <p className="text-lg font-semibold text-foreground">{dbHealth.tables}</p>
            </div>
            <div className="space-y-1">
              <p className="text-xs text-muted-foreground">{t('settings.connectionsLabel')}</p>
              <p className="text-lg font-semibold text-foreground">{dbHealth.connections}</p>
            </div>
            <div className="space-y-1">
              <p className="text-xs text-muted-foreground">{t('settings.lastBackup')}</p>
              <p className="text-lg font-semibold text-foreground">
                {dbHealth.lastBackup ? formatWIB(dbHealth.lastBackup, 'dd/MM HH:mm') : 'لم تُنشأ بعد'}
              </p>
            </div>
            <div className="space-y-1">
              <p className="text-xs text-muted-foreground">{t('settings.uptimeLabel')}</p>
              <p className="text-lg font-semibold text-foreground">{dbHealth.uptime}</p>
            </div>
            <div>
              <button
                onClick={loadData}
                className="w-full px-3 py-2 text-sm border border-border rounded-lg hover:bg-muted transition flex items-center justify-center gap-2 text-muted-foreground"
              >
                <RefreshCw className="w-4 h-4" />
                تحديث
              </button>
            </div>
          </div>
        </div>
      )}

      <section className="ao-card p-5 space-y-2" aria-label="تحديث النظام المستقل">
        <h2 className="font-semibold flex items-center gap-2"><RefreshCw className="w-5 h-5"/> تحديث النظام</h2>
        <p className="text-sm text-muted-foreground">تحديث برنامج حضرموت راديوس مستقل عن استعادة قاعدة البيانات. ملفات SQL وSQL.GZ مخصصة للنسخ الاحتياطية فقط.</p>
        <p className="text-sm text-muted-foreground">رفع حزمة إصدار من الجهاز لم يُفعّل بعد. استخدم لوحة التحديث للتحقق من الإصدار المعتمد وحالة جاهزية الخادم.</p>
        <Link href="/admin/system" className="inline-flex rounded-xl border border-primary/30 px-4 py-2 text-sm font-semibold text-primary hover:bg-primary/5">فتح لوحة تحديث النظام</Link>
      </section>

      {/* Backup & Restore */}
      <div className="space-y-6">
          {/* Manual Backup/Restore */}
          <div className="grid md:grid-cols-2 gap-6">
            {/* Backup Card */}
            <div className="ao-card p-6">
              <h3 className="text-lg font-semibold text-foreground mb-4 flex items-center gap-2">
                <Download className="w-5 h-5" />
                إنشاء نسخة احتياطية
              </h3>
              <p className="text-sm text-muted-foreground mb-4">
                تنزيل نسخة احتياطية كاملة من قاعدة البيانات بصيغة SQL
              </p>
              <button
                onClick={handleBackupNow}
                disabled={backing || !canEdit}
                className="w-full px-4 py-3 ao-gradient-primary hover:brightness-110 text-white disabled:opacity-50 rounded-xl transition flex items-center justify-center gap-2 font-medium"
              >
                {backing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    جارٍ إنشاء النسخة الاحتياطية…
                  </>
                ) : (
                  <>
                    <Download className="w-4 h-4" />
                    نسخ احتياطي الآن
                  </>
                )}
              </button>
            </div>

            {/* Restore Card */}
            <div className="ao-card p-6">
              <h3 className="text-lg font-semibold text-foreground mb-4 flex items-center gap-2">
                <Upload className="w-5 h-5" />
                اختبار الاستعادة المعزول
              </h3>
              <p className="text-sm text-muted-foreground mb-4">
                اختر نسخة SQL أو GZ أو ENC لاستيرادها في قاعدة مؤقتة وفحصها. تبقى قاعدة التشغيل دون تغيير. يتطلب التحويل الفعلي نافذة صيانة ومراجعة المدفوعات اللاحقة.
              </p>
              <input
                type="file"
                accept=".sql,.gz,.sql.gz,.enc"
                onChange={(e) => { setVerification(null); setRestoreFile(e.target.files?.[0] || null) }}
                className="block w-full text-sm mb-3 file:me-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-sm file:font-semibold file:bg-primary/10 file:text-primary hover:file:bg-primary/20 dark:file:bg-gray-700 dark:file:text-violet-200"
                disabled={!canEdit || restoring}
              />
              {restoreFile && (
                <p className="text-xs text-muted-foreground mb-3">
                  الملف المحدد: <span className="font-medium text-foreground">{restoreFile.name}</span> ({(restoreFile.size / 1024 / 1024).toFixed(2)} MB)
                </p>
              )}
              <button
                onClick={handleRestore}
                disabled={!restoreFile || restoring || !canEdit}
                className="w-full px-4 py-3 bg-primary hover:bg-primary/90 text-primary-foreground disabled:opacity-50 rounded-lg transition flex items-center justify-center gap-2 font-medium"
              >
                {restoring ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    جارٍ التحقق والاستيراد المعزول…
                  </>
                ) : (
                  <>
                    <Upload className="w-4 h-4" />
                    اختبار الاستعادة المعزول
                  </>
                )}
              </button>
              {verification && (
                <div role="status" className="mt-3 space-y-2 rounded-md bg-muted p-3 text-sm">
                  <p>نجح الاستيراد المعزول وتطابق المخطط. لم تُستبدل بيانات التشغيل.</p>
                  <p>المشتركون {verification.counts.subscribers} · الفواتير {verification.counts.invoices} · الدفعات {verification.counts.payments}</p>
                  <p>احتفظ بالبصمتين للمراجعة قبل الاستعادة خلال الصيانة.</p>
                  <code dir="ltr" className="block break-all">SQL SHA-256 {verification.sha256}</code>
                  <code dir="ltr" className="block break-all">Schema SHA-256 {verification.schema}</code>
                </div>
              )}
            </div>
          </div>

          {/* Backup History */}
          <div className="ao-card">
            <div className="p-4 sm:p-6 border-b border-border flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <h3 className="text-lg font-semibold text-foreground flex items-center gap-2">
                <Clock className="w-5 h-5" />
                سجل النسخ الاحتياطية
              </h3>
              {canEdit && selectedIds.size > 0 && (
                <div className="flex items-center gap-3">
                  <span className="text-sm text-muted-foreground">المحدد: {selectedIds.size}</span>
                  <button
                    onClick={handleBulkDelete}
                    disabled={bulkDeleting}
                    className="flex items-center gap-2 px-3 py-1.5 text-sm bg-destructive hover:bg-destructive/90 text-white rounded-lg transition disabled:opacity-50"
                  >
                    {bulkDeleting ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="w-3.5 h-3.5" />
                    )}
                    حذف المحدد ({selectedIds.size})
                  </button>
                  <button
                    onClick={() => setSelectedIds(new Set())}
                    className="text-sm text-muted-foreground hover:text-foreground transition"
                  >
                    إلغاء
                  </button>
                </div>
              )}
            </div>
            {/* Mobile Card View */}
            <div className="block md:hidden space-y-3 p-4">
              {canEdit && backupHistory.length > 0 && (
                <div className="flex items-center gap-2 pb-1">
                  <button onClick={toggleSelectAll} className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition">
                    {selectedIds.size === backupHistory.length ? (
                      <CheckSquare className="w-4 h-4 text-primary" />
                    ) : (
                      <Square className="w-4 h-4" />
                    )}
                    {selectedIds.size === backupHistory.length ? 'إلغاء تحديد الكل' : 'تحديد الكل'}
                  </button>
                </div>
              )}
              {backupHistory.length === 0 ? (
                <div className="bg-card rounded-xl border border-border p-3 text-center text-sm text-muted-foreground">
                  لا يوجد سجل نسخ احتياطية بعد
                </div>
              ) : (
                backupHistory.map((backup) => (
                  <div key={backup.id} className={`bg-card rounded-xl border p-3 transition ${
                    selectedIds.has(backup.id) ? 'border-primary/50 bg-primary/5' : 'border-border'
                  }`}>
                    <div className="flex items-center justify-between mb-2 min-w-0">
                      <div className="flex items-center gap-2">
                        {canEdit && (
                          <button onClick={() => toggleSelect(backup.id)} className="text-muted-foreground hover:text-primary transition">
                            {selectedIds.has(backup.id) ? (
                              <CheckSquare className="w-4 h-4 text-primary" />
                            ) : (
                              <Square className="w-4 h-4" />
                            )}
                          </button>
                        )}
                        <span
                          className={`px-2 py-1 rounded-full text-xs font-medium ${
                            backup.type === 'auto'
                              ? 'bg-primary/10 text-primary dark:bg-primary/20 dark:text-violet-200'
                              : 'bg-muted text-muted-foreground'
                          }`}
                        >
                          {backup.type === 'auto' ? 'تلقائي' : 'يدوي'}
                        </span>
                      </div>
                      {backup.status === 'success' ? (
                        <span className="flex items-center gap-1 text-success dark:text-success text-xs">
                          <CheckCircle className="w-3 h-3" />
                          نجاح
                        </span>
                      ) : (
                        <span className="flex items-center gap-1 text-destructive dark:text-destructive text-xs">
                          <AlertCircle className="w-3 h-3" />
                          فشل
                        </span>
                      )}
                    </div>
                    <div className="space-y-1 text-sm">
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">التاريخ</span>
                        <span className="text-foreground">{formatWIB(backup.createdAt)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">اسم الملف</span>
                        <span dir="ltr" className="text-foreground font-mono text-xs truncate max-w-[180px]">{backup.filename}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">الحجم</span>
                        <span className="text-foreground">{formatFileSize(backup.filesize)}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-3 mt-2 pt-2 border-t border-border">
                      <button
                        onClick={() => {
                          const link = document.createElement('a');
                          link.href = `/api/backup/download/${backup.id}`;
                          link.download = backup.filename;
                          link.click();
                        }}
                        className="text-primary hover:text-primary/80 dark:text-violet-200 dark:hover:text-violet-100 text-xs flex items-center gap-1"
                      >
                        <Download className="w-3.5 h-3.5" />
                        تنزيل
                      </button>
                      {canEdit && (
                        <button
                          onClick={() => handleDeleteBackup(backup.id, backup.filename)}
                          className="text-destructive hover:text-destructive dark:hover:text-red-300 text-xs flex items-center gap-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          حذف
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="ao-table w-full">
                <thead className="bg-muted">
                  <tr>
                    {canEdit && (
                      <th className="px-4 py-3 w-10">
                        <button onClick={toggleSelectAll} className="text-muted-foreground hover:text-primary transition">
                          {selectedIds.size === backupHistory.length && backupHistory.length > 0 ? (
                            <CheckSquare className="w-4 h-4 text-primary" />
                          ) : (
                            <Square className="w-4 h-4" />
                          )}
                        </button>
                      </th>
                    )}
                    <th className="px-6 py-3 text-start text-xs font-semibold text-muted-foreground">
                      التاريخ والوقت
                    </th>
                    <th className="px-6 py-3 text-start text-xs font-semibold text-muted-foreground">
                      اسم الملف
                    </th>
                    <th className="px-6 py-3 text-start text-xs font-semibold text-muted-foreground">
                      الحجم
                    </th>
                    <th className="px-6 py-3 text-start text-xs font-semibold text-muted-foreground">
                      النوع
                    </th>
                    <th className="px-6 py-3 text-start text-xs font-semibold text-muted-foreground">
                      الحالة
                    </th>
                    <th className="px-6 py-3 text-start text-xs font-semibold text-muted-foreground">
                      الإجراءات
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {backupHistory.length === 0 ? (
                    <tr>
                      <td colSpan={canEdit ? 7 : 6} className="px-6 py-8 text-center text-sm text-muted-foreground">
                        لا يوجد سجل نسخ احتياطية بعد
                      </td>
                    </tr>
                  ) : (
                    backupHistory.map((backup) => (
                      <tr key={backup.id} className={`transition ${
                        selectedIds.has(backup.id) ? 'bg-primary/5' : 'hover:bg-muted/50'
                      }`}>
                        {canEdit && (
                          <td className="px-4 py-4">
                            <button onClick={() => toggleSelect(backup.id)} className="text-muted-foreground hover:text-primary transition">
                              {selectedIds.has(backup.id) ? (
                                <CheckSquare className="w-4 h-4 text-primary" />
                              ) : (
                                <Square className="w-4 h-4" />
                              )}
                            </button>
                          </td>
                        )}
                        <td className="px-6 py-4 text-sm text-foreground">
                          {formatWIB(backup.createdAt)}
                        </td>
                        <td dir="ltr" className="px-6 py-4 text-sm font-mono text-foreground">
                          {backup.filename}
                        </td>
                        <td className="px-6 py-4 text-sm text-foreground">
                          {formatFileSize(backup.filesize)}
                        </td>
                        <td className="px-6 py-4 text-sm">
                          <span
                            className={`px-2 py-1 rounded-full text-xs font-medium ${
                              backup.type === 'auto'
                                ? 'bg-primary/10 text-primary dark:bg-primary/20 dark:text-violet-200'
                                : 'bg-muted text-muted-foreground'
                            }`}
                          >
                            {backup.type === 'auto' ? 'تلقائي' : 'يدوي'}
                          </span>
                        </td>
                        <td className="px-6 py-4 text-sm">
                          {backup.status === 'success' ? (
                            <span className="flex items-center gap-1 text-success dark:text-success">
                              <CheckCircle className="w-4 h-4" />
                              نجاح
                            </span>
                          ) : (
                            <span className="flex items-center gap-1 text-destructive dark:text-destructive">
                              <AlertCircle className="w-4 h-4" />
                              فشل
                            </span>
                          )}
                        </td>
                        <td className="px-6 py-4 text-sm">
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => {
                                const link = document.createElement('a');
                                link.href = `/api/backup/download/${backup.id}`;
                                link.download = backup.filename;
                                link.click();
                              }}
                              className="text-primary hover:text-primary/80 dark:text-violet-200 dark:hover:text-violet-100"
                              title="تنزيل النسخة الاحتياطية"
                            >
                              <Download className="w-4 h-4" />
                            </button>
                            {canEdit && (
                              <button
                                onClick={() => handleDeleteBackup(backup.id, backup.filename)}
                                className="text-destructive hover:text-destructive dark:hover:text-red-300"
                                title="حذف النسخة الاحتياطية"
                              >
                                <Trash2 className="w-4 h-4" />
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
        </div>
    </div>
  </div>
  );
}
