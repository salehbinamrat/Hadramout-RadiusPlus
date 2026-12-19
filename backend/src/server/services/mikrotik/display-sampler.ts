// Read-only UI observations. Never consult this cache from sync, disconnect,
// billing, quota or enforcement operations. Authorization precedes sampling.
import type { MikrotikActiveSession } from './active-sessions.service';
export type DisplayProtocol = 'pppoe' | 'hotspot';
type Row = { routerId: string; type: DisplayProtocol };
type Read<T> = (routerId: string, protocol: DisplayProtocol) => Promise<T[]>;
type Options = { ttlMs?: number; concurrency?: number; now?: () => number; retryMs?: number };
type Entry<T> = { at: number; rows: T[] | null };
type Flight<T> = { promise: Promise<Entry<T> | null>; obsolete: boolean };
type Observation = {
  routerId: string; type: DisplayProtocol; status: 'ready'|'failed'|'pending';
  sampledAt: string | null; ageMs: number | null;
};

export function createDisplaySampler<T extends Row>(read: Read<T>, options: Options = {}) {
  const { ttlMs = 8500, concurrency = 8, now = Date.now, retryMs = 2000 } = options;
  if (!Number.isInteger(concurrency) || concurrency < 1 || !(ttlMs > 0) || !(retryMs >= 0)) throw Error('Invalid sampler limits');
  const cache = new Map<string, Entry<T>>();
  const pending = new Map<string, Flight<T>>();
  let rowCount = 0, cursor = 0;

  function drop(key: string) {
    rowCount -= cache.get(key)?.rows?.length ?? 0;
    cache.delete(key);
  }
  function save(key: string, item: Entry<T>) {
    drop(key);
    const size = item.rows?.length ?? 0;
    if (size > 50000) return;
    while (cache.size >= 512 || rowCount + size > 50000) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      drop(oldest);
    }
    cache.set(key, item);
    rowCount += size;
  }
  function current(item: Entry<T>, time: number) {
    return time >= item.at && time - item.at < (item.rows ? ttlMs : retryMs);
  }
  function start(key: string, id: string, type: DisplayProtocol) {
    const at = now();
    const flight: Flight<T> = { obsolete: false, promise: Promise.resolve(null) };
    flight.promise = Promise.resolve().then(() => read(id, type)).then(rows => {
      if (rows.some(row => row.routerId !== id || row.type !== type)) throw Error('Observation mismatch');
      return { at, rows } as Entry<T>;
    }).catch((): Entry<T> => ({ at: now(), rows: null })).then(item => {
      if (flight.obsolete) return null;
      save(key, item);
      return item;
    }).finally(() => pending.delete(key));
    pending.set(key, flight);
    return flight.promise;
  }

  async function sample(routerIds: string[], protocol: DisplayProtocol | null = null, budgetMs = 650) {
    const begun = now(), deadline = begun + budgetMs;
    const ids = [...new Set(routerIds)];
    const types: DisplayProtocol[] = protocol ? [protocol] : ['pppoe','hotspot'];
    const out = new Map<string, Entry<T>>();
    const tasks: { id: string; type: DisplayProtocol; key: string }[] = [];
    for (const id of ids) for (const type of types) {
      const key = type + ':' + id;
      const previous = cache.get(key);
      if (previous) out.set(key, previous);
      if (!previous || !current(previous, begun)) tasks.push({ id, type, key });
    }
    // Limit concurrency across all callers and rotate the first pending router
    // so that an unresponsive group cannot permanently starve later probes.
    const first = tasks.length ? cursor % tasks.length : 0;
    let closed = false, index = 0;
    async function worker() {
      while (!closed && index < tasks.length && now() < deadline) {
        const { id, type, key } = tasks[(first + index) % tasks.length];
        const hit = cache.get(key);
        if (hit && current(hit, now())) {
          out.set(key, hit);
          index++;
          continue;
        }
        const job = pending.get(key);
        if (!job && pending.size >= concurrency) {
          await Promise.race(Array.from(pending.values(), f => f.promise));
          continue;
        }
        index++;
        const entry = await (job?.promise ?? start(key, id, type));
        if (!closed && entry) out.set(key, entry);
      }
    }
    if (tasks.length) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          Promise.all(Array.from({length: Math.min(concurrency, tasks.length)}, worker)),
          new Promise<void>(resolve => { timer = setTimeout(resolve, budgetMs); }),
        ]);
      } finally {
        closed = true;
        clearTimeout(timer);
        if (index < tasks.length) cursor = first + Math.max(1, index);
      }
    }
    const sessions: Array<T & {sampledAt: string}> = [];
    const observations: Observation[] = [];
    const time = now();
    let ready = 0, failed = 0, stale = 0, oldestAgeMs: number | null = null;
    for (const routerId of ids) for (const type of types) {
      const item = out.get(type + ':' + routerId);
      const valid = item && current(item, time);
      const ageMs = item?.rows ? time - item.at : null;
      const sampledAt = item?.rows ? new Date(item.at).toISOString() : null;
      let status: Observation['status'] = 'pending';
      if (valid && item?.rows && sampledAt !== null && ageMs !== null) {
        status = 'ready';
        ready++;
        oldestAgeMs = Math.max(oldestAgeMs ?? 0, ageMs);
        for (const row of item.rows) sessions.push({ ...row, sampledAt });
      } else if (valid && !item?.rows) {
        failed++;
        status = 'failed';
      } else if (item?.rows) stale++;
      observations.push({routerId,type,status,sampledAt,ageMs});
    }
    const expected = observations.length;
    const oldestSampleAt = oldestAgeMs === null ? null : new Date(time-oldestAgeMs).toISOString();
    return { sessions, freshness: { expected, ready, failed, stale, pending: expected-ready-failed,
      oldestSampleAt, oldestAgeMs, ttlMs, observations } };
  }

  sample.invalidate = (routerIds: string[], type: DisplayProtocol | null = null) => {
    for (const id of routerIds) for (const kind of type ? [type] : ['pppoe','hotspot']) {
      const key = kind + ':' + id;
      drop(key);
      const job = pending.get(key);
      if (job) job.obsolete = true;
    }
  };
  return sample;
}

async function liveRead(id: string, type: DisplayProtocol): Promise<MikrotikActiveSession[]> {
  const reader = await import('./active-sessions.service');
  const readAt = new Date().toISOString();
  const rows = await (type === 'pppoe' ? reader.listPppActiveStrict(id) : reader.listHotspotActiveStrict(id));
  try {
    const { storeSessionObservations } = await import('../session-sync-report');
    await storeSessionObservations(type, [{ id, ok: true, readAt }]);
  } catch {
    // The device responded even if the timestamp could not be persisted.
    console.warn('[Display] Could not save the latest session observation');
  }
  return rows;
}

// Next can load routes in separate bundles in the same Node process.
const shared = globalThis as typeof globalThis & {
  radiusDisplaySampler?: ReturnType<typeof createDisplaySampler<MikrotikActiveSession>>;
};
export const displaySessions = shared.radiusDisplaySampler ??= createDisplaySampler(liveRead);
export const invalidateDisplaySessions = displaySessions.invalidate;

type LocalSession = { routerId: string; username: string; type: DisplayProtocol };

export function localAccountKey(row: { routerId: string | null; username: string }) {
  return JSON.stringify([row.routerId, row.username]);
}

// A user may have several devices. Local identities belong to their router,
// and a PPPoE username matching a hotspot login is still a separate account.
export function localSessionCounts(rows: LocalSession[], allowed?: Set<string>) {
  let pppoe = 0, hotspot = 0;
  const pppoeUsers = new Set<string>(), hotspotUsers = new Set<string>();
  for (const row of rows) {
    const key = localAccountKey(row);
    if (allowed && (row.type !== 'pppoe' || !allowed.has(key))) continue;
    if (row.type === 'pppoe') {
      pppoe++;
      pppoeUsers.add(key);
    } else {
      hotspot++;
      hotspotUsers.add(key);
    }
  }
  return { pppoe, hotspot, pppoeUsers: pppoeUsers.size, hotspotUsers: hotspotUsers.size };
}
