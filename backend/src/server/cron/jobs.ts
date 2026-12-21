/**
 * Cron job definitions — default schedules and metadata.
 * Used by:
 *   - /api/cron/status    (display job health + last run)
 *   - /api/cron/schedules (display + edit schedule config)
 *   - /api/cron           (trigger job manually)
 *   - cron-runner.ts      (standalone cron runner script)
 */
import { prisma } from '@/server/db/client';
import { CronExpressionParser } from 'cron-parser';
import { nowWIB } from '@/lib/timezone';

export interface CronJobDef {
  type: string;
  name: string;
  description: string;
  defaultSchedule: string;
  defaultScheduleLabel: string;
  /** Off until an admin turns it on (jobs whose effect cannot be undone). */
  defaultEnabled?: boolean;
}

export const CRON_JOB_DEFS: CronJobDef[] = [
  { type: 'radius_usage', name: 'قياس استهلاك RADIUS', description: 'فروق العدادات المقاسة دون تقدير الفترات المفقودة', defaultEnabled: false, defaultSchedule: '*/5 * * * *', defaultScheduleLabel: 'كل خمس دقائق' },
  { type: 'hotspot_sync',          name: 'Hotspot Sync',           description: 'مزامنة كروت الهوتسبوت النشطة والمنتهية', defaultSchedule: '* * * * *',   defaultScheduleLabel: 'Every minute' },
  { type: 'pppoe_auto_isolir',     name: 'Auto Isolir PPPoE',      description: 'عزل مشتركي PPPoE منتهيي الصلاحية (مسبق الدفع)',  defaultSchedule: '0 * * * *',   defaultScheduleLabel: 'Every hour' },
  { type: 'agent_sales',           name: 'Agent Sales',            description: 'تسجيل مبيعات كروت الوكلاء',             defaultSchedule: '*/5 * * * *',  defaultScheduleLabel: 'Every 5 minutes' },
  { type: 'invoice_generate',      name: 'Invoice Generate',       description: 'إصدار الفواتير: الآجل بداية كل شهر، والمسبق قبل انتهاء الصلاحية',        defaultSchedule: '0 7 * * *',   defaultScheduleLabel: 'Daily at 7 AM' },
  { type: 'invoice_reminder',      name: 'Invoice Reminder',       description: 'إرسال تذكيرات الفواتير المستحقة',         defaultSchedule: '0 * * * *',   defaultScheduleLabel: 'Every hour' },
  { type: 'invoice_status_update', name: 'Invoice Status Update',  description: 'تحديث حالة الفواتير (متأخرة/مدفوعة)',       defaultSchedule: '0 * * * *',   defaultScheduleLabel: 'Every hour' },
  { type: 'invoice_auto_cancel',  name: 'Invoice Auto-Cancel',    description: 'إلغاء الفواتير القديمة بعد تجديد المشترك', defaultSchedule: '0 6 * * *',   defaultScheduleLabel: 'Daily at 6 AM' },
  { type: 'notification_check',    name: 'Notification Check',     description: 'فحص إشعارات الانتهاء والتأخير والانتظار',     defaultSchedule: '0 */6 * * *',  defaultScheduleLabel: 'Every 6 hours' },
  { type: 'session_monitor',       name: 'Session Monitor',        description: 'مراقبة الجلسات المشبوهة',                  defaultSchedule: '*/15 * * * *', defaultScheduleLabel: 'Every 15 minutes' },
  { type: 'disconnect_sessions',   name: 'Disconnect Sessions',    description: 'فصل جلسات المشتركين المعزولين أو الموقوفين',defaultSchedule: '*/5 * * * *',  defaultScheduleLabel: 'Every 5 minutes' },
  { type: 'auto_renewal',          name: 'Auto Renewal',           description: 'التجديد التلقائي للمسبق من الرصيد',              defaultSchedule: '0 8 * * *',   defaultScheduleLabel: 'Daily at 8 AM' },
  { type: 'activity_log_cleanup',  name: 'Activity Log Cleanup',   description: 'حذف سجل الأنشطة الأقدم من 30 يوماً',               defaultSchedule: '0 2 * * *',   defaultScheduleLabel: 'Daily at 2 AM' },
  { type: 'webhook_log_cleanup',   name: 'Webhook Log Cleanup',    description: 'حذف سجلات الـ Webhook الأقدم من 7 أيام',                  defaultSchedule: '0 3 * * *',   defaultScheduleLabel: 'Daily at 3 AM' },
  { type: 'freeradius_health',     name: 'FreeRADIUS Health',      description: 'فحص سلامة خدمة FreeRADIUS',           defaultSchedule: '*/5 * * * *',  defaultScheduleLabel: 'Every 5 minutes' },
  { type: 'pppoe_session_sync',    name: 'PPPoE Session Sync',     description: 'مزامنة جلسات PPPoE من MikroTik إلى radacct',   defaultSchedule: '*/5 * * * *',  defaultScheduleLabel: 'Every 5 minutes' },
  { type: 'suspend_check',         name: 'Suspend Check',          description: 'فحص المشتركين المستحقين للتعليق',              defaultSchedule: '0 * * * *',   defaultScheduleLabel: 'Every hour' },
  { type: 'tracking_cleanup',      name: 'Tracking Cleanup',       description: 'حذف نقاط مواقع الموظفين الأقدم من 90 يوماً',       defaultSchedule: '15 4 * * *',  defaultScheduleLabel: 'Daily at 4:15 AM' },
  { type: 'cron_history_cleanup',  name: 'History Cleanup',        description: 'حذف سجل المهام المجدولة الأقدم من 30 يوماً',                defaultSchedule: '0 4 * * *',   defaultScheduleLabel: 'Daily at 4 AM' },
  { type: 'radius_sync_retry',     name: 'RADIUS Sync Retry',      description: 'Retry failed FreeRADIUS syncs (exponential backoff)', defaultSchedule: '*/5 * * * *',  defaultScheduleLabel: 'Every 5 minutes' },
  { type: 'radius_reconciliation', name: 'RADIUS Reconciliation',  description: 'Daily reconciliation between SalfaNet and FreeRADIUS (detect drift, report mismatches)', defaultSchedule: '0 6 * * *',   defaultScheduleLabel: 'Daily at 6 AM' },
  { type: 'external_task_processor', name: 'External Task Processor', description: 'Process external task outbox (MikroTik, WhatsApp, Email, CoA)', defaultSchedule: '* * * * *', defaultScheduleLabel: 'Every minute' },
  { type: 'financial_reconciliation', name: 'Financial Reconciliation', description: 'Reconcile invoice-payment consistency and detect financial anomalies', defaultSchedule: '0 5 * * *', defaultScheduleLabel: 'Daily at 5 AM' },
  { type: 'hotspot_voucher_sync',    name: 'Hotspot Voucher Sync',    description: 'مزامنة حالة الكروت من سجلات RADIUS', defaultSchedule: '*/5 * * * *',  defaultScheduleLabel: 'Every 5 minutes' },
  { type: 'olt_poll',                name: 'OLT Poll',                description: 'استعلام حالة أجهزة الشبكة الدورية',        defaultSchedule: '*/5 * * * *',  defaultScheduleLabel: 'Every 5 minutes' },
  { type: 'radpostauth_cleanup',     name: 'RADIUS Auth Log Cleanup', description: 'حذف سجلات مصادقة RADIUS الأقدم من 30 يوماً',                 defaultSchedule: '30 3 * * *',   defaultScheduleLabel: 'Daily at 3:30 AM' },
  { type: 'telegram_backup',         name: 'Telegram Backup',         description: 'نسخ احتياطي لقاعدة البيانات إلى تيليجرام حسب الجدول المحدد', defaultSchedule: '*/5 * * * *',  defaultScheduleLabel: 'Every 5 minutes (checks the Telegram schedule)' },
  { type: 'acs_alert',               name: 'ACS Alert',               description: 'كشف ضعف إشارة الاستقبال وانقطاع وحدات الشبكة عبر GenieACS',     defaultSchedule: '*/3 * * * *',  defaultScheduleLabel: 'Every 3 minutes' },
  { type: 'delivery_queue_flush',   name: 'Delivery Queue Flush',         description: 'Drain persisted notification delivery queue with backoff retry', defaultSchedule: '*/2 * * * *',  defaultScheduleLabel: 'Every 2 minutes' },
  { type: 'network_health_monitor', name: 'Network Health Monitor',       description: 'Evaluate active routers, disk, RADIUS accounting & backups with alert cooldown',  defaultSchedule: '*/5 * * * *',  defaultScheduleLabel: 'Every 5 minutes' },
  { type: 'backup_restore_drill',   name: 'Backup Restore Drill',         description: 'فحص دوري غير تدميري لفك تشفير وسلامة آخر نسخة احتياطية', defaultSchedule: '0 3 * * 0',    defaultScheduleLabel: 'Weekly Sunday at 3 AM' },
  { type: 'auto_stop',               name: 'Auto Stop',               description: 'إيقاف المشتركين المعزولين لأكثر من 30 يومًا وحذفهم من RADIUS حتى تعيد الإدارة تفعيلهم.', defaultSchedule: '0 5 * * *',   defaultScheduleLabel: 'Daily at 5 AM', defaultEnabled: false },
];

export const CRON_JOB_MAP = new Map(CRON_JOB_DEFS.map(j => [j.type, j]));

/**
 * Get effective schedule for a job (override or default).
 */
export async function getEffectiveSchedule(jobType: string): Promise<{ schedule: string; enabled: boolean; hasOverride: boolean }> {
  const def = CRON_JOB_MAP.get(jobType);
  if (!def) return { schedule: '* * * * *', enabled: false, hasOverride: false };

  const config = await prisma.cronScheduleConfig.findUnique({ where: { jobType } });
  if (config) {
    return { schedule: config.schedule, enabled: config.enabled, hasOverride: config.schedule !== def.defaultSchedule };
  }
  return { schedule: def.defaultSchedule, enabled: def.defaultEnabled ?? true, hasOverride: false };
}

/**
 * Get all schedule configs (for UI).
 */
export async function getAllScheduleConfigs() {
  const configs = await prisma.cronScheduleConfig.findMany();
  const configMap = new Map(configs.map(c => [c.jobType, c]));

  return CRON_JOB_DEFS.map(def => {
    const cfg = configMap.get(def.type);
    return {
      jobType: def.type,
      name: def.name,
      description: def.description,
      defaultSchedule: def.defaultSchedule,
      defaultScheduleLabel: def.defaultScheduleLabel,
      schedule: cfg?.schedule || def.defaultSchedule,
      enabled: cfg?.enabled ?? def.defaultEnabled ?? true,
      hasOverride: !!cfg,
      updatedAt: cfg?.updatedAt || null,
    };
  });
}

/**
 * Get all cron job statuses (for UI).
 */
export async function getAllCronStatuses() {
  const lastRuns = await prisma.cronHistory.findMany({
    where: { jobType: { in: CRON_JOB_DEFS.map(j => j.type) } },
    orderBy: { startedAt: 'desc' },
    take: 100,
  });

  // Group by jobType — keep only the latest per type
  const lastRunMap = new Map<string, any>();
  const recentHistoryMap = new Map<string, any[]>();
  for (const h of lastRuns) {
    if (!lastRunMap.has(h.jobType)) {
      lastRunMap.set(h.jobType, h);
    }
    if (!recentHistoryMap.has(h.jobType)) {
      recentHistoryMap.set(h.jobType, []);
    }
    if (recentHistoryMap.get(h.jobType)!.length < 5) {
      recentHistoryMap.get(h.jobType)!.push(h);
    }
  }

  const schedules = await getAllScheduleConfigs();
  const scheduleMap = new Map(schedules.map(s => [s.jobType, s]));

  const now = nowWIB();
  return CRON_JOB_DEFS.map(def => {
    const lastRun = lastRunMap.get(def.type);
    const sched = scheduleMap.get(def.type);
    const enabled = sched?.enabled ?? def.defaultEnabled ?? true;
    const schedule = sched?.schedule || def.defaultSchedule;

    // Calculate next run using cron-parser (accurate, not heuristic).
    // Uses WIB-as-UTC time (consistent with database storage).
    let nextRunISO: string | null = null;
    try {
      const interval = CronExpressionParser.parse(schedule, { tz: 'UTC', currentDate: now });
      const next = interval.next().toDate();
      nextRunISO = next.toISOString();
    } catch {
      // Invalid schedule — leave nextRun as null
    }

    // Health: healthy if last run was success, error if failed, degraded if never ran
    let health: 'healthy' | 'degraded' | 'error' = 'degraded';
    if (lastRun?.status === 'success') health = 'healthy';
    else if (lastRun?.status === 'error') health = 'error';

    return {
      type: def.type,
      name: def.name,
      description: def.description,
      scheduleLabel: sched?.defaultScheduleLabel || def.defaultScheduleLabel,
      enabled,
      health,
      lastRun: lastRun ? {
        startedAt: lastRun.startedAt,
        completedAt: lastRun.completedAt,
        status: lastRun.status,
        duration: lastRun.duration,
        result: lastRun.result,
        error: lastRun.error,
      } : undefined,
      nextRun: nextRunISO,
      recentHistory: recentHistoryMap.get(def.type) || [],
    };
  });
}
