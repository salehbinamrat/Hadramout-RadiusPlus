export interface OntTaskSnapshot {
  id: string;
  username: string;
  status: string;
  assignedTechnicianId: string | null;
  assignedCollectorId: string | null;
  updatedAt: Date;
}

export type PendingOntScope = Omit<OntTaskSnapshot, 'status'> & { status: 'PENDING' };

/** Compare the assignment and version as well as the pending status. */
export function pendingOntScope(task: OntTaskSnapshot): PendingOntScope {
  return {
    id: task.id, username: task.username, status: 'PENDING',
    assignedTechnicianId: task.assignedTechnicianId,
    assignedCollectorId: task.assignedCollectorId,
    updatedAt: task.updatedAt,
  };
}

/** Use inside a DB transaction: only the winning conditional transition reads its result. */
export async function finishPendingOntTask<T>(
  task: OntTaskSnapshot,
  update: (where: PendingOntScope) => Promise<{ count: number }>,
  read: () => Promise<T>,
): Promise<T | null> {
  if (task.status !== 'PENDING') return null;
  const changed = await update(pendingOntScope(task));
  return changed.count === 1 ? await read() : null;
}

export function parseOntTaskAction(value: unknown, requireCancelReason = false): { action: 'complete' | 'cancel'; notes: string } | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  if (input.action !== 'complete' && input.action !== 'cancel') return null;
  if (input.notes !== undefined && input.notes !== null && typeof input.notes !== 'string') return null;
  const notes = typeof input.notes === 'string' ? input.notes.trim() : '';
  if (requireCancelReason && input.action === 'cancel' && !notes) return null;
  return { action: input.action, notes };
}
