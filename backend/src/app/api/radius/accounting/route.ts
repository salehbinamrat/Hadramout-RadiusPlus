import { disconnectSessions, sessionFields } from '@/server/services/radius/verified-disconnect';
import { dispatchAfterAccounting } from '@/server/services/radius/accounting-dispatch';
import { after, NextRequest, NextResponse } from "next/server";
import { rejectNonLocal } from '@/server/middleware/internal-only';
import { prisma } from "@/server/db/client";
import { isIP } from "node:net";
import { sendDisconnectRequest } from "@/server/services/radius/coa.service";
import { readVoucherUsageSnapshot } from "@/server/services/radius/radacct-retention";
import {
  aggregateSessionsIdempotently,
  storedUsageDurationToSeconds,
  toNonNegativeBigInt,
  type AccountingPacketSample,
} from "@/lib/radius-quota";

/**
 * RADIUS Accounting Hook — Hadramout RADIUS (P0 Idempotent 64-bit Engine)
 * Called by FreeRADIUS REST module for every accounting packet:
 *  - Start, Interim-Update (Alive), Stop
 *
 * Aggregates usage idempotently using 64-bit BigInt (octets + gigawords) and
 * enforces voucher quota/duration limits in real time via CoA Disconnect.
 */
export async function POST(request: NextRequest) {
  const blocked = rejectNonLocal(request);
  if (blocked) return blocked;

  try {
    const body = await request.json();
    if (body?.traceVersion === '1' && typeof body.username === 'string') {
      body.username = decodeURIComponent(body.username);
      const { linkAccounting } = await import('@/server/services/radius/attempts');
      await linkAccounting(prisma,body);
    }
    const {
      username,
      statusType,
    } = body;

    if (!username || !statusType) {
      return new NextResponse(null, { status: 204 });
    }

    const normalizedStatus = String(statusType).toLowerCase();

    // The traced site has already persisted SQL accounting. A slow or lost
    // Disconnect response must not delay the NAS Accounting-Response.
    const traced = body.traceVersion === '1';
    const retryPause = async () => {
      const { retryPausedSession } = await import('@/server/services/voucher-access');
      await retryPausedSession(username);
    };
    const checkPause = async () => {
      if (traced) after(() => dispatchAfterAccounting('pause:' + username, retryPause));
      else await retryPause();
    };
    if (normalizedStatus === "start") {
      const held = await prisma.hotspotVoucher.findUnique({where:{code:username},select:{pausedAt:true}});
      if (held?.pausedAt) {
        await checkPause();
      }
      return new NextResponse(null, { status: 204 });
    }

    if (
      normalizedStatus === "stop" ||
      normalizedStatus === "interim-update" ||
      normalizedStatus === "alive"
    ) {
      // Check if this username belongs to a limited hotspot voucher
      const voucher = await prisma.hotspotVoucher.findUnique({
        where: { code: username },
        select: {
          id: true,
          code: true, routerId:true, createdAt:true,
          status: true, pausedAt: true,
          updatedAt: true,
          profile: {
            select: {
              usageQuota: true,
              updatedAt: true,
              usageDuration: true,
              usageDurationUnit: true,
            },
          },
        },
      });

      if (voucher?.pausedAt && normalizedStatus === 'stop' && body.traceVersion === '1' &&
          typeof body.nasIp === 'string' && isIP(body.nasIp) === 4 &&
          typeof body.uniqueSessionId === 'string' && /^[0-9a-f]{32}$/i.test(body.uniqueSessionId)) {
        // Confirm only a persisted Stop for this pause and only once every session has closed.
        await prisma.$executeRaw`
          UPDATE hotspot_vouchers v
          JOIN radacct r ON r.username=v.code AND r.acctuniqueid=${body.uniqueSessionId}
            AND r.nasipaddress=${body.nasIp} AND r.acctstoptime IS NOT NULL
          SET v.disconnectState='confirmed'
          WHERE v.id=${voucher.id} AND v.pausedAt=${voucher.pausedAt} AND v.pauseAttempt IS NULL
            AND v.disconnectState IN ('pending','awaiting_stop')
            AND r.acctstarttime>=v.createdAt
            AND NOT EXISTS (SELECT 1 FROM radacct a WHERE a.username=v.code AND a.acctstoptime IS NULL)`;
      }
      if (voucher?.pausedAt && normalizedStatus !== 'stop') {
        await checkPause();
        return new NextResponse(null, {status:204});
      }
      if (voucher) {
        const quotaLimit =
          voucher.profile.usageQuota !== null && voucher.profile.usageQuota !== undefined
            ? toNonNegativeBigInt(voucher.profile.usageQuota)
            : null;
        const durationLimit = storedUsageDurationToSeconds(
          voucher.profile.usageDuration,
          voucher.profile.usageDurationUnit,
        );

        if ((quotaLimit !== null && quotaLimit > 0n) || (durationLimit !== null && durationLimit > 0)) {
          const { radacctRows, archivedUsage } = await readVoucherUsageSnapshot(voucher.code);

          const samples: AccountingPacketSample[] = radacctRows.map((row) => ({
            sessionKey: row.acctuniqueid || row.acctsessionid,
            inputOctets: row.acctinputoctets ?? 0n,
            outputOctets: row.acctoutputoctets ?? 0n,
            sessionTimeSeconds: row.acctsessiontime ?? 0,
          }));

          // FreeRADIUS SQL accounting executes before REST. Use only persisted session identities
          // so delayed packets with ambiguous IDs cannot be counted a second time here.
          const totals = aggregateSessionsIdempotently(samples);
          const cumulativeBytes = totals.totalBytes + archivedUsage.archivedTotalBytes;
          const cumulativeDuration = totals.totalSessionTimeSeconds + archivedUsage.archivedSessionTime;
          const quotaExhausted = quotaLimit !== null && quotaLimit > 0n && cumulativeBytes >= quotaLimit;
          const durationExhausted =
            durationLimit !== null && durationLimit > 0 && cumulativeDuration >= durationLimit;

          if (quotaExhausted || durationExhausted) {

            // Compare the card and profile versions used by the usage decision.
            // A concurrent renewal must not be overwritten by stale accounting.
            const expiryWhere = { id: voucher.id, status: voucher.status, updatedAt: voucher.updatedAt,
              profile: { updatedAt: voucher.profile.updatedAt } };
            if (voucher.status === 'EXPIRED') {
              // Retry CoA for already-expired cards without rewriting their status.
              const current = await prisma.hotspotVoucher.findFirst({ where: expiryWhere, select: { id: true } });
              if (!current) return NextResponse.json({ error: 'Voucher changed; retry accounting' }, { status: 503 });
            } else {
              const updated = await prisma.hotspotVoucher.updateMany({
                where: expiryWhere,
                data: { status: 'EXPIRED' },
              });
              if (updated.count !== 1) return NextResponse.json({ error: 'Voucher changed; retry accounting' }, { status: 503 });
            }

            // Actively disconnect ongoing session on Interim-Update / Alive and log verified NAS ACK/NAK
            if (normalizedStatus === "interim-update" || normalizedStatus === "alive") {
              const enforceExpiry = async () => {
                const sessions = await prisma.radacct.findMany({
                  where: { username: voucher.code, acctstoptime: null },
                  orderBy: { radacctid: 'asc' }, select: sessionFields,
                });
                const acknowledged = await disconnectSessions({
                  voucherId: voucher.id, username: voucher.code, routerId: voucher.routerId, createdAt: voucher.createdAt,
                }, sendDisconnectRequest, async () => {
                  if (await prisma.pppoeUser.findUnique({ where: { username: voucher.code }, select: { id: true } }))
                    return false;
                  const current = await prisma.hotspotVoucher.findFirst({
                    where: { id: voucher.id, code: voucher.code, routerId: voucher.routerId,
                      status: 'EXPIRED', pausedAt: null, profile: { updatedAt: voucher.profile.updatedAt } },
                    select: { code: true },
                  });
                  return current?.code === voucher.code;
                }, sessions);
                const unconfirmed = sessions.length - acknowledged;
                if (unconfirmed) {
                  console.warn(`[ACCOUNTING] Disconnect unconfirmed for ${unconfirmed} session(s); next interim can retry`);
                  return false;
                }
                return true;
              };
              if (traced) {
                after(() => dispatchAfterAccounting('quota:' + voucher.id, enforceExpiry));
              } else if (!await enforceExpiry()) {
                return NextResponse.json({ error: 'Disconnect not confirmed' }, { status: 503 });
              }
            }
          }
        }
      }
    }

    return new NextResponse(null, { status: 204 });
  } catch (error: any) {
    console.error('[ACCOUNTING] تعذر التحقق من الاستهلاك');
    return NextResponse.json({ error: "Accounting verification unavailable" }, { status: 503 });
  }
}
