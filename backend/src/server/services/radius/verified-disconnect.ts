import { isIP } from 'node:net';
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

// Coalesce simultaneous quota, pause and retry requests across backend workers.
// Use the immutable local accounting row, never a user name or a client-supplied key.
// The lease outlives both radclient attempts. Only its owner may extend it after ACK.
async function claimVoucherDisconnect(id: bigint) {
  const jobKey = 'card_dc_' + id;
  const acquiredAt = new Date();
  const data = {
    ownerToken: crypto.randomUUID(),
    acquiredAt,
    expiresAt: new Date(acquiredAt.getTime() + 30_000),
  };
  const created = await prisma.cronLock.createMany({ data: [{ jobKey, ...data }], skipDuplicates: true });
  if (!created.count) {
    const won = await prisma.cronLock.updateMany({
      where: { jobKey, expiresAt: { lte: acquiredAt } }, data,
    });
    if (!won.count) {
      const previous = await prisma.cronLock.findUnique({
        where: { jobKey }, select: { ownerToken: true, expiresAt: true },
      });
      return previous && previous.expiresAt > acquiredAt && previous.ownerToken.startsWith('ack:')
        ? 'ack' : 'pending';
    }
  }
  return { jobKey, ownerToken: data.ownerToken };
}

async function sendForVoucher(
  voucherId: string, routerId: string, row: SessionRow,
  dispatch: () => ReturnType<typeof sendDisconnectRequest>,
) {
  const claim = await claimVoucherDisconnect(row.radacctid);
  if (typeof claim === 'string') return claim === 'ack';
  let acknowledged = false;
  try {
    acknowledged = (await dispatch()).success;
  } catch { /* No positive response. Leave all accounting counters intact. */ }
  if (acknowledged) {
    await prisma.cronLock.updateMany({
      where: claim, data: { ownerToken: 'ack:' + claim.ownerToken, expiresAt: new Date(Date.now() + 300_000) },
    });
  }
  // A Stop can arrive during transport. Do not drop either piece of evidence.
  await prisma.radiusAttempt.updateMany({
    where: { voucherId, routerId, sourceIp: row.nasipaddress, sessionKey: row.acctuniqueid, outcome: 'ACCEPT' },
    data: { disconnectAck: acknowledged },
  });
  return acknowledged;
}

export async function disconnectSessions(target: DisconnectTarget, send: typeof sendDisconnectRequest, current: () => Promise<boolean>,
  selected?: SessionRow[], acknowledged?: Set<bigint>) {
  const live = openSessions(target.username);
  const sessions = selected ?? await prisma.radacct.findMany({
    where: live, orderBy: { radacctid: 'asc' }, take: 32, select: sessionFields,
  });
  let confirmed = 0;
  for (const row of sessions) {
    if (!row.acctsessionid || row.username !== target.username || (row.acctstarttime && row.acctstarttime < target.createdAt) ||
        /^(hs-sync-|mt-sync-)/.test(row.acctsessionid)) continue;
    const ip = row.nasipaddress;
    if (target.voucherId && (!row.acctuniqueid || !row.acctstarttime ||
        !/^[a-zA-Z0-9_.@+-]{1,64}$/.test(target.username) ||
        !/^[a-zA-Z0-9_.:+-]{1,64}$/.test(row.acctsessionid) ||
        isIP(ip) !== 4 || !row.radacctid)) continue;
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
      const dispatch = () => send({ username: target.username, acctSessionId: row.acctsessionid, nasIpAddress: ip,
        nasSecret, framedIpAddress: target.voucherId && !isIP(row.framedipaddress) ? undefined : row.framedipaddress || undefined });
      if (target.voucherId) {
        // RFC 5176 ACK confirms the NAS decision. Only accounting supplies final usage.
        if (await sendForVoucher(target.voucherId, router.id, row, dispatch)) {
          confirmed++;
          acknowledged?.add(row.radacctid);
        }
        continue;
      }
      if (!(await dispatch()).success) continue;
      confirmed++;
      await prisma.radacct.updateMany({ where: { ...identity, radacctid: row.radacctid, acctuniqueid: row.acctuniqueid },
        data: { acctstoptime: new Date(), acctterminatecause: 'Admin-Reset' } });
    } catch { /* Keep unconfirmed sessions open for a targeted retry. */ }
  }
  return confirmed;
}

// Both administrative APIs resolve operator scope before calling this helper.
// Access to a secondary NAS by itself never grants control over another owner's stock.
export async function disconnectSelectedVoucher(routerId: string, row: SessionRow, send: typeof sendDisconnectRequest) {
  const card = await prisma.hotspotVoucher.findUnique({
    where: { code: row.username }, select: { id: true, code: true, routerId: true, createdAt: true, updatedAt: true },
  });
  if (!card || card.code !== row.username || card.routerId !== routerId) return false;
  const count = await disconnectSessions({
    voucherId: card.id, username: card.code, routerId, createdAt: card.createdAt,
  }, send, async () => {
    if (await prisma.pppoeUser.findUnique({ where: { username: card.code }, select: { id: true } })) return false;
    return Boolean(await prisma.hotspotVoucher.findFirst({
      where: { id: card.id, routerId, updatedAt: card.updatedAt, code: card.code }, select: { id: true },
    }));
  }, [row]);
  return count === 1;
}
