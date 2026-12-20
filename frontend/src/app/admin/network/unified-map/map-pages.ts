import { apiAdmin, ApiError } from '@/lib/api';
import type { MapEntity } from '@/components/network/UnifiedNetworkMap';

const limit = 2000;
const nodeTypes = ['ROUTER', 'OLT', 'ODC', 'ODP', 'OTB', 'JOINT_CLOSURE'];

type Reply = {
  success: boolean;
  scopeToken: string;
  capabilities?: { connections: boolean };
  data: Record<string, unknown>[];
  pagination: { page: number; limit: number; total: number; totalPages: number; hasMore: boolean };
};

type Source = {
  kind: 'nodes' | 'customers';
  next: number;
  total?: number;
  complete: boolean;
  points: Map<string, MapEntity>;
};

export type MapPages = {
  sources: Source[];
  scopeToken?: string;
  connections?: boolean;
};

export function createMapPages(customers: boolean): MapPages {
  const source = (kind: Source['kind']): Source => ({ kind, next: 1, complete: false, points: new Map() });
  return { sources: customers ? [source('nodes'), source('customers')] : [source('nodes')] };
}

export class MapChanged extends Error {}

export function needsMapReset(error: unknown) {
  return error instanceof MapChanged || (error instanceof ApiError && [401, 403].includes(error.status));
}

function point(row: Record<string, unknown>, customer: boolean): MapEntity {
  const { id, type, latitude, longitude } = row;
  if (typeof id !== 'string' || !id.trim() || typeof type !== 'string' ||
    (customer ? type !== 'CUSTOMER' : !nodeTypes.includes(type)) ||
    typeof latitude !== 'number' || !Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
    typeof longitude !== 'number' || !Number.isFinite(longitude) || Math.abs(longitude) > 180 ||
    (latitude === 0 && longitude === 0)) throw new MapChanged();
  const profile = row.package_name ?? row.pppoe_profiles;
  return {
    id, type: type as MapEntity['type'], latitude, longitude,
    name: String(row.name ?? ''), status: String(row.status ?? '').toLowerCase(),
    address: row.address ? String(row.address) : null,
    ...(customer ? {
      username: String(row.username ?? ''), code: String(row.username ?? ''),
      package: typeof profile === 'string' && profile !== 'Unknown' ? profile : undefined,
      speed: row.speed ? String(row.speed) : undefined,
      odpId: row.odpId ? String(row.odpId) : null, odpName: row.odpName ? String(row.odpName) : undefined,
    } : {
      code: String(row.code ?? ''),
      metadata: { ...(row.metadata as Record<string, unknown>), upstreamId: row.upstreamId ?? null },
    }),
  };
}

// Only advance a source after validating its entire page, including the
// identities. A response lost in transit can then be fetched again safely.
function append(pages: MapPages, source: Source, reply: Reply) {
  const p = reply?.pagination;
  const token = reply?.scopeToken;
  if (reply?.success !== true || typeof token !== 'string' || !token ||
      (pages.scopeToken && token !== pages.scopeToken) ||
      !p || p.page !== source.next || p.limit !== limit || !Number.isSafeInteger(p.total) || p.total < 0 ||
      (source.total !== undefined && p.total !== source.total) ||
      p.totalPages !== Math.ceil(p.total / limit) || p.hasMore !== (p.page < p.totalPages) ||
      !Array.isArray(reply.data) || reply.data.length !== Math.min(limit, p.total - source.points.size)) {
    throw new MapChanged();
  }
  if (source.kind === 'nodes') {
    const canConnect = reply.capabilities?.connections === true;
    if (pages.connections !== undefined && pages.connections !== canConnect) throw new MapChanged();
    pages.connections = canConnect;
  }
  const batch = new Map<string, MapEntity>();
  for (const row of reply.data) {
    if (!row || typeof row !== 'object') throw new MapChanged();
    const item = point(row, source.kind === 'customers');
    const key = item.type + ':' + item.id;
    if (source.points.has(key) || batch.has(key)) throw new MapChanged();
    batch.set(key, item);
  }
  batch.forEach((item, key) => source.points.set(key, item));
  pages.scopeToken = token;
  source.total = p.total;
  source.next++;
  source.complete = !p.hasMore;
}

export async function collectMapPages(pages: MapPages, routerId: string, signal: AbortSignal, progress: (loaded: number) => void) {
  async function read(source: Source): Promise<string | null> {
    const customers = source.kind === 'customers';
    const path = customers ? '/api/customers/with-location' : '/api/network/nodes';
    while (!source.complete && !signal.aborted) {
      const params = new URLSearchParams({ page: String(source.next), limit: String(limit) });
      if (routerId) params.set('routerId', routerId);
      try {
        const reply = await apiAdmin<Reply>(path + '?' + params.toString(), { signal, cache: 'no-store' });
        if (signal.aborted) return null;
        append(pages, source, reply);
        progress(pages.sources.reduce((n, s) => n + s.points.size, 0));
      } catch (error) {
        if (needsMapReset(error)) throw error;
        return (customers ? 'المشتركون' : 'الأجهزة') + '، الصفحة ' + source.next;
      }
    }
    return null;
  }
  const failures = (await Promise.all(pages.sources.map(read))).filter(Boolean);
  return {
    failures,
    points: pages.sources.flatMap(s => [...s.points.values()]),
    total: pages.sources.some(s => s.total === undefined) ? null : pages.sources.reduce((n, s) => n + (s.total ?? 0), 0),
  };
}
