// The table row id is unique, while a NAS may reuse another router's sessionId.
export interface SessionRow {
  id: string;
  sessionId: string;
  username: string;
  router: { id: string; name: string } | null;
}

export interface DisconnectRequest {
  routerId: string;
  sessionIds: string[];
}

export interface DisconnectResponse {
  success: boolean;
  summary: { total: number; successful: number; failed: number };
  results: { sessionId: string; username?: string; method?: string; success: boolean }[];
}

export function canDisconnect(row: SessionRow) {
  const id = row.router?.id;
  return !!(row.id?.trim() && id?.trim() && id !== 'unknown' && row.sessionId?.trim() && row.username?.trim());
}

function confirmedRows(rows: SessionRow[], response: DisconnectResponse): string[] {
  const { summary, results } = response;
  if (!summary || !Array.isArray(results) || results.length !== rows.length) return [];
  const bySession = new Map(results.map(result => [result.sessionId, result]));
  const count = results.filter(result => result.success === true).length;
  if (bySession.size !== rows.length || summary.total !== rows.length ||
      summary.successful !== count || summary.failed !== rows.length - count ||
      response.success !== (count === rows.length)) return [];

  return rows.filter(row => {
    const result = bySession.get(row.sessionId);
    const method = row.sessionId.startsWith('local:') ? 'api' : 'coa';
    return result?.success === true && result.username === row.username && result.method === method;
  }).map(row => row.id);
}

export async function disconnectSessions(
  rows: SessionRow[],
  send: (request: DisconnectRequest) => Promise<DisconnectResponse>,
) {
  const groups = new Map<string, SessionRow[]>();
  for (const row of rows) {
    const routerId = row.router?.id;
    if (!routerId || !canDisconnect(row)) continue;
    if (!groups.has(routerId)) groups.set(routerId, []);
    groups.get(routerId)!.push(row);
  }

  const confirmed = new Set<string>();
  for (const [routerId, group] of groups) {
    // A reused id on one NAS cannot identify a single row. Other rows remain actionable.
    const counts = new Map<string, number>();
    for (const { sessionId } of group) counts.set(sessionId, (counts.get(sessionId) ?? 0) + 1);
    const unique = group.filter(row => counts.get(row.sessionId) === 1);
    if (!unique.length) continue;
    const sessionIds = unique.map(row => row.sessionId);
    try {
      const response = await send({ routerId, sessionIds });
      for (const id of confirmedRows(unique, response)) confirmed.add(id);
    } catch {
      // Timeouts leave the affected rows unconfirmed. Never replay a disconnect.
    }
  }
  return confirmed;
}
