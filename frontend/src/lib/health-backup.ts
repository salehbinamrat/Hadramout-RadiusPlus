export type BackupReport = {
  state?: 'available' | 'missing' | 'failed';
  filename?: string | null;
  status?: string | null;
  createdAt?: string | null;
  encrypted?: boolean;
};

// Older responses sometimes carry only key settings. Those describe the
// server configuration, not the existence or encryption of a backup.
export function backupLabel(report: BackupReport | null | undefined) {
  if (report?.state === 'failed') return 'تعذّر تحميل سجل النسخ الاحتياطي';
  if (report?.state === 'missing') return 'لا توجد نسخ احتياطية مسجّلة';
  if (!report?.filename || !report.status) return 'حالة النسخ الاحتياطي غير متاحة';
  if (report.status.toLowerCase() !== 'success') return 'لم يتأكد نجاح آخر عملية نسخ';
  return report.encrypted === true ? 'آخر نسخة ناجحة ومشفّرة' : 'آخر نسخة ناجحة';
}
