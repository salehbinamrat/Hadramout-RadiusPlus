import type { Prisma } from '@prisma/client';
import { prisma } from '@/server/db/client';
import { decryptSecret } from '@/server/crypto/secret-vault';
import type { sendDisconnectRequest } from './coa.service';

const openSessions = (username: string) => ({ username, acctstoptime: null });
export const sessionFields = {
  radacctid: true, acctuniqueid: true, username: true, nasipaddress: true,
  acctsessionid: true, framedipaddress: true, acctstarttime: true,
} as const;
type SessionRow = Prisma.radacctGetPayload<{ select: typeof sessionFields }>;
type DisconnectTarget = { voucherId?: string; username: string; routerId: string | null; createdAt: Date };

export async function disconnectSessions(target: DisconnectTarget, send: typeof sendDisconnectRequest, current: () => Promise<boolean>, selected?: SessionRow[]) {
  const live = openSessions(target.username);
  const sessions = selected ?? await prisma.radacct.findMany({
    where: live, orderBy: { radacctid: 'asc' }, take: 32, select: sessionFields,
  });
  let confirmed = 0;
  for (const row of sessions) {
    if (!row.acctsessionid || row.username !== target.username || (row.acctstarttime && row.acctstarttime < target.createdAt) ||
        /^(hs-sync-|mt-sync-)/.test(row.acctsessionid)) continue;
    const ip = row.nasipaddress;
    const routers = await prisma.router.findMany({
      where: { OR: [{ nasname: ip }, { ipAddress: ip }] }, take: 2,
      select: { id: true, authMode: true, isActive: true, secret: true },
    });
    const router = routers[0];
    if (routers.length !== 1 || !router?.secret || !router.isActive || router.authMode !== 'radius') continue;
    if (target.routerId && target.routerId !== router.id) {
      if (!target.voucherId || !await prisma.voucherRadiusGrant.findFirst({
        where: { voucherId: target.voucherId, ownerId: target.routerId, routerId: router.id },
        select: { voucherId: true },
      })) continue;
    }
    const identity = { ...live, acctsessionid: row.acctsessionid, nasipaddress: ip };
    // One fresh read proves both uniqueness and ownership, including case-sensitive identifiers.
    const matches = await prisma.radacct.findMany({ where: identity, take: 2, select: sessionFields });
    const fresh = matches[0];
    if (matches.length !== 1 || fresh.radacctid !== row.radacctid || fresh.acctuniqueid !== row.acctuniqueid ||
        fresh.username !== row.username || fresh.acctsessionid !== row.acctsessionid || fresh.nasipaddress !== ip ||
        fresh.framedipaddress !== row.framedipaddress || fresh.acctstarttime?.getTime() !== row.acctstarttime?.getTime()) continue;
    if (!await current()) break;
    try {
      const nasSecret = decryptSecret(router.secret);
      if (!nasSecret) continue;
      const result = await send({ username: target.username, acctSessionId: row.acctsessionid, nasIpAddress: ip,
        nasSecret, framedIpAddress: row.framedipaddress || undefined });
      if (!result.success) continue;
      confirmed++;
      await prisma.radacct.updateMany({ where: { ...identity, radacctid: row.radacctid, acctuniqueid: row.acctuniqueid },
        data: { acctstoptime: new Date(), acctterminatecause: 'Admin-Reset' } });
    } catch { /* Keep unconfirmed sessions open for a targeted retry. */ }
  }
  return confirmed;
}
