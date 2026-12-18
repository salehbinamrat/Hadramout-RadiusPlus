export const APK_ROLES = ['admin', 'customer', 'collector', 'technician', 'agent'] as const;
export const APK_ROLE_LABELS = {
  admin: 'الإدارة', customer: 'المشترك', collector: 'المحصل', technician: 'الفني', agent: 'الموزع',
} as const;
export function isApkBuildStatus(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return typeof v.status === 'string' && ['idle', 'building', 'done', 'failed', 'stale'].includes(v.status);
}
export function apkBuildActionAllowed(envReady: boolean, status: string | undefined, failedCheck: boolean, pending: boolean): boolean {
  return envReady && !failedCheck && !pending && ['idle', 'done', 'failed', 'stale'].includes(status ?? '');
}
