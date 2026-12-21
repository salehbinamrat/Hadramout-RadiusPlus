'use client';

import DeferredTasks from './DeferredTasks';
import { useState, useMemo } from 'react';
import { cronJobName, cronJobDescription, cronScheduleLabel } from '@/lib/cron-display-ar';
import { useTranslation } from '@/hooks/useTranslation';
import { Clock, Play, RefreshCw, CheckCircle, XCircle, Loader2, Activity, Settings2, RotateCcw, Pencil, X, Zap } from 'lucide-react';
import { useToast } from '@/components/cyberpunk/CyberToast';
import { formatWIB } from '@/lib/timezone';
import { apiAdmin } from '@/lib/api';
import { Toggle } from '@/components/ui/toggle';
import { useApiQuery, useQueryClient, buildQueryKey } from '@/lib/api/hooks';

interface CronJob {
  type: string;
  name: string;
  description: string;
  scheduleLabel: string;
  enabled: boolean;
  health: 'healthy' | 'degraded' | 'error';
  lastRun?: {
    startedAt: string;
    completedAt?: string;
    status: 'success' | 'error' | 'running';
    duration?: number;
    result?: string;
    error?: string;
  };
  nextRun: string | null;
  lastSuccessAt?: string | null;
  missedAt?: string | null;
  recentHistory?: CronHistory[];
}

interface CronStatusResponse {
  success: boolean;
  jobs: CronJob[];
}

interface CronSchedulesResponse {
  success: boolean;
  schedules: ScheduleConfig[];
}

interface CronTriggerResponse {
  success: boolean;
  message?: string;
  error?: string;
}

interface CronSaveScheduleResponse {
  success: boolean;
  error?: string;
}

interface ScheduleConfig {
  jobType: string;
  name: string;
  description: string;
  defaultSchedule: string;
  defaultScheduleLabel: string;
  schedule: string;
  enabled: boolean;
  hasOverride: boolean;
  updatedAt: string | null;
}

interface CronHistory {
  id: string;
  type: string;
  startedAt: string;
  completedAt?: string;
  status: 'running' | 'success' | 'error';
  result?: string;
  error?: string;
}

// Common schedule presets
const SCHEDULE_PRESETS = [
  { label: 'Every minute', value: '* * * * *' },
  { label: 'Every 5 minutes', value: '*/5 * * * *' },
  { label: 'Every 15 minutes', value: '*/15 * * * *' },
  { label: 'Every 30 minutes', value: '*/30 * * * *' },
  { label: 'Every hour', value: '0 * * * *' },
  { label: 'Every 2 hours', value: '0 */2 * * *' },
  { label: 'Every 6 hours', value: '0 */6 * * *' },
  { label: 'Every 12 hours', value: '0 */12 * * *' },
  { label: 'Daily at midnight', value: '0 0 * * *' },
  { label: 'Daily at 1 AM', value: '0 1 * * *' },
  { label: 'Daily at 2 AM', value: '0 2 * * *' },
  { label: 'Daily at 3 AM', value: '0 3 * * *' },
  { label: 'Daily at 4 AM', value: '0 4 * * *' },
  { label: 'Daily at 7 AM', value: '0 7 * * *' },
  { label: 'Daily at 8 AM', value: '0 8 * * *' },
  { label: 'Daily at noon', value: '0 12 * * *' },
  { label: 'Custom…', value: 'custom' },
];

function ScheduleEditor({ config, onSave, onClose }: {
  config: ScheduleConfig;
  onSave: (jobType: string, schedule: string, enabled: boolean) => Promise<void>;
  onClose: () => void;
}) {
  const [schedule, setSchedule] = useState(config.schedule === 'dynamic' ? config.defaultSchedule : config.schedule);
  const [enabled, setEnabled] = useState(config.enabled);
  const [saving, setSaving] = useState(false);
  const isCustom = !SCHEDULE_PRESETS.find(p => p.value === schedule && p.value !== 'custom');
  const [selectedPreset, setSelectedPreset] = useState(isCustom ? 'custom' : schedule);
  const [customValue, setCustomValue] = useState(isCustom ? schedule : '');
  const isDynamic = config.defaultSchedule === 'dynamic';

  const effectiveSchedule = selectedPreset === 'custom' ? customValue : selectedPreset;

  const handlePresetChange = (val: string) => {
    setSelectedPreset(val);
    if (val !== 'custom') setSchedule(val);
  };

  const handleSave = async () => {
    setSaving(true);
    await onSave(config.jobType, effectiveSchedule, enabled);
    setSaving(false);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 dark:bg-black/60 backdrop-blur-sm" onClick={onClose}>
      <div className="bg-card border border-border rounded-[20px] shadow-lg w-full max-w-md mx-4 p-6 space-y-4" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <div>
            <h3 className="font-semibold text-foreground flex items-center gap-2">
              <Settings2 className="w-4 h-4 text-primary" />
              تعديل الجدول
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">{cronJobName(config.jobType, config.name)}</p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground" aria-label="إغلاق"><X className="w-4 h-4" /></button>
        </div>

        <div className="space-y-3">
          {/* Enabled toggle */}
          <div className="flex items-center gap-3 cursor-pointer" onClick={() => setEnabled(!enabled)}>
            <Toggle checked={enabled} onChange={setEnabled} />
            <span className="text-sm font-medium text-foreground">تفعيل المهمة</span>
          </div>

          {isDynamic ? (
            <div className="p-3 bg-muted/50 rounded-lg text-xs text-muted-foreground">
              يُدار جدول هذه المهمة من الإعدادات الخاصة بها (إعدادات Telegram). يمكن تغيير حالة التفعيل أو التعطيل فقط هنا.
            </div>
          ) : (
            <>
              <div>
                <label className="text-xs font-medium text-muted-foreground">جدول جاهز</label>
                <select
                  className="mt-1 w-full px-3 py-2 text-sm bg-background border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary"
                  value={selectedPreset}
                  onChange={e => handlePresetChange(e.target.value)}
                >
                  {SCHEDULE_PRESETS.map(p => (
                    <option key={p.value} value={p.value}>{p.value === 'custom' ? 'مخصص…' : cronScheduleLabel(p.label)}</option>
                  ))}
                </select>
              </div>

              {selectedPreset === 'custom' && (
                <div>
                  <label className="text-xs font-medium text-muted-foreground">تعبير Cron مخصص</label>
                  <input
                    type="text"
                    className="mt-1 w-full px-3 py-2 text-sm bg-background border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary font-mono"
                    dir="ltr" placeholder="*/5 * * * *"
                    value={customValue}
                    onChange={e => setCustomValue(e.target.value)}
                  />
                  <p className="text-xs text-muted-foreground mt-1">الترتيب: الدقيقة، الساعة، يوم الشهر، الشهر، يوم الأسبوع</p>
                </div>
              )}

              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span>الافتراضي:</span>
                <code dir="ltr" className="bg-muted px-1.5 py-0.5 rounded font-mono">{config.defaultSchedule}</code>
                <span className="text-muted-foreground/60">({cronScheduleLabel(config.defaultScheduleLabel)})</span>
              </div>
            </>
          )}
        </div>

        <div className="flex gap-2 pt-2">
          <button onClick={onClose} className="flex-1 px-4 py-2 text-sm font-medium text-muted-foreground border border-border rounded-lg hover:bg-muted transition-colors">
            إلغاء
          </button>
          <button
            onClick={handleSave}
            disabled={saving || (selectedPreset === 'custom' && !customValue.trim())}
            className="flex-1 px-4 py-2 text-sm font-medium ao-gradient-primary text-white rounded-xl hover:brightness-110 disabled:opacity-50 transition-colors"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin mx-auto" /> : 'حفظ الجدول'}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function CronSettingsPage() {
  const { t } = useTranslation();
  const { addToast } = useToast();
  const queryClient = useQueryClient();
  const { data: statusData, isLoading: loading, isError: statusFailed, refetch } = useApiQuery<CronStatusResponse>('/api/cron/status', { staleTime: 30000, refetchInterval: 10000 });
  const { data: schedulesData } = useApiQuery<CronSchedulesResponse>('/api/cron/schedules', { staleTime: 30000, refetchInterval: 10000 });
  const [triggering, setTriggering] = useState<string | null>(null);
  const [selectedType, setSelectedType] = useState<string>('all');
  const [activeTab, setActiveTab] = useState<'jobs' | 'schedules' | 'history' | 'deferred'>('jobs');
  const [editingSchedule, setEditingSchedule] = useState<ScheduleConfig | null>(null);
  const [restartingCron, setRestartingCron] = useState(false);

  const jobs = useMemo(() => statusData?.jobs || [], [statusData]);
  const schedules = useMemo(() => schedulesData?.schedules || [], [schedulesData]);
  const history = useMemo(() => {
    if (!statusData?.jobs) return [];
    const allHistory = statusData.jobs.flatMap((job) =>
      (job.recentHistory || []).map((h) => ({
        id: h.id, type: job.type,
        startedAt: h.startedAt, completedAt: h.completedAt,
        status: h.status, result: h.result, error: h.error,
      }))
    );
    return allHistory.sort((a: CronHistory, b: CronHistory) =>
      new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime()
    );
  }, [statusData]);

  const loadData = () => {
    queryClient.invalidateQueries({ queryKey: buildQueryKey('/api/cron/status') });
    queryClient.invalidateQueries({ queryKey: buildQueryKey('/api/cron/schedules') });
  };

  const triggerManual = async (jobType: string) => {
    setTriggering(jobType);
    try {
      const data = await apiAdmin<CronTriggerResponse>('/api/cron', {
        method: 'POST',
        body: JSON.stringify({ type: jobType, ...(jobType === 'invoice_generate' ? { force: true } : {}) })
      });
      if (data.success) {
        addToast({ type: 'success', title: t('common.success'), description: data.message || 'تم طلب تشغيل المهمة بنجاح', duration: data.message?.includes(': ') ? 9000 : 2000 });
      } else {
        addToast({ type: 'error', title: t('common.error'), description: data.error || t('common.failed') });
      }
      loadData();
    } catch (error: unknown) {
      addToast({ type: 'error', title: t('common.error'), description: (error instanceof Error ? error.message : String(error)) || t('settings.failedTriggerJob') });
    } finally {
      setTriggering(null);
    }
  };

  const saveSchedule = async (jobType: string, schedule: string, enabled: boolean) => {
    try {
      const data = await apiAdmin<CronSaveScheduleResponse>('/api/cron/schedules', {
        method: 'PUT',
        body: JSON.stringify({ jobType, schedule, enabled }),
      });
      if (data.success) {
        addToast({ type: 'success', title: 'تم تحديث الجدول', description: 'تم حفظ الجدول. أعد تشغيل مجدول المهام لتطبيقه.', duration: 4000 });
        loadData();
      } else {
        addToast({ type: 'error', title: t('common.error'), description: data.error });
      }
    } catch (error: unknown) {
      addToast({ type: 'error', title: t('common.error'), description: (error instanceof Error ? error.message : String(error)) || 'تعذر حفظ الجدول' });
    }
  };

  const restartCron = async () => {
    setRestartingCron(true);
    try {
      const data = await apiAdmin<{ success: boolean; message?: string; error?: string }>('/api/settings/restart-services', {
        method: 'POST',
        body: JSON.stringify({ services: 'cron', delay: 1000 }),
      });
      if (data.success) {
        addToast({ type: 'success', title: 'طلب إعادة تشغيل المجدول', description: 'تم قبول طلب إعادة التشغيل. راجع حالة المهام للتأكد من تطبيق الجدول.', duration: 4000 });
        setTimeout(() => loadData(), 3000);
      } else {
        addToast({ type: 'error', title: t('common.error'), description: data.error || 'تعذرت إعادة تشغيل المجدول' });
      }
    } catch (error: unknown) {
      addToast({ type: 'error', title: t('common.error'), description: (error instanceof Error ? error.message : String(error)) || 'تعذرت إعادة تشغيل المجدول' });
    } finally {
      setRestartingCron(false);
    }
  };

  const resetSchedule = async (jobType: string) => {
    try {
      await apiAdmin(`/api/cron/schedules?jobType=${encodeURIComponent(jobType)}`, { method: 'DELETE' });
      addToast({ type: 'success', title: 'استعادة الإعداد الافتراضي', description: 'تم استرجاع الجدول الافتراضي. أعد تشغيل المجدول لتطبيقه.', duration: 3000 });
      loadData();
    } catch (error: unknown) {
      addToast({ type: 'error', title: t('common.error'), description: (error instanceof Error ? error.message : String(error)) || 'تعذر استرجاع الجدول' });
    }
  };

  const getHealthBadge = (health: string, enabled: boolean) => {
    if (!enabled) return <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium bg-muted text-muted-foreground rounded">{t('settings.disabled')}</span>;
    switch (health) {
      case 'healthy': return <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium bg-success/10 text-success rounded">نشطة</span>;
      case 'degraded': return <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium bg-warning/20 text-warning rounded">أداء متدهور</span>;
      case 'error': return <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium bg-destructive/10 text-destructive rounded">خطأ</span>;
      default: return <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium bg-muted text-muted-foreground rounded">-</span>;
    }
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'success': return <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium bg-success/10 text-success rounded"><CheckCircle className="w-3 h-3" />{t('settings.success')}</span>;
      case 'error': return <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium bg-destructive/10 text-destructive rounded"><XCircle className="w-3 h-3" />{t('settings.failed')}</span>;
      case 'running': return <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium bg-primary/20 text-primary rounded"><Loader2 className="w-3 h-3 animate-spin" />{t('settings.running')}</span>;
      default: return <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium bg-muted text-muted-foreground rounded">-</span>;
    }
  };

  // Names come from the server's job list, so a newly added job never shows
  // up as its raw type (radius_sync_retry, acs_alert, ...).
  const typeLabels: Record<string, string> = Object.fromEntries(jobs.map((j) => [j.type, cronJobName(j.type, j.name)]));

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <Loader2 className="w-12 h-12 animate-spin text-brand-500 dark:text-brand-500 relative z-10" />
      </div>
    );
  }

  const filteredHistory = selectedType === 'all' ? history.slice(0, 50) : history.filter(h => h.type === selectedType);

  return (
    <div dir="rtl" className="bg-background relative">
      <div className="relative z-10 space-y-6">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-[1.375rem] sm:text-2xl font-bold text-foreground flex items-center gap-3 tracking-tight">
              <span aria-hidden className="ao-gradient-primary hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white shadow-sm sm:inline-flex"><Clock className="h-5 w-5" /></span>
              {t('settings.cronTitle')}
            </h1>
            <p className="text-xs sm:text-sm text-muted-foreground mt-1">{t('settings.cronSubtitle')}</p>
          </div>
          <button onClick={() => refetch()} className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-foreground bg-card border border-border rounded-lg hover:bg-muted transition-colors">
            <RefreshCw className="w-4 h-4" />
            {t('common.refresh')}
          </button>
        </div>

        {statusFailed && <p role="alert" className="rounded-xl border border-destructive p-3 text-sm text-destructive">
          تعذّر تحديث حالة المهام. قد تكون الأوقات المعروضة قديمة. أعد التحقق قبل التشغيل.
        </p>}
        {/* Tabs */}
        <div className="flex flex-wrap gap-1 bg-muted/50 p-1 rounded-lg w-fit max-w-full">
          {([
            { key: 'jobs', label: 'الحالة والتشغيل', icon: Activity },
            { key: 'schedules', label: 'جدولة المهام', icon: Settings2 },
            { key: 'history', label: 'سجل التنفيذ', icon: Clock },
            { key: 'deferred', label: 'المهام المتعثرة', icon: RotateCcw },
          ] as const).map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              onClick={() => setActiveTab(key)}
              className={`flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-md transition-colors ${activeTab === key ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}
            >
              <Icon className="w-4 h-4" />
              {label}
            </button>
          ))}
        </div>

        {/* ── TAB: STATUS & TRIGGER ── */}
        {activeTab === 'deferred' && <DeferredTasks />}
        {activeTab === 'jobs' && (
          <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-4">
            {jobs.map((job) => (
              <div key={job.type} className="ao-card p-4">
                <div className="space-y-3">
                  <div>
                    <div className="flex items-center gap-2 mb-1">
                      <Clock className="w-4 h-4 text-muted-foreground" />
                      <h3 className="font-semibold text-sm text-foreground leading-tight">{cronJobName(job.type, job.name)}</h3>
                    </div>
                    <p className="text-xs text-muted-foreground">{cronJobDescription(job.type, job.description)}</p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    <div>
                      <span className="text-muted-foreground">{t('settings.schedule')}:</span>
                      <div className="font-medium text-foreground">{cronScheduleLabel(job.scheduleLabel)}</div>
                    </div>
                    <div>
                      <span className="text-muted-foreground">{t('common.status')}:</span>
                      <div className="mt-0.5">{job.enabled && job.lastRun?.status === 'running' ? getStatusBadge('running')
                        : job.enabled && !job.lastRun ? 'لا يوجد سجل تشغيل'
                        : getHealthBadge(job.health, job.enabled)}</div>
                    </div>
                  </div>
                  <div className="text-xs space-y-1 pt-2 border-t border-border">
                    <div>
                      <span className="text-muted-foreground">{t('settings.lastRun')}:</span>
                      <div className="font-medium text-foreground">{job.lastRun ? formatWIB(job.lastRun.startedAt) : t('settings.never')}</div>
                    </div>
                    <div>
                      <span className="text-muted-foreground">آخر اكتمال ناجح في السجل</span>
                      <div className="font-medium text-foreground">{job.lastSuccessAt ? formatWIB(job.lastSuccessAt) : '—'}</div>
                    </div>
                    {job.enabled && job.missedAt && <div role="status" className="rounded-lg bg-warning/15 p-2 font-semibold">
                      لم يُسجّل بدء المهمة منذ موعد {formatWIB(job.missedAt)}. راجع سجل المجدول قبل تشغيلها يدويًا.
                    </div>}
                    <div>
                      <span className="text-muted-foreground">{t('settings.nextRun')}:</span>
                      <div className="font-medium text-primary dark:text-violet-200">{job.enabled ? job.nextRun ? formatWIB(job.nextRun) : 'تعذّر تحديد الموعد' : '—'}</div>
                    </div>
                    {job.lastRun?.duration != null && (
                      <div>
                        <span className="text-muted-foreground">{t('settings.duration')}:</span>
                        <div className="font-medium text-foreground">{(job.lastRun.duration / 1000).toFixed(2)} ثانية</div>
                      </div>
                    )}
                  </div>
                  <button
                    onClick={() => triggerManual(job.type)}
                    aria-label={t('settings.triggerNow') + ' · ' + cronJobName(job.type, job.name)}
                    disabled={triggering !== null || statusFailed}
                    className="min-h-[44px] w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium ao-gradient-primary text-white hover:brightness-110 disabled:opacity-50 rounded-xl transition-colors"
                  >
                    {triggering === job.type ? <><Loader2 className="w-3 h-3 animate-spin" />{t('settings.running')}...</> : <><Play className="w-3 h-3" />{t('settings.triggerNow')}</>}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* ── TAB: JADWAL CRON ── */}
        {activeTab === 'schedules' && (
          <div className="ao-card overflow-hidden">
            <div className="px-6 py-4 border-b border-border">
              <h2 className="text-lg font-semibold text-foreground flex items-center gap-2">
                <Settings2 className="w-5 h-5" />
                إدارة جدولة المهام
              </h2>
              <p className="text-xs text-muted-foreground mt-0.5">
                حدد موعد تشغيل كل مهمة. تسري التغييرات بعد إعادة تشغيل المجدول.
              </p>
            </div>

            <div className="p-2 bg-amber-50 dark:bg-amber-900/20 border-b border-amber-200 dark:border-amber-800 text-xs text-amber-700 dark:text-amber-400 flex items-center justify-between gap-2 min-w-0 px-6 py-2.5">
              <div className="flex items-center gap-2">
                <span className="font-semibold">ملاحظة:</span>
                تُحفظ التغييرات في قاعدة البيانات ويقرأ المجدول الجدول عند بدء التشغيل.
              </div>
              <button
                onClick={restartCron}
                disabled={restartingCron}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-amber-500 hover:bg-amber-600 text-white rounded-lg transition disabled:opacity-50"
              >
                {restartingCron ? <Loader2 className="w-3 h-3 animate-spin" /> : <Zap className="w-3 h-3" />}
                إعادة تشغيل المجدول
              </button>
            </div>

            {/* Desktop table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="ao-table w-full">
                <thead className="bg-muted">
                  <tr>
                    <th className="px-6 py-3 text-start text-xs font-semibold text-muted-foreground">المهمة</th>
                    <th className="px-6 py-3 text-start text-xs font-semibold text-muted-foreground">الافتراضي</th>
                    <th className="px-6 py-3 text-start text-xs font-semibold text-muted-foreground">الجدول الحالي</th>
                    <th className="px-6 py-3 text-start text-xs font-semibold text-muted-foreground">الحالة</th>
                    <th className="px-6 py-3 text-start text-xs font-semibold text-muted-foreground">الإجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {schedules.map(s => (
                    <tr key={s.jobType} className="hover:bg-muted/50">
                      <td className="px-6 py-3">
                        <div className="font-medium text-sm text-foreground">{cronJobName(s.jobType, s.name)}</div>
                        <div className="text-xs text-muted-foreground">{s.jobType}</div>
                      </td>
                      <td className="px-6 py-3">
                        <code dir="ltr" className="text-xs bg-muted px-1.5 py-0.5 rounded font-mono">{s.defaultSchedule}</code>
                        <div className="text-xs text-muted-foreground mt-0.5">{cronScheduleLabel(s.defaultScheduleLabel)}</div>
                      </td>
                      <td className="px-6 py-3">
                        {s.hasOverride ? (
                          <div>
                            <code dir="ltr" className="text-xs bg-primary/10 text-primary px-1.5 py-0.5 rounded font-mono border border-primary/20">{s.schedule}</code>
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground italic">افتراضي</span>
                        )}
                      </td>
                      <td className="px-6 py-3">
                        {s.enabled
                          ? <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs bg-success/10 text-success rounded">مفعّلة</span>
                          : <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs bg-muted text-muted-foreground rounded">معطّلة</span>
                        }
                      </td>
                      <td className="px-6 py-3">
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => setEditingSchedule(s)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-primary/10 text-primary hover:bg-primary/20 rounded-lg transition-colors"
                          >
                            <Pencil className="w-3 h-3" />
                            تعديل
                          </button>
                          {s.hasOverride && (
                            <button
                              onClick={() => resetSchedule(s.jobType)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-muted text-muted-foreground hover:bg-muted/80 rounded-lg transition-colors"
                            >
                              <RotateCcw className="w-3 h-3" />
                              استعادة
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile cards */}
            <div className="block md:hidden p-4 space-y-3">
              {schedules.map(s => (
                <div key={s.jobType} className="border border-border rounded-lg p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="font-medium text-sm text-foreground">{cronJobName(s.jobType, s.name)}</div>
                      <div className="text-xs text-muted-foreground">{s.jobType}</div>
                    </div>
                    {s.enabled
                      ? <span className="text-xs bg-success/10 text-success px-2 py-0.5 rounded">مفعّلة</span>
                      : <span className="text-xs bg-muted text-muted-foreground px-2 py-0.5 rounded">معطّلة</span>
                    }
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    <div>
                      <span className="text-muted-foreground">الافتراضي:</span>
                      <code dir="ltr" className="block bg-muted px-1.5 py-0.5 rounded font-mono mt-0.5">{s.defaultSchedule}</code>
                    </div>
                    <div>
                      <span className="text-muted-foreground">الجدول الحالي:</span>
                      <code dir="ltr" className={`block px-1.5 py-0.5 rounded font-mono mt-0.5 ${s.hasOverride ? 'bg-primary/10 text-primary border border-primary/20' : 'bg-muted'}`}>
                        {s.hasOverride ? s.schedule : 'افتراضي'}
                      </code>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={() => setEditingSchedule(s)}
                      className="flex-1 inline-flex items-center justify-center gap-1 px-3 py-2 text-xs font-medium bg-primary/10 text-primary hover:bg-primary/20 rounded-lg transition-colors"
                    >
                      <Pencil className="w-3 h-3" /> تعديل
                    </button>
                    {s.hasOverride && (
                      <button
                        onClick={() => resetSchedule(s.jobType)}
                        className="flex-1 inline-flex items-center justify-center gap-1 px-3 py-2 text-xs font-medium bg-muted text-muted-foreground hover:bg-muted/80 rounded-lg transition-colors"
                      >
                        <RotateCcw className="w-3 h-3" /> استعادة
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ── TAB: RIWAYAT EKSEKUSI ── */}
        {activeTab === 'history' && (
          <div className="ao-card">
            <div className="px-6 py-4 border-b border-border">
              <div className="flex items-center justify-between flex-wrap gap-4">
                <div>
                  <h2 className="text-lg font-semibold text-foreground flex items-center gap-2">
                    <Activity className="w-5 h-5" />
                    {t('settings.executionHistory')}
                  </h2>
                  <p className="text-xs text-muted-foreground mt-0.5">يعرض سجل كل مهمة آخر خمس عمليات لها. يعرض خيار الكل أحدث 50 عملية من هذه السجلات.</p>
                </div>
                <div className="flex gap-2 flex-wrap">
                  <button onClick={() => setSelectedType('all')} className={`px-3 py-1 text-xs font-medium rounded-lg transition-colors ${selectedType === 'all' ? 'bg-primary text-white' : 'bg-muted text-muted-foreground hover:bg-muted/80'}`}>
                    {t('common.all')}
                  </button>
                  {jobs.map((job) => (
                    <button key={job.type} onClick={() => setSelectedType(job.type)} className={`px-3 py-1 text-xs font-medium rounded-lg transition-colors ${selectedType === job.type ? 'bg-primary text-white' : 'bg-muted text-muted-foreground hover:bg-muted/80'}`}>
                      {typeLabels[job.type] || job.type}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Mobile Card View */}
            <div className="block md:hidden p-4 space-y-3">
              {filteredHistory.length === 0 ? (
                <p className="text-center text-sm text-muted-foreground py-6">{t('settings.noExecutionHistory')}</p>
              ) : filteredHistory.map((item) => {
                const duration = item.completedAt ? Math.round((new Date(item.completedAt).getTime() - new Date(item.startedAt).getTime()) / 1000) : null;
                return (
                  <div key={item.id} className="bg-card border border-border rounded-xl p-3">
                    <div className="flex items-center justify-between mb-2 min-w-0">
                      <span className="inline-flex items-center px-2 py-0.5 text-xs font-medium bg-muted text-muted-foreground rounded">{typeLabels[item.type] || item.type}</span>
                      {getStatusBadge(item.status)}
                    </div>
                    <div className="space-y-1 text-sm">
                      <div className="flex justify-between"><span className="text-muted-foreground">{t('settings.startedAt')}</span><span>{formatWIB(item.startedAt)}</span></div>
                      <div className="flex justify-between"><span className="text-muted-foreground">{t('settings.duration')}</span><span>{duration !== null ? `${duration} ثانية` : '-'}</span></div>
                      {item.status === 'success' && item.result && <p className="break-all text-xs text-muted-foreground pt-1 border-t border-border">{item.result}</p>}
                      {item.status === 'error' && item.error && <p className="break-all text-xs text-destructive pt-1 border-t border-border">{item.error}</p>}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="ao-table w-full">
                <thead className="bg-muted">
                  <tr>
                    {[t('settings.type'), t('settings.startedAt'), t('settings.completedAt'), t('settings.duration'), t('common.status'), t('settings.result')].map(h => (
                      <th key={h} className="px-6 py-3 text-start text-xs font-semibold text-muted-foreground">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredHistory.length === 0 ? (
                    <tr><td colSpan={6} className="px-6 py-8 text-center text-sm text-muted-foreground">{t('settings.noExecutionHistory')}</td></tr>
                  ) : filteredHistory.map((item) => {
                    const duration = item.completedAt ? Math.round((new Date(item.completedAt).getTime() - new Date(item.startedAt).getTime()) / 1000) : null;
                    return (
                      <tr key={item.id} className="hover:bg-muted">
                        <td className="px-6 py-4 text-sm"><span className="inline-flex items-center px-2 py-0.5 text-xs font-medium bg-muted text-muted-foreground rounded">{typeLabels[item.type] || item.type}</span></td>
                        <td className="px-6 py-4 text-sm text-foreground">{formatWIB(item.startedAt)}</td>
                        <td className="px-6 py-4 text-sm text-foreground">{item.completedAt ? formatWIB(item.completedAt) : '-'}</td>
                        <td className="px-6 py-4 text-sm text-foreground">{duration !== null ? `${duration} ثانية` : '-'}</td>
                        <td className="px-6 py-4">{getStatusBadge(item.status)}</td>
                        <td className="px-6 py-4 text-sm">
                          {item.status === 'success' && <span className="text-foreground">{item.result}</span>}
                          {item.status === 'error' && <span className="text-destructive">{item.error}</span>}
                          {item.status === 'running' && <span className="text-primary">{t('settings.inProgress')}</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Schedule editor modal */}
      {editingSchedule && (
        <ScheduleEditor
          config={editingSchedule}
          onSave={saveSchedule}
          onClose={() => setEditingSchedule(null)}
        />
      )}
    </div>
  );
}
