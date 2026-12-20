import {isIP} from 'node:net';
import type {PrismaClient} from '@prisma/client';

// The packet source is resolved by FreeRADIUS after authenticating the NAS.
// A configured address reused by two clients cannot identify an assigned account.
export async function assignedNasAllowed(db: Pick<PrismaClient,'router'>, owner:string|null, source?:string) {
  if(!source || !isIP(source))return false;
  const matches=await db.router.findMany({
    where:{OR:[{nasname:source},{ipAddress:source}]},
    select:{id:true,isActive:true,authMode:true},take:2,
  });
  if(matches.length!==1)return false;
  const router=matches[0];
  return router.isActive && router.authMode==='radius' && (owner===null||router.id===owner);
}

type SubscriberRouter = {
  id: string; nasname: string; ipAddress: string; authMode: string; isActive: boolean;
};

/** A username can survive a move between networks. Validate both aliases against
 * all configured clients, including assignments outside the reader's scope. */
export async function subscriberNasAddresses(
  db: Pick<PrismaClient, 'router'>,
  router: SubscriberRouter | null,
): Promise<string[]> {
  if (!router?.isActive || router.authMode !== 'radius') return [];
  const aliases = [...new Set([router.nasname, router.ipAddress])];
  const allowed = await Promise.all(aliases.map(ip => assignedNasAllowed(db, router.id, ip)));
  return aliases.filter((_, index) => allowed[index]);
}

type Subscription={status:string;expiredAt:Date|null;autoIsolationEnabled:boolean};
export function subscriptionAccess(user:Subscription,now:Date) {
  const status=user.status.toLowerCase();
  if(status==='isolated')return 'isolation';
  if(status!=='active')return 'reject';
  if(user.autoIsolationEnabled && user.expiredAt && user.expiredAt<=now)return 'reject';
  return 'ordinary';
}
