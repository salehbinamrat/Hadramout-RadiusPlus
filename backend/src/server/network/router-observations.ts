import { Prisma, type PrismaClient } from '@prisma/client';

// Separate clocks. An unsuccessful probe must not advance the last complete
// RouterOS sample, nor any PPPoE/Hotspot session observation.
const kinds = {
  ready: 'routeros', partial: 'ros_partial', failed: 'ros_failed', unreachable: 'ros_down',
} as const;
type Attempt = keyof typeof kinds;
export type RouterState = Attempt | 'disabled' | 'unsupported';
const readFailure = 'ros_readfail';
type History = { lastSuccessfulAt: string | null; checkedAt: string; state: Attempt; reachable: boolean | null };
export const freshnessMs = 30 * 60_000;

export async function saveProbes(db: Pick<PrismaClient, '$executeRaw'>,
  rows: Array<{ id: string; state: RouterState; checkedAt: string; reachable?: boolean | null }>) {
  const values = rows.flatMap(({ id, state, checkedAt, reachable }) =>
    state === 'disabled' || state === 'unsupported' ? [] :
      [Prisma.sql`(${id}, ${state === 'failed' && reachable ? readFailure : kinds[state]}, ${new Date(checkedAt)})`]);
  if (!values.length) return;
  await db.$executeRaw`INSERT INTO session_observations (router_id, kind, read_at) VALUES ${Prisma.join(values)}
    ON DUPLICATE KEY UPDATE read_at = GREATEST(read_at, VALUES(read_at))`;
}

export async function probeHistory(db: Pick<PrismaClient, 'sessionObservation'>,
  routers: { id: string; updatedAt: Date }[]) {
  const result = new Map<string, History>();
  if (!routers.length) return result;
  const updated = new Map(routers.map(r => [r.id, r.updatedAt.getTime()]));
  const rows = await db.sessionObservation.findMany({
    where: { routerId: { in: routers.map(r => r.id) }, kind: { in: [...Object.values(kinds), readFailure] } },
    orderBy: [{ readAt: 'asc' }, { kind: 'asc' }],
  });
  for (const { routerId, kind, readAt } of rows) {
    const state = kind === readFailure ? 'failed' : (Object.keys(kinds) as Attempt[]).find(key => kinds[key] === kind);
    // Never apply a cached probe to a changed device or clock skew.
    if (!state || +readAt < (updated.get(routerId) ?? Infinity) || +readAt > Date.now()) continue;
    const checkedAt = readAt.toISOString();
    const lastSuccessfulAt = state === 'ready' ? checkedAt : result.get(routerId)?.lastSuccessfulAt ?? null;
    const reachable = kind === kinds.failed ? null : state !== 'unreachable';
    result.set(routerId, { state, checkedAt, lastSuccessfulAt, reachable });
  }
  return result;
}

export function freshness(stamp: string | null, now: number) {
  if (!stamp) return { freshness: 'missing', ageMs: null } as const;
  const ageMs = now - Date.parse(stamp);
  if (!Number.isFinite(ageMs) || ageMs < 0) return { freshness: 'failed', ageMs: null } as const;
  return { freshness: ageMs <= freshnessMs ? 'fresh' : 'stale', ageMs } as const;
}
