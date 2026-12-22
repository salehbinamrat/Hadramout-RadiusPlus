import { decryptSecret } from '@/server/crypto/secret-vault';
import { NextRequest, NextResponse } from "next/server";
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

    if (normalizedStatus === "start") {
      const held = await prisma.hotspotVoucher.findUnique({where:{code:username},select:{pausedAt:true}});
      if (held?.pausedAt) {
        const {retryPausedSession} = await import('@/server/services/voucher-access');
        await retryPausedSession(username);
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

      if (voucher?.pausedAt && normalizedStatus !== 'stop') {
        const {retryPausedSession} = await import('@/server/services/voucher-access');
        await retryPausedSession(username);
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
              const sessions = await prisma.radacct.findMany({
                where: { username: voucher.code, acctstoptime: null },
                select: { nasipaddress: true, acctsessionid: true, framedipaddress: true,acctuniqueid:true,acctstarttime:true },
              });
              const addresses = { in: [...new Set(sessions.map(s=>s.nasipaddress))] };
              const routers = await prisma.router.findMany({
                where:{OR:[{nasname:addresses},{ipAddress:addresses}]},
                select:{id:true,nasname:true,ipAddress:true,authMode:true,isActive:true,secret:true},
              });
              // Never use default secrets, ambiguous NAS identities or unvalidated RADIUS attributes.
              let unconfirmed = 0;
              for (const session of sessions) {
                const matching = routers.filter(r => r.nasname === session.nasipaddress || r.ipAddress === session.nasipaddress);
                const target=matching[0];
                if (matching.length !== 1 || !target.secret || !target.isActive || target.authMode!=='radius' ||
                    (session.acctstarttime && session.acctstarttime < voucher.createdAt) ||
                    /^(hs-sync-|mt-sync-)/.test(session.acctsessionid) ||
                    (voucher.routerId && target.id!==voucher.routerId && !await prisma.voucherRadiusGrant.findFirst({
                      where:{voucherId:voucher.id,ownerId:voucher.routerId,routerId:target.id},select:{voucherId:true}})) ||
                    !isIP(session.nasipaddress) ||
                    !/^[a-zA-Z0-9_.@+-]{1,64}$/.test(voucher.code) ||
                    !/^[a-zA-Z0-9_.:+-]{1,64}$/.test(session.acctsessionid)) {
                  unconfirmed++;
                  continue;
                }
                const result = await sendDisconnectRequest({
                  username: voucher.code, nasIpAddress: session.nasipaddress,
                  acctSessionId: session.acctsessionid,
                  framedIpAddress: isIP(session.framedipaddress) ? session.framedipaddress : undefined,
                  nasSecret: decryptSecret(matching[0].secret),
                });
                if (body.traceVersion==='1') {
                  // ACK alone does not close the accounting row.
                  await prisma.$executeRaw`UPDATE radius_attempts SET disconnect_ack=${result.success}
                    WHERE voucher_id=${voucher.id} AND router_id=${target.id}
                    AND session_key=${session.acctuniqueid} AND stopped_at IS NULL`;
                }
                if (!result.success) unconfirmed++;
              }
              if (unconfirmed) {
                console.warn(`[ACCOUNTING] Disconnect unconfirmed for ${unconfirmed} session(s); next interim can retry`);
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
