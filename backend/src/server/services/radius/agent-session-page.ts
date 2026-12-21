import { isIP } from 'node:net';
import { Prisma, type PrismaClient } from '@prisma/client';
import { onlineRouterSelect, subscriberNasAddresses } from './access-policy';

export type AgentSessionRow = {
  radacctid: bigint; username: string; nasipaddress: string; nasportid: string | null;
  framedipaddress: string; callingstationid: string; calledstationid: string; acctsessionid: string;
  acctstarttime: Date | null; acctsessiontime: number | bigint | null;
  acctinputoctets: bigint | null; acctoutputoctets: bigint | null;
  expiresAt: Date | null; profileName: string; routerName: string;
  qty?: bigint; up?: string | null; down?: string | null;
};

export class SessionPageChanged extends Error {}
export class SessionScopeUnavailable extends Error {}

type Options = {
  version?: number;
  search?: string;
  after?: string;
  totals?: boolean;
};

// SQL sorts NULL starts last. Keep these rows reachable across page boundaries.
function afterAnchor(id: bigint, start: Date | null) {
  return start === null
    ? Prisma.sql`WHERE s.acctstarttime IS NULL AND s.radacctid < ${id}`
    : Prisma.sql`WHERE s.acctstarttime < ${start} OR s.acctstarttime IS NULL
        OR (s.acctstarttime = ${start} AND s.radacctid < ${id})`;
}

// The legacy GET still uses numbered pages. The portal and mobile app use
// keyset pagination and totals over the entire authorized search result.
export async function readAgentSessions(
  db: PrismaClient, agentId: string, page: number, limit: number, options: Options = {},
): Promise<{ rows: AgentSessionRow[]; partial: boolean }> {
  return db.$transaction(async tx => {
    const agent = await tx.agent.findUnique({
      where: { id: agentId },
      select: { id: true, isActive: true, sessionVersion: true, router: { select: onlineRouterSelect } },
    });
    if (!agent?.isActive || agent.id !== agentId ||
        (options.version !== undefined && agent.sessionVersion !== options.version)) {
      if (options.version !== undefined) throw new SessionScopeUnavailable();
      return { rows: [], partial: false };
    }
    const addresses = await subscriberNasAddresses(tx, agent.router);
    if (!agent.router || !addresses.length) {
      if (options.totals) throw new SessionScopeUnavailable();
      return { rows: [], partial: true };
    }
    const partial = [agent.router.nasname, agent.router.ipAddress]
      .some(ip => isIP(ip) && !addresses.includes(ip));

    // Match the RADIUS access policy. A shared username or a shared NAS alias
    // cannot prove which account owns a session. Keep indexable equality too.
    const term = options.search;
    const search = term ? Prisma.sql`AND (LOCATE(${term},a.username)>0
      OR LOCATE(${term},a.framedipaddress)>0 OR LOCATE(${term},a.callingstationid)>0)` : Prisma.empty;
    const source = Prisma.sql`FROM radacct a
      JOIN hotspot_vouchers v ON v.code=a.username AND BINARY v.code=BINARY a.username
      WHERE v.agentId=${agentId} AND v.routerId=${agent.router.id}
        AND a.nasipaddress IN (${Prisma.join(addresses)}) AND a.acctstoptime IS NULL
        AND a.acctsessionid NOT LIKE 'hs-sync-%' AND a.acctsessionid NOT LIKE 'mt-sync-%'
        AND NOT EXISTS (SELECT 1 FROM pppoe_users u WHERE u.username=a.username)
        ${search}`;

    let cursor = Prisma.empty;
    if (options.after) {
      const id = BigInt(options.after);
      const [anchor] = await tx.$queryRaw<Array<{ acctstarttime: Date | null }>>`
        SELECT a.acctstarttime ${source} AND a.radacctid=${id}`;
      if (!anchor) throw new SessionPageChanged();
      cursor = afterAnchor(id, anchor.acctstarttime);
    }

    // Narrow rows for the sort and window. Read names, MACs and NAS metadata
    // only for the selected page. A missing counter is not evidence of zero.
    const aggregates = options.totals ? Prisma.sql`,
      COUNT(*) OVER () AS qty,
      CASE WHEN COUNT(a.acctinputoctets) OVER () = COUNT(*) OVER ()
        THEN CAST(SUM(a.acctinputoctets) OVER () AS CHAR) END AS up,
      CASE WHEN COUNT(a.acctoutputoctets) OVER () = COUNT(*) OVER ()
        THEN CAST(SUM(a.acctoutputoctets) OVER () AS CHAR) END AS down` : Prisma.empty;
    const rows = await tx.$queryRaw<AgentSessionRow[]>`
      SELECT a.radacctid,a.username,a.nasipaddress,a.nasportid,a.framedipaddress,a.callingstationid,
        a.calledstationid,a.acctsessionid,a.acctstarttime,a.acctsessiontime,a.acctinputoctets,a.acctoutputoctets,
        v.expiresAt,p.name AS profileName,r.name AS routerName
        ${options.totals ? Prisma.sql`,w.qty,w.up,w.down` : Prisma.empty}
      FROM (
        SELECT s.* FROM (
          SELECT a.radacctid,a.acctstarttime ${aggregates} ${source}
        ) s ${cursor}
        ORDER BY s.acctstarttime DESC,s.radacctid DESC
        LIMIT ${limit + 1} OFFSET ${(page - 1) * limit}
      ) w
      JOIN radacct a ON a.radacctid=w.radacctid
      JOIN hotspot_vouchers v ON v.code=a.username
      JOIN nas r ON r.id=v.routerId
      JOIN hotspot_profiles p ON p.id=v.profileId
      ORDER BY w.acctstarttime DESC,w.radacctid DESC`;
    if (options.after && !rows.length) throw new SessionPageChanged();
    return { rows, partial };
  }, { isolationLevel: 'RepeatableRead' });
}

// Existing server callers only need the rows and the extra record for hasMore.
export async function agentSessionPage(db: PrismaClient, agentId: string, page: number, limit: number) {
  return (await readAgentSessions(db, agentId, page, limit)).rows;
}
