export type Queue = 'external' | 'radius';
type Task = { id: string; updatedAt: string; status: string; retryCount: number; canRetry: boolean;
  operation?: string; entityType?: string; entityId?: string; routerId?: string; pppoeUserId?: string; syncType?: string };

export function readTasks(queue: Queue, value: unknown): Task[] {
  const input = value as { success?: boolean; data?: Task[]; failedSyncs?: Task[] } | undefined;
  const rows = queue === 'external' ? (input?.success === true && input.data) : input?.failedSyncs;
  if (!Array.isArray(rows) || !rows.every(row => row && typeof row.id === 'string' && row.id &&
    typeof row.status === 'string' && Number.isSafeInteger(row.retryCount) && row.retryCount >= 0 &&
    typeof row.updatedAt === 'string' && Number.isFinite(Date.parse(row.updatedAt)))) {
    throw new Error('تعذّر التحقق من بيانات المهام.');
  }
  return rows;
}

export function retryBody(queue: Queue, row: Task, grants: string[], global: boolean) {
  if (!global || row.canRetry !== true || row.entityType === 'local_cleanup' || row.entityType === 'disconnect_review' ||
      !grants.includes('settings.cron') || !grants.includes('settings.view') ||
      !grants.includes(queue === 'external' ? 'dashboard.view' : 'customers.view') ||
      !grants.includes(queue === 'external' ? 'network.edit' : 'customers.edit')) return null;
  return queue === 'external' ? { taskId: row.id, updatedAt: row.updatedAt } : { queueId: row.id, updatedAt: row.updatedAt };
}

export function queueMessage(result: { success?: boolean; queued?: boolean } | null) {
  return result?.success === true && result.queued === true
    ? 'أُدرجت المهمة للمحاولة. لم يتأكد التنفيذ بعد.'
    : 'لم يتأكد إدراج الطلب. راجع الحالة قبل المحاولة مجددًا.';
}
