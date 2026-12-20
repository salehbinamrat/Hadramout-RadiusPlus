import { NextRequest, NextResponse } from "next/server";
import { assignedNasAllowed,effectiveSubscriptionAccess } from '@/server/services/radius/access-policy';
import { rejectNonLocal } from '@/server/middleware/internal-only';
import { prisma } from "@/server/db/client";
import { nowWIB } from "@/lib/timezone";
import { voucherCalendarDeadlineMs } from "@/lib/voucher-calendar-validity";
import {
  storedUsageDurationToSeconds,
  evaluateVoucherAuthorization,
  type AccountingPacketSample,
} from "@/lib/radius-quota";
import { readVoucherUsageSnapshot } from "@/server/services/radius/radacct-retention";

/**
 * RADIUS Authorize Hook — Hadramout RADIUS (P0 Centralized Fail-Closed Engine)
 * Called BEFORE authentication to enforce:
 * 1. Fail-Closed policy (never return HTTP 204 on errors or missing username)
 * 2. Voucher status (ACTIVE, WAITING, EXPIRED, DISABLED/SUSPENDED)
 * 3. Calendar expiration (expiresAt)
 * 4. 64-bit data quota (radacct + radacct_usage_archive -> Mikrotik-Total-Limit / Gigawords)
 * 5. Actual usage duration (usageDuration vs calendar validity)
 * 6. Simultaneous-Use limit (sharedUsers)
 * 7. Router scope enforcement (voucher.routerId vs nasIp)
 * 8. All 3 login modes: username_only, same, and different
 * 9. Open-speed profiles (no erroneous 0/0 rate limit)
 */
export async function POST(request: NextRequest) {
  const blocked = rejectNonLocal(request);
  if (blocked) return blocked;

  let username: string | undefined;
  try {
    const rawBody = await request.text();
    let body: any;
    try {
      body = JSON.parse(rawBody);
    } catch {
      const cleaned = rawBody.replace(/\\"/g, '"');
      body = JSON.parse(cleaned);
    }
    username = typeof body?.username === 'string' ? body.username.trim() : undefined;
    const requestNasIp = typeof body?.nasIp === 'string' ? body.nasIp.trim() : undefined;

    // Fail-Closed: reject missing/empty username instead of falling back to SQL
    if (!username) {
      return NextResponse.json({
        "control:Auth-Type": "Reject",
        "reply:Reply-Message": "اسم المستخدم مطلوب لتسجيل الدخول",
      }, { status: 200 });
    }

    const deny=()=>NextResponse.json({
      "control:Auth-Type":"Reject","reply:Reply-Message":"تعذر إثبات صلاحية الحساب على هذا الراوتر",
    });
    const [voucher,pppoeUser]=await Promise.all([prisma.hotspotVoucher.findUnique({
      where: { code: username },
      include: {
        profile: true,
        router: { select: { id: true, nasname: true, ipAddress: true } },
      },
    }),prisma.pppoeUser.findUnique({
      where:{username},select:{id:true,routerId:true,status:true,expiredAt:true,autoIsolationEnabled:true},
    })]);
    if(voucher?.pausedAt) return deny();
    if(voucher && pppoeUser)return deny();
    if(!await assignedNasAllowed(prisma,voucher?.routerId??pppoeUser?.routerId??null,requestNasIp))return deny();
    if (!voucher) {
      if (pppoeUser) {
        const now=nowWIB();
        if (pppoeUser.status === 'blocked' || pppoeUser.status === 'BLOCKED') {
          const message = 'تم حظر الحساب - يرجى التواصل مع الإدارة';
          await logRejection(username, message);
          return NextResponse.json({
            "control:Auth-Type": "Reject",
            "reply:Reply-Message": message,
          }, { status: 200 });
        }

        if (pppoeUser.status === 'stop' || pppoeUser.status === 'suspended' || pppoeUser.status === 'SUSPENDED') {
          const message = 'تم إيقاف الاشتراك - يرجى التواصل مع الإدارة';
          await logRejection(username, message);
          return NextResponse.json({
            "control:Auth-Type": "Reject",
            "reply:Reply-Message": message,
          }, { status: 200 });
        }

        const access=await effectiveSubscriptionAccess(prisma,pppoeUser,now);
        if(access==='reject')return deny();
        if(access==='isolation'){
          // SQL remains responsible for the restricted payment profile. Never
          // fall back to an ordinary group while isolation is still being applied.
          const groups=await prisma.radusergroup.findMany({where:{username},select:{groupname:true,nas_identifier:true},take:2});
          if(groups.length!==1||groups[0].groupname!=='isolir'||
             (groups[0].nas_identifier!==null && groups[0].nas_identifier!==pppoeUser.routerId))return deny();
        }
        return new NextResponse(null,{status:204});
      }

      await logRejection(username, 'المستخدم غير مسجل في النظام');
      return NextResponse.json({
        "control:Auth-Type": "Reject",
        "reply:Reply-Message": "المستخدم غير مسجل في النظام",
      }, { status: 200 });
    }

    if (voucher.voucherType === 'different' && !voucher.password) {
      return NextResponse.json({ "control:Auth-Type": "Reject", "reply:Reply-Message": "بيانات الكرت غير مكتملة" }, { status: 200 });
    }
    const now = nowWIB();

    // Load all accounting rows + archived historical consumption in parallel
    const { radacctRows, archivedUsage } = await readVoucherUsageSnapshot(voucher.code);

    const sessions: AccountingPacketSample[] = radacctRows.map((row) => ({
      sessionKey: row.acctuniqueid || row.acctsessionid,
      inputOctets: row.acctinputoctets ?? 0n,
      outputOctets: row.acctoutputoctets ?? 0n,
      sessionTimeSeconds: row.acctsessiontime ?? 0,
    }));

    const activeSessionCount = radacctRows.filter((row) => row.acctstoptime === null).length;

    const usageDurationSeconds = storedUsageDurationToSeconds(
      voucher.profile.usageDuration,
      voucher.profile.usageDurationUnit,
    );

    const assignedRouterNasIps = voucher.router
      ? [voucher.router.nasname, voucher.router.ipAddress].filter((ip): ip is string => Boolean(ip && ip.trim()))
      : null;

    // Preview the deadline without activating a card before credentials succeed.
    // This bounds the first Access-Accept even while expiresAt is still null.
    const calendarDeadline = new Date(voucherCalendarDeadlineMs(
      now.getTime(),
      voucher.firstLoginAt?.getTime() ?? null,
      voucher.expiresAt?.getTime() ?? null,
      voucher.profile.validityValue,
      voucher.profile.validityUnit,
    ));

    const decision = evaluateVoucherAuthorization({
      code: voucher.code,
      password: voucher.password,
      voucherType: voucher.voucherType,
      status: voucher.status,
      now,
      firstLoginAt: voucher.firstLoginAt,
      expiresAt: calendarDeadline,
      usageQuotaBytes: voucher.profile.usageQuota,
      isLimitedQuotaProfile: voucher.profile.usageQuota !== null && voucher.profile.usageQuota !== undefined,
      usageDurationSeconds,
      sharedUsers: voucher.profile.sharedUsers,
      activeSessionCount,
      archivedBytes: archivedUsage.archivedTotalBytes,
      archivedDurationSeconds: archivedUsage.archivedSessionTime,
      assignedRouterNasIps,
      requestNasIp,
      speed: voucher.profile.speed,
      sessions,
    });

    if (!decision.allowed) {
      const replyMessage = decision.replyMessage || 'انتهت صلاحية الكرت';

      // Mark voucher EXPIRED in DB when calendar, quota, or usage duration is exhausted
      if (
        voucher.status !== 'EXPIRED' &&
        (decision.reason === 'CALENDAR_EXPIRED' ||
          decision.reason === 'DATA_QUOTA_EXCEEDED' ||
          decision.reason === 'USAGE_DURATION_EXCEEDED')
      ) {
        // Expiry was computed from a snapshot. Do not overwrite a concurrent
        // renewal, profile change or other administrative update.
        await prisma.hotspotVoucher.updateMany({
          where: { id: voucher.id, status: voucher.status, updatedAt: voucher.updatedAt,
            profile: { updatedAt: voucher.profile.updatedAt } },
          data: { status: "EXPIRED" },
        });
      }

      await logRejection(username, replyMessage);

      return NextResponse.json({
        "control:Auth-Type": "Reject",
        "reply:Reply-Message": replyMessage,
      }, { status: 200 });
    }


    const response: Record<string, string> = {};

    // Support all 3 login modes without weakening password checks for same/different modes
    if (decision.loginMode === 'username_only') {
      // Username-only mode: accept valid username without requiring a password
      response["control:Auth-Type"] = "Accept";
    } else {
      // Same or Different mode: enforce exact Cleartext-Password verification
      response["control:Cleartext-Password"] = decision.password;
    }

    if (decision.effectiveSessionTimeoutSeconds !== null && decision.effectiveSessionTimeoutSeconds > 0) {
      response["reply:Session-Timeout"] = Math.min(decision.effectiveSessionTimeoutSeconds, 4294967295).toString();
    }

    if (decision.mikrotikByteLimits) {
      response["reply:Mikrotik-Total-Limit"] = decision.mikrotikByteLimits.totalLimitLow;
      if (decision.mikrotikByteLimits.totalLimitGigawords !== '0') {
        response["reply:Mikrotik-Total-Limit-Gigawords"] = decision.mikrotikByteLimits.totalLimitGigawords;
      }
    }

    // Open-speed profiles: never send a 0/0 Mikrotik-Rate-Limit
    if (!decision.isOpenSpeed && voucher.profile.speed) {
      response["reply:Mikrotik-Rate-Limit"] = voucher.profile.speed.trim();
    }

    return NextResponse.json(response);
  } catch (error: any) {
    console.error('[AUTHORIZE] FAIL-CLOSED');
    // P0 Fail-Closed: NEVER return HTTP 204 on error (which would bypass quota/expiry via SQL fallback)
    return NextResponse.json({
      "control:Auth-Type": "Reject",
      "reply:Reply-Message": "تعذر التحقق من صلاحية الحساب مؤقتاً - يرجى المحاولة لاحقاً",
    }, { status: 200 });
  }
}

/**
 * Log authentication rejection to radpostauth table
 */
async function logRejection(username: string, replyMessage: string) {
  try {
    await prisma.radpostauth.create({
      data: {
        username,
        pass: replyMessage,
        reply: 'Access-Reject',
        authdate: nowWIB(),
      },
    });
  } catch (error) {
    console.error('[AUTHORIZE] تعذر تسجيل الرفض');
  }
}
