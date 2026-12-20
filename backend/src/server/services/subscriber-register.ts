import type { Prisma } from '@prisma/client';
import { yemenPhoneVariants } from '@/lib/yemen-phone';
import { installerUserWhere, parseInstallerFilter } from '@/server/services/installer.service';
import { resolveOnlineUsernames, type OnlineCheckUser } from '@/server/services/radius/online-status.service';

export interface SubscriberFilters {
  scopeWhere: Record<string, unknown>;
  status?: string | null;
  search?: string | null;
  profileId?: string | null;
  routerId?: string | null;
  areaId?: string | null;
  installerId?: string | null;
  session?: string | null;
  paymentStatus?: string | null;
}

export function allowFleetStatus(isGlobal: boolean, routerId?: string | null) {
  return isGlobal && (!routerId || routerId === 'all' || routerId === 'global');
}

export const unpaid: Prisma.invoiceWhereInput = { status: { in: ['PENDING', 'OVERDUE'] } };

export function validSubscriberFilters(session: string | null, payment: string | null) {
  return (!session || ['online', 'offline'].includes(session)) &&
    (!payment || ['paid', 'unpaid', 'isolated'].includes(payment));
}

/** Shared by the paginated list and its full export. The operator constraint
 * always remains a separate AND clause, including for unassigned devices. */
export function subscriberWhere(params: SubscriberFilters): Prisma.pppoeUserWhereInput {
  const q = params.search?.trim();
  const phones = q ? yemenPhoneVariants(q) : [];
  return {
    AND: [params.scopeWhere, ...(params.paymentStatus === 'isolated' ? [{ status: 'isolated' }] : [])],
    status: params.status || { notIn: ['stop', 'pending_approval', 'rejected'] },
    ...(q ? { OR: [
      { username: { contains: q } }, { name: { contains: q } }, { phone: { contains: q } },
      ...(phones.length ? [{ phone: { in: phones } }] : []), { customerId: { contains: q } },
    ] } : {}),
    ...(params.profileId ? { profileId: params.profileId } : {}),
    ...(params.routerId ? { routerId: params.routerId } : {}),
    ...(params.areaId ? { areaId: params.areaId } : {}),
    ...installerUserWhere(parseInstallerFilter(params.installerId)),
    ...(params.paymentStatus === 'paid' ? { invoices: { none: unpaid } } : {}),
    ...(params.paymentStatus === 'unpaid' ? { invoices: { some: unpaid } } : {}),
  };
}

// Session state combines accounting and live local-auth routers. Resolve it
// against the matching identities before slicing, without fetching full records.
export async function filterBySession<T extends OnlineCheckUser & { status: string }>(users: T[], filter: string, isGlobal: boolean) {
  const matches: T[] = [];
  for (let i = 0; i < users.length; i += 10000) {
    const batch = users.slice(i, i + 10000);
    const online = await resolveOnlineUsernames(batch.filter(u => u.status !== 'stop'), isGlobal);
    matches.push(...batch.filter(u => online.has(u.username) === (filter === 'online')));
  }
  return matches;
}

// Opt in to new columns deliberately. Authentication secrets, device tokens,
// referral keys and document URLs must never travel with the register.
export const subscriberFields = {
  id: true, username: true, customerId: true, pppoeCustomerId: true, name: true,
  phone: true, email: true, address: true, latitude: true, longitude: true,
  profileId: true, routerId: true, areaId: true, status: true, approvalStatus: true,
  ipAddress: true, macAddress: true, comment: true, connectionType: true,
  createdAt: true, updatedAt: true, expiredAt: true, installDate: true,
  syncedToRadius: true, lastSyncAt: true, subscriptionType: true, lastPaymentDate: true,
  snapshotMonthlyPrice: true, billingDay: true, autoIsolationEnabled: true,
  postpaidIsolirMode: true, balance: true, autoRenewal: true, followRoad: true,
  odp: true, discount: true, discountNote: true, registeredByTechnicianId: true, installerId: true,
} as const satisfies Prisma.pppoeUserSelect;

export const subscriberReceipt = {
  id: true, username: true, customerId: true, name: true, status: true, approvalStatus: true,
  profileId: true, routerId: true, areaId: true, autoRenewal: true, syncedToRadius: true, updatedAt: true,
} as const satisfies Prisma.pppoeUserSelect;

/** Reject Prisma input operations in fields intended for scalar form values. */
export function validSubscriberBody(body: unknown): boolean {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
  const fields = body as Record<string, unknown>;
  for (const key of ['id', 'username', 'password', 'profileId', 'areaId', 'routerId', 'installerId',
    'pppoeCustomerId', 'registeredByTechnicianId', 'name', 'phone', 'email', 'address', 'ipAddress',
    'macAddress', 'comment', 'status', 'subscriptionType', 'postpaidIsolirMode', 'idCardNumber',
    'idCardPhoto', 'discountNote', 'connectionType', 'expiredAt', 'registeredAt', 'installDate', 'odp']) {
    if (fields[key] != null && typeof fields[key] !== 'string') return false;
  }
  for (const key of ['autoRenewal', 'autoIsolationEnabled', 'followRoad', 'forceSyncMikrotik',
    'createPppSecret', 'noPppoeAccount', 'pendingApproval']) {
    if (fields[key] !== undefined && typeof fields[key] !== 'boolean') return false;
  }
  for (const key of ['billingDay', 'discount', 'latitude', 'longitude', 'installationFee']) {
    if (fields[key] != null && !['number', 'string'].includes(typeof fields[key])) return false;
  }
  if (fields.status && !['active', 'isolated', 'blocked', 'stop'].includes(String(fields.status))) return false;
  const photos = fields.installationPhotos;
  return photos == null || (Array.isArray(photos) && photos.every(item => typeof item === 'string'));
}
