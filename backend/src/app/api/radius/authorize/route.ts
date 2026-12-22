import { NextRequest, NextResponse } from "next/server";
import { loginPolicy } from '@/server/services/radius/login-policy';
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

  // FreeRADIUS records the final result once in post-auth, including
  // rejections. This hook must not record a second row or use the password
  // column to store a reason before the final authentication decision.
  try {
    const rawBody = await request.text();
    let body: any;
    try {
      body = JSON.parse(rawBody);
    } catch {
      const cleaned = rawBody.replace(/\\"/g, '"');
      body = JSON.parse(cleaned);
    }
    const traced = body?.traceVersion === '1';
    const started = String(Date.now());
    function metadata(reason:string) {
      return traced ? { 'control:Tmp-String-6':'hr1', 'control:Tmp-String-7':reason, 'control:Tmp-String-9':started } : {};
    }
    if (traced) body.username = decodeURIComponent(body.username);
    const username = typeof body?.username === 'string' ? body.username.trim() : undefined;
    const requestNasIp = typeof body?.nasIp === 'string' ? body.nasIp.trim() : undefined;

    // Fail-Closed: reject missing/empty username instead of falling back to SQL
    if (!username) {
      return NextResponse.json({
        "control:Auth-Type": "Reject",
        "reply:Reply-Message": "اسم المستخدم مطلوب لتسجيل الدخول",
      }, { status: 200 });
    }

    const evidence:{reason?:string; secondary?:boolean}={};
    const login = await loginPolicy(prisma, username, requestNasIp,evidence);
    if (login.kind === 'deny') return NextResponse.json({
      'control:Auth-Type': 'Reject', 'reply:Reply-Message': login.message, ...metadata(evidence.reason || 'POLICY'),
    });
    if (login.kind === 'subscriber') return new NextResponse(null, { status: 204 });

    // Load only the fields used for the decision, and only for the same card
    // on the same network. A replacement or reassignment requires a new login.
    const voucher = await prisma.hotspotVoucher.findUnique({
      where: { code: username },
      select: {
        id: true, code: true, password: true, voucherType: true, status: true, routerId: true,
        pausedAt: true, firstLoginAt: true, expiresAt: true, updatedAt: true,
        profile: { select: {
          usageDuration: true, usageDurationUnit: true, usageQuota: true, validityValue: true,
          validityUnit: true, sharedUsers: true, speed: true, updatedAt: true,
        } },
        router: { select: { nasname: true, ipAddress: true } },
      },
    });
    if (!voucher || voucher.pausedAt || voucher.id !== login.voucher.id || voucher.routerId !== login.voucher.routerId)
      return NextResponse.json({ 'control:Auth-Type': 'Reject', ...metadata(voucher?.pausedAt?'ADMIN_DISABLED':'CHANGED') });

    if (voucher.voucherType === 'different' && !voucher.password) {
      return NextResponse.json({ "control:Auth-Type": "Reject", "reply:Reply-Message": "بيانات الكرت غير مكتملة", ...metadata("INVALID_CREDENTIAL_CONFIG") }, { status: 200 });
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

    const assignedRouterNasIps = evidence.secondary && requestNasIp ? [requestNasIp] : voucher.router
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

      return NextResponse.json({
        "control:Auth-Type": "Reject",
        "reply:Reply-Message": replyMessage, ...metadata(decision.reason || "POLICY"),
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
      if (traced) response["control:Tmp-String-3"] = "password";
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

    return NextResponse.json({ ...response, ...metadata("AUTH") });
  } catch (error: any) {
    console.error('[AUTHORIZE] FAIL-CLOSED');
    // P0 Fail-Closed: NEVER return HTTP 204 on error (which would bypass quota/expiry via SQL fallback)
    return NextResponse.json({
      "control:Auth-Type": "Reject",
      "reply:Reply-Message": "تعذر التحقق من صلاحية الحساب مؤقتاً - يرجى المحاولة لاحقاً",
    }, { status: 200 });
  }
}
