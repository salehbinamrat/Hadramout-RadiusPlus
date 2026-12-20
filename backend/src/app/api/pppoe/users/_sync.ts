import { RouterOSAPI } from 'node-routeros';
import { NextResponse } from 'next/server';
import { canAccessRouter, type OperatorScope } from '@/server/auth/tenant-scope';
import { prisma } from '@/server/db/client';
import { subscriberRouterEvidence } from '@/server/services/radius/access-policy';

export function syncJson(body: unknown, init?: { status: number }) {
  return NextResponse.json(body, { ...init, headers: { 'Cache-Control': 'private, no-store' } });
}

export function syncForbidden() {
  return syncJson({ success: false, error: 'Forbidden' }, { status: 403 });
}

export const syncRouterSelect = {
  id: true, name: true, nasname: true, ipAddress: true, authMode: true, isActive: true,
  type: true, username: true, password: true, port: true,
} as const;

/** Never send device credentials to an inactive, changed or ambiguously assigned address. */
export async function syncRouter(scope: OperatorScope, routerId: string) {
  if (!canAccessRouter(scope, routerId)) return null;
  const router = await prisma.router.findUnique({ where: { id: routerId }, select: syncRouterSelect });
  if (!router || router.id !== routerId || !router.isActive || router.type !== 'mikrotik' ||
      !router.username || !router.password) return null;
  const evidence = await subscriberRouterEvidence(prisma, [router]);
  return evidence.get(routerId)?.liveHost ? router : null;
}

export type SyncRouter = NonNullable<Awaited<ReturnType<typeof syncRouter>>>;

// Username uniqueness is global. Check only the candidate names, never expose another NAS's records.
export async function existingSyncUsers(names: string[]) {
  const owners = new Map<string, string | null>();
  for (let i = 0; i < names.length; i += 500) {
    const rows = await prisma.pppoeUser.findMany({
      where: { username: { in: names.slice(i, i + 500) } },
      select: { username: true, routerId: true },
    });
    for (const row of rows) owners.set(row.username.toLowerCase(), row.routerId);
  }
  return owners;
}

export async function readSyncAccounts<T>(router: SyncRouter, password: string, fields: string): Promise<T[]> {
  const api = new RouterOSAPI({
    host: router.ipAddress || router.nasname,
    port: router.port || 8728,
    user: router.username || '',
    password,
    timeout: 15,
  });
  api.on('error', () => console.error('[PPP_SYNC] Router connection failed'));
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      api.connect(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Connection timeout')), 20000);
      }),
    ]);
    return (await api.write('/ppp/secret/print', ['=.proplist=' + fields])) as T[];
  } finally {
    clearTimeout(timer);
    try { await api.close(); } catch { /* connection may already be closed */ }
  }
}
