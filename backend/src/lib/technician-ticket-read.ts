export interface TechnicianTicketScope {
  assignedToId: string | null;
  assignedToType: string | null;
  targetTechnicianIds: string | null;
}

/** Null dispatch means all technicians; malformed or non-array dispatch fails closed. */
export function canReadTechnicianTicket(ticket: TechnicianTicketScope, technicianId: string, mine = false): boolean {
  if (ticket.assignedToId !== null) {
    return ticket.assignedToId === technicianId && ticket.assignedToType === 'TECHNICIAN';
  }
  if (mine) return false;
  if (ticket.targetTechnicianIds === null) return true;
  try {
    const ids: unknown = JSON.parse(ticket.targetTechnicianIds);
    return Array.isArray(ids) && ids.every(id => typeof id === 'string') && ids.includes(technicianId);
  } catch {
    return false;
  }
}

/** Read permission and messages in the same consistent database snapshot. */
export async function readTechnicianThread<T>(
  technicianId: string,
  readScope: () => Promise<TechnicianTicketScope | null>,
  readMessages: () => Promise<T>,
): Promise<T | null> {
  const scope = await readScope();
  if (!scope || !canReadTechnicianTicket(scope, technicianId)) return null;
  return await readMessages();
}
