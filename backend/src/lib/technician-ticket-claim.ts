export interface ClaimSnapshot {
  id: string;
  assignedToId: string | null;
  assignedToType: string | null;
  status: string;
  targetTechnicianIds: string | null;
}

export type ClaimDecision =
  | { kind: 'deny'; status: 403 | 409; error: string }
  | { kind: 'already' }
  | { kind: 'claim'; where: ClaimSnapshot };

/** Decide from a snapshot; the caller MUST compare all fields in a conditional write. */
export function planTechnicianClaim(ticket: ClaimSnapshot, technicianId: string): ClaimDecision {
  if (ticket.assignedToId !== null &&
      (ticket.assignedToId !== technicianId || ticket.assignedToType !== 'TECHNICIAN')) {
    return { kind: 'deny', status: 409, error: 'التذكرة مسندة إلى مستخدم آخر.' };
  }
  if (!['OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER'].includes(ticket.status)) {
    return { kind: 'deny', status: 409, error: 'حالة التذكرة لا تسمح باستلامها.' };
  }
  if (ticket.assignedToId === technicianId) return { kind: 'already' };

  if (ticket.targetTechnicianIds !== null) {
    try {
      const ids: unknown = JSON.parse(ticket.targetTechnicianIds);
      if (!Array.isArray(ids) || !ids.every(id => typeof id === 'string') || !ids.includes(technicianId)) {
        return { kind: 'deny', status: 403, error: 'التذكرة غير موجهة إليك.' };
      }
    } catch {
      return { kind: 'deny', status: 403, error: 'بيانات توجيه التذكرة غير صالحة.' };
    }
  }
  return { kind: 'claim', where: {
    id: ticket.id,
    assignedToId: null,
    assignedToType: ticket.assignedToType,
    status: ticket.status,
    targetTechnicianIds: ticket.targetTechnicianIds,
  } };
}

/** Only the successful compare-and-set writes the claim message. Run inside one DB transaction. */
export async function executeTechnicianClaim<T>(
  where: ClaimSnapshot,
  conditionalUpdate: (where: ClaimSnapshot) => Promise<{ count: number }>,
  recordClaim: () => Promise<void>,
  readUpdated: () => Promise<T>,
): Promise<T | null> {
  const changed = await conditionalUpdate(where);
  if (changed.count !== 1) return null;
  await recordClaim();
  return await readUpdated();
}
