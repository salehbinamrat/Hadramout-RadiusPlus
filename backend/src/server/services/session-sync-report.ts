import { Prisma } from '@prisma/client';
import { prisma } from '@/server/db/client';

export type SessionKind = 'pppoe' | 'hotspot';
export interface Observation { id: string; ok: boolean; readAt: string | null }

/** Keep only the latest reliable observation for each source. A delayed
 * commit from another worker must not move that timestamp backwards. */
export async function storeSessionObservations(kind: SessionKind, rows: readonly Observation[]) {
  const readings = rows.filter(r => r.ok && r.readAt && Number.isFinite(Date.parse(r.readAt)))
    .sort((a, b) => a.id.localeCompare(b.id));
  if (!readings.length) return;
  const values = readings.map(r => Prisma.sql`(${r.id},${kind},${new Date(r.readAt!)})`);
  await prisma.$executeRaw`INSERT INTO session_observations (router_id, kind, read_at) VALUES ${Prisma.join(values)}
    ON DUPLICATE KEY UPDATE read_at = GREATEST(read_at, VALUES(read_at))`;
}

export async function lastSessionObservations(kind: SessionKind, ids: readonly string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const rows = await prisma.$queryRaw<Array<{ id: string; readAt: Date }>>`
    SELECT router_id AS id, read_at AS readAt FROM session_observations
    WHERE kind = ${kind} AND router_id IN (${Prisma.join([...ids])})`;
  return new Map(rows.map(r => [r.id, r.readAt.toISOString()]));
}
