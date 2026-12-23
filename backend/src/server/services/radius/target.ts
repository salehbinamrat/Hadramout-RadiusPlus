import type { OperatorScope } from '@/server/auth/tenant-scope';
import { buildPppoeScopeWhere } from '@/server/auth/tenant-scope';
import { prisma } from '@/server/db/client';

type Target = { id: string; authMode: string; nasname: string; ipAddress: string | null };

/** Never guess a NAS from the number of routers in the operator's list. */
export function radiusTargets<T extends Target>(routers: readonly T[]) {
  const result = new Map<string,T>();
  const ambiguous = new Set<string>();
  for (const router of routers) {
    if (router.authMode !== 'radius') continue;
    for (const ip of [router.nasname,router.ipAddress]) {
      if (!ip || ambiguous.has(ip)) continue;
      if (result.has(ip) && result.get(ip)?.id !== router.id) {
        ambiguous.add(ip);
        result.delete(ip);
      } else result.set(ip,router);
    }
  }
  return result;
}

export async function sessionOwner(scope:OperatorScope, routerId:string, username:string) {
  const customers = buildPppoeScopeWhere(scope,routerId);
  if (!customers.allowed) return null;
  const ppp = await prisma.pppoeUser.findFirst({ where:{...customers.where,username},select:{id:true} });
  if (ppp) {
    // An overlapping card must never be disconnected via the PPPoE write path.
    if (await prisma.hotspotVoucher.findUnique({where:{code:username},select:{id:true}})) return null;
    return 'pppoe';
  }
  const card = await prisma.hotspotVoucher.findFirst({ where:{code:username,routerId},select:{id:true} });
  return card ? 'hotspot' : null;
}
