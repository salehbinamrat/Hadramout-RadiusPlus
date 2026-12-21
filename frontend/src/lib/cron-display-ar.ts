const jobs: Record<string, readonly [string, string]> = {
  radius_usage: ['قياس استهلاك RADIUS', 'جمع فروق العدادات المقاسة للعرض في لوحة المتابعة'],
  hotspot_sync: ['مزامنة الهوتسبوت', 'مزامنة الكروت النشطة والمنتهية'],
  pppoe_auto_isolir: ['العزل التلقائي لمشتركي PPPoE', 'عزل المشتركين مسبقي الدفع المنتهية صلاحيتهم'],
  agent_sales: ['مبيعات الموزعين', 'تسجيل مبيعات كروت الموزعين'],
  invoice_generate: ['إنشاء الفواتير', 'إنشاء فواتير الدفع الآجل في أول الشهر والدفع المسبق عند اقتراب انتهاء الصلاحية'],
  invoice_reminder: ['التذكير بالفواتير', 'إرسال تذكيرات بالفواتير المستحقة'],
  invoice_status_update: ['تحديث حالة الفواتير', 'تحديث حالات الفواتير المتأخرة والمدفوعة'],
  invoice_auto_cancel: ['إلغاء الفواتير تلقائياً', 'إلغاء الفواتير القديمة للمشتركين الذين جددوا اشتراكهم'],
  notification_check: ['فحص الإشعارات', 'فحص حالات الانتهاء والتأخر والانتظار'],
  session_monitor: ['مراقبة الجلسات', 'مراقبة الجلسات المشبوهة'],
  disconnect_sessions: ['قطع الجلسات', 'قطع جلسات المشتركين المعزولين أو الموقوفين'],
  auto_renewal: ['التجديد التلقائي', 'تجديد الاشتراكات مسبقة الدفع من الرصيد'],
  activity_log_cleanup: ['تنظيف سجل النشاط', 'حذف سجلات النشاط الأقدم من 30 يوماً'],
  webhook_log_cleanup: ['تنظيف سجل Webhook', 'حذف السجلات الأقدم من 7 أيام'],
  freeradius_health: ['سلامة FreeRADIUS', 'فحص سلامة خدمة FreeRADIUS'],
  pppoe_session_sync: ['مزامنة جلسات PPPoE', 'مزامنة جلسات MikroTik مع radacct'],
  suspend_check: ['فحص الإيقاف المؤقت', 'فحص المشتركين المطلوب إيقافهم مؤقتاً'],
  tracking_cleanup: ['تنظيف سجل التتبع', 'حذف نقاط تتبع الموظفين الأقدم من 90 يوماً'],
  cron_history_cleanup: ['تنظيف سجل المهام', 'حذف سجل المهام الأقدم من 30 يوماً'],
  radius_sync_retry: ['إعادة محاولة مزامنة RADIUS', 'إعادة محاولة المزامنة الفاشلة مع تزايد مهلة الانتظار'],
  radius_reconciliation: ['مطابقة بيانات RADIUS', 'المطابقة اليومية بين النظام وFreeRADIUS والإبلاغ عن الاختلافات'],
  external_task_processor: ['معالجة المهام الخارجية', 'معالجة قائمة مهام MikroTik وWhatsApp والبريد وCoA'],
  financial_reconciliation: ['المطابقة المالية', 'مطابقة الفواتير والمدفوعات واكتشاف الاختلافات المالية'],
  hotspot_voucher_sync: ['مزامنة كروت الهوتسبوت', 'مزامنة حالة الكروت من سجلات RADIUS'],
  olt_poll: ['استطلاع أجهزة OLT', 'استطلاع الحالة وأجهزة ONU ومستوى الإشارة الضوئية'],
  radpostauth_cleanup: ['تنظيف سجل مصادقة RADIUS', 'حذف سجلات المصادقة الأقدم من 30 يوماً'],
  telegram_backup: ['النسخ الاحتياطي عبر Telegram', 'نسخ قاعدة البيانات وفق الجدول المحدد في إعدادات Telegram'],
  acs_alert: ['تنبيهات ACS', 'اكتشاف ضعف الاستقبال وانقطاع أجهزة ONU عبر GenieACS'],
  delivery_queue_flush: ['معالجة طابور الإشعارات', 'إعادة إرسال رسائل الإشعارات المؤجلة والمحفوظة في الطابور الدائم'],
  network_health_monitor: ['مراقبة صحة الشبكة والراوترات', 'تقييم حالة الراوترات والعقد النشطة مع تهدئة التنبيهات المتكررة'],
  backup_restore_drill: ['اختبار استعادة النسخ الاحتياطي', 'فحص أسبوعي غير تدميري لفك تشفير النسخة الاحتياطية الأخيرة والتحقق من سلامتها'],
  auto_stop: ['الإيقاف التلقائي', 'إيقاف المشتركين المعزولين أكثر من 30 يوماً وإزالتهم من RADIUS؛ معطلة حتى تفعيلها'],
};
export function cronJobName(type: string, fallback: string): string {
  return Object.hasOwn(jobs, type) ? jobs[type][0] : fallback;
}
export function cronJobDescription(type: string, fallback: string): string {
  return Object.hasOwn(jobs, type) ? jobs[type][1] : fallback;
}
const weekDaysAr: Record<string, string> = {
  Sunday: 'الأحد',
  Monday: 'الإثنين',
  Tuesday: 'الثلاثاء',
  Wednesday: 'الأربعاء',
  Thursday: 'الخميس',
  Friday: 'الجمعة',
  Saturday: 'السبت',
};
export function cronScheduleLabel(label: string): string {
  if (label === 'Every minute') return 'كل دقيقة';
  if (label === 'Every hour') return 'كل ساعة';
  if (label === 'Daily at midnight') return 'يومياً عند منتصف الليل';
  if (label === 'Daily at noon') return 'يومياً عند الظهر';
  if (label === 'Every 5 minutes (checks the Telegram schedule)') return 'كل 5 دقائق (فحص جدول Telegram)';
  const interval = /^Every (\d+) (minutes|hours)$/.exec(label);
  if (interval) return 'كل ' + interval[1] + (interval[2] === 'minutes' ? ' دقيقة' : ' ساعة');
  const daily = /^Daily at (\d{1,2})(?::(\d{2}))? (AM|PM)$/.exec(label);
  if (daily) return 'يومياً الساعة ' + daily[1] + (daily[2] ? ':' + daily[2] : ':00') + (daily[3] === 'AM' ? ' صباحاً' : ' مساءً');
  const weekly = /^Weekly (Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday) at (\d{1,2})(?::(\d{2}))? (AM|PM)$/.exec(label);
  if (weekly) return 'أسبوعياً يوم ' + weekDaysAr[weekly[1]] + ' الساعة ' + weekly[2] + (weekly[3] ? ':' + weekly[3] : ':00') + (weekly[4] === 'AM' ? ' صباحاً' : ' مساءً');
  return label;
}
