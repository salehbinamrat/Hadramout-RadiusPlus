import 'server-only';
import { prisma } from '@/server/db/client';
import { pendingOntScope } from '@/lib/ont-task-transition';

/** A customer can only have their ONT pulled while the service is cut off. */
export const ONT_ELIGIBLE_STATUSES = ['suspended', 'isolated'];

type TaskAssignees = { username: string; assignedTechnicianId: string | null; assignedCollectorId: string | null };

/** Tell whoever the task is assigned to (technician and/or collector). Best effort. */
export async function notifyOntTaskAssignees(
  task: TaskAssignees,
  notice: { title: string; body: string; type: string },
): Promise<void> {
  if (task.assignedTechnicianId) {
    try {
      const { sendWebPushToTechnician } = await import('@/server/services/push-notification.service');
      await sendWebPushToTechnician(task.assignedTechnicianId, {
        title: notice.title,
        body: notice.body,
        url: '/technician/ont-removal-tasks',
        tag: notice.type,
      });
    } catch { /* best-effort */ }
  }
  if (task.assignedCollectorId) {
    try {
      const { notifyCollector } = await import('@/server/services/collector-notification.service');
      await notifyCollector(task.assignedCollectorId, {
        type: notice.type,
        title: notice.title,
        message: notice.body,
        link: '/collector/ont',
      });
    } catch { /* best-effort */ }
  }
}

/**
 * Cancel pending "cabut ONT" tasks whose customer is no longer cut off:
 * they paid, an admin re-activated them, or they came back some other way.
 * Nobody should be sent to pull the ONT of a customer who is subscribed
 * again. Cheap enough to run on every list request, so it also covers the
 * paths that change a customer's status without calling the payment hook.
 */
export async function reconcileOntTasks(usernames?: string[]): Promise<number> {
  const pending = await prisma.ontRemovalTask.findMany({
    where: { status: 'PENDING', ...(usernames ? { username: { in: usernames } } : {}) },
    select: { id: true, username: true, status: true, updatedAt: true, assignedTechnicianId: true, assignedCollectorId: true },
  });
  if (pending.length === 0) return 0;

  const users = await prisma.pppoeUser.findMany({
    where: { username: { in: [...new Set(pending.map((t) => t.username))] } },
    select: { username: true, status: true },
  });
  const status = new Map(users.map((u) => [u.username, u.status]));
  // A deleted customer has nothing left to pull either.
  const stale = pending.filter((t) => !ONT_ELIGIBLE_STATUSES.includes(status.get(t.username) ?? ''));
  if (stale.length === 0) return 0;

  let cancelled = 0;
  for (const t of stale) {
    const changed = await prisma.ontRemovalTask.updateMany({
      where: pendingOntScope(t),
      data: {
        status: 'CANCELLED',
        cancelReason: 'أعاد المشترك الاشتراك',
        cancelledBy: 'system',
        cancelledAt: new Date(),
      },
    });
    if (changed.count !== 1) continue;
    cancelled++;
    await notifyOntTaskAssignees(t, {
      type: 'ont-task-cancelled',
      title: 'تم إلغاء مهمة سحب جهاز ONT',
      body: `تم إلغاء مهمة سحب جهاز ONT للمشترك ${t.username} تلقائياً بسبب إعادة الاشتراك.`,
    });
  }
  return cancelled;
}

/**
 * Auto-cancel any pending "cabut ONT" tasks for a customer who just paid
 * their bill — nobody should show up to disconnect someone who settled
 * their invoice in the meantime. Call this from every payment completion
 * path (collector mark-paid, online gateway webhook, etc).
 */
export async function cancelPendingOntTasksForPaidUser(username: string): Promise<void> {
  const pendingTasks = await prisma.ontRemovalTask.findMany({
    where: { username, status: 'PENDING' },
    select: { id: true, username: true, status: true, updatedAt: true, assignedTechnicianId: true, assignedCollectorId: true },
  });

  if (pendingTasks.length === 0) return;

  for (const task of pendingTasks) {
    // Cancel the same still-pending task; reassignment must not prevent a paid-user cancellation.
    const updated = await prisma.$transaction(async tx => {
      const changed = await tx.ontRemovalTask.updateMany({
        where: { id: task.id, username, status: 'PENDING' },
        data: {
          status: 'CANCELLED',
          cancelReason: 'قام المشترك بسداد الفاتورة',
          cancelledBy: 'system',
          cancelledAt: new Date(),
        },
      });
      if (changed.count !== 1) return null;
      return tx.ontRemovalTask.findUniqueOrThrow({ where: { id: task.id } });
    });
    if (!updated) continue;
    await notifyOntTaskAssignees(updated, {
      type: 'ont-task-cancelled',
      title: 'تم إلغاء مهمة سحب جهاز ONT',
      body: `تم إلغاء مهمة سحب جهاز ONT للمشترك ${username} تلقائياً بسبب سداد الفاتورة.`,
    });
  }
}
