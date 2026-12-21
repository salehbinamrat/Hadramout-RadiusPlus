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
  return matches.length === 1 && matchesNasOwner(matches[0], owner);
}

export function matchesNasOwner(
  router: Pick<SubscriberRouter, 'id' | 'isActive' | 'authMode'>, owner: string | null,
) {
  return router.isActive && router.authMode === 'radius' && (owner === null || router.id === owner);
}

export const onlineRouterSelect = {
  id: true, nasname: true, ipAddress: true, authMode: true, isActive: true,
} as const;
export type SubscriberRouter = {
  id: string; nasname: string; ipAddress: string; authMode: string; isActive: boolean;
};
type RouterEvidence = { addresses: string[]; liveHost: string | null };

/** Resolve aliases once per batch. An assignment outside the operator's scope
 * (even an inactive one) can make an address ambiguous. Never use shortname. */
export async function subscriberRouterEvidence(
  db: Pick<PrismaClient, 'router'>,
  routers: SubscriberRouter[],
): Promise<Map<string, RouterEvidence>> {
  const result = new Map<string, RouterEvidence>();
  const assigned = new Map(routers.filter(r => r.isActive).map(r => [r.id, r]));
  const aliases = [...new Set([...assigned.values()].flatMap(r => [r.nasname, r.ipAddress]).filter(Boolean))];
  if (!aliases.length) return result;
  const matches = await db.router.findMany({
    where: { OR: [{ nasname: { in: aliases } }, { ipAddress: { in: aliases } }] },
    select: onlineRouterSelect,
  });
  const owners = new Map<string, string | null>();
  for (const row of matches) {
    for (const address of new Set([row.nasname, row.ipAddress])) {
      if (!address) continue;
      const key = address.trim().toLowerCase();
      owners.set(key, owners.has(key) ? null : row.id);
    }
  }
  for (const row of matches) {
    const router = assigned.get(row.id);
    if (!router || !row.isActive || router.authMode !== row.authMode ||
        row.nasname !== router.nasname || row.ipAddress !== router.ipAddress) continue;
    const unique = (address: string) => !!address && owners.get(address.toLowerCase()) === row.id;
    const addresses = row.authMode === 'radius'
      ? [...new Set([row.nasname, row.ipAddress])].filter(a => isIP(a) && unique(a))
      : [];
    const host = row.ipAddress || row.nasname;
    const liveHost = row.authMode === 'local' ? (unique(host) ? host : null)
      : addresses.includes(host) ? host : null;
    result.set(row.id, { addresses, liveHost });
  }
  return result;
}

export async function subscriberNasAddresses(
  db: Pick<PrismaClient, 'router'>, router: SubscriberRouter | null,
): Promise<string[]> {
  if (!router?.isActive || router.authMode !== 'radius') return [];
  return (await subscriberRouterEvidence(db, [router])).get(router.id)?.addresses ?? [];
}

type Subscription={status:string;expiredAt:Date|null;autoIsolationEnabled:boolean};
export function subscriptionAccess(user:Subscription,now:Date) {
  const status=user.status.toLowerCase();
  if(status==='isolated')return 'isolation';
  if(status!=='active')return 'reject';
  if(user.autoIsolationEnabled && user.expiredAt && user.expiredAt<=now)return 'reject';
  return 'ordinary';
}

// A promise for optional credit or a plan change cannot extend service.
// Promise rows deliberately have no invoice FK, so verify owner and type.
export const serviceInvoiceTypes = ['MONTHLY', 'RENEWAL', 'INSTALLATION'] as const;

type PromiseStore = Pick<PrismaClient, 'paymentPromise' | 'invoice'>;
export async function hasServicePromise(db: PromiseStore, userId: string, now: Date) {
  const promise = await db.paymentPromise.findFirst({
    where: { pppoeUserId: userId, status: 'active', promiseDate: { gt: now } },
    select: { invoiceId: true }, orderBy: [{ promiseDate: 'desc' }, { id: 'asc' }],
  });
  if (!promise) return false;
  if (promise.invoiceId === null) return true;
  return !!await db.invoice.findFirst({
    where: {
      id: promise.invoiceId, userId, invoiceType: { in: [...serviceInvoiceTypes] },
      status: { in: ['PENDING', 'OVERDUE'] }, paidAt: null,
    },
    select: { id: true },
  });
}

/** Only extend expired active service. Administrative holds always take precedence. */
export async function effectiveSubscriptionAccess(
  db: PromiseStore, user: Subscription & { id: string }, now: Date,
) {
  const access = subscriptionAccess(user, now);
  if (access === 'reject' && user.status === 'active' && await hasServicePromise(db, user.id, now)) return 'ordinary';
  return access;
}
