import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { decryptSecretSafe } from '@/server/crypto/secret-vault';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { canAccessRouter } from '@/server/auth/tenant-scope';
import { prisma } from '@/server/db/client';
import net from 'net';

/**
 * GET /api/radius/connection-status
 *
 * Returns independent, decoupled status for each of the 4 NAS connection planes:
 * 1. mikrotikApi       — Management API connectivity (TCP check; NOT required for RADIUS auth)
 * 2. radiusAuth        — Direct NAS decisions in radius_attempts
 * 3. radiusAccounting  — FreeRADIUS accounting plane (recent radacct Start/Interim/Stop activity)
 * 4. coaDisconnect     — CoA / Disconnect-Request plane (UDP port 3799 / configured CoA port)
 */

interface PlaneStatus {
  status: 'online' | 'degraded' | 'offline' | 'unconfigured' | 'unverified';
  labelAr: string;
  detail?: string;
  lastActivityAt?: string | null;
}

function checkTcpPort(host: string, port: number, timeoutMs = 2000): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      try { socket.destroy(); } catch { /* ignore */ }
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
    try {
      socket.connect(port, host);
    } catch {
      done(false);
    }
  });
}

export async function GET(request: NextRequest) {
  try {
    const authCheck = await requirePermission('network.view');
    if (!authCheck.authorized) return authCheck.response;

    const skipTcpProbe = request.nextUrl.searchParams.get('probe') === 'false';

    const operatorScope = await resolveSessionOperatorScope(authCheck.session);
    if (operatorScope.isDenied || (!operatorScope.isGlobal && !operatorScope.allowedRouterIds?.length)) {
      return NextResponse.json({ success: false, error: 'ليست لديك صلاحية عرض اتصالات الراوترات.' }, { status: 403 });
    }

    const { subscriberRouterEvidence } = await import('@/server/services/radius/access-policy');
    const allRouters = await prisma.router.findMany({
      where: {
        isActive: true,
        ...(!operatorScope.isGlobal && { id: { in: operatorScope.allowedRouterIds ?? [] } }),
      },
      select: {
        id: true,
        isActive: true,
        name: true,
        nasname: true,
        ipAddress: true,
        port: true,
        secret: true,
        authMode: true,
        username: true,
        password: true,
      },
      orderBy: { name: 'asc' },
    });

    const routers = allRouters.filter((r) => canAccessRouter(operatorScope, r.id));
    const evidence = await subscriberRouterEvidence(prisma, routers);
    // Three missed default interim intervals warrant inspection, not a Stop.
    const staleBefore = new Date(Date.now() - 3 * 300 * 1000);
    const recentThreshold = new Date(Date.now() - 24 * 60 * 60 * 1000);

    const { recentAttempts } = await import('@/server/services/radius/attempts');
    // Limit simultaneous probes and per-router database reads.
    const readRouter = async (router: (typeof routers)[number]) => {
        const host = router.ipAddress || router.nasname;
        const { addresses = [], liveHost } = evidence.get(router.id) ?? {};
        const apiPort = router.port || 8728;
        const resolvedPassword = decryptSecretSafe(router.password);
        const resolvedSecret = decryptSecretSafe(router.secret);

        // 1. MikroTik Management API plane (strictly decoupled from RADIUS)
        let mikrotikApi: PlaneStatus;
        if (!host || !router.username || !resolvedPassword) {
          mikrotikApi = {
            status: 'unconfigured',
            labelAr: 'غير مهيأ',
            detail: 'بيانات اتصال MikroTik API غير مكتملة (لا يؤثر على مصادقة RADIUS)',
          };
        } else if (!liveHost || liveHost !== host) {
          mikrotikApi = { status: 'unverified', labelAr: 'لم يُفحص', detail: 'تعذّر التحقق من عنوان الراوتر.' };
        } else if (skipTcpProbe) {
          mikrotikApi = {
            status: 'unverified',
            labelAr: 'لم يُفحص',
            detail: `${host}:${apiPort}`,
          };
        } else {
          const reachable = await checkTcpPort(host, apiPort, 1800);
          mikrotikApi = reachable
            ? { status: 'online', labelAr: 'متصل', detail: `${host}:${apiPort}` }
            : {
                status: 'offline',
                labelAr: 'غير متصل',
                detail: `تعذر الوصول إلى ${host}:${apiPort} (مصادقة RADIUS تعمل باستقلالية)`,
              };
        }

        // 2. The configured secret does not prove a successful authentication.
        // radpostauth has no NAS identity, even when the viewer is a global admin.
        const attempts = await recentAttempts(prisma,router.id,addresses).catch(()=>null);
        const latest=attempts?.[0];
        const radiusAuth: PlaneStatus = !resolvedSecret
          ? { status: 'unconfigured', labelAr: 'غير مهيأ', detail: 'مفتاح RADIUS Secret غير محدد' }
          : latest ? {
              status: latest.accepted?'online':latest.pending?'unverified':'degraded',
              labelAr: latest.accepted?'آخر محاولة مقبولة':latest.pending?'قيد التحقق':'آخر محاولة مرفوضة',
              detail: latest.label, lastActivityAt:latest.time.toISOString(),
            } : {
              status:'unverified',labelAr:'غير مؤكدة',
              detail: !addresses.length ? 'تحقق من تفرّد عنوان المصدر ووضع RADIUS.' :
                attempts ? 'لا تتوفر محاولة موثقة خلال 24 ساعة. تحقق من إعداد التتبع ثم جرّب كرتًا.' : 'تعذرت قراءة سجل المحاولات.',
              lastActivityAt:null,
            };

        // 3. Count only addresses owned by this NAS, including outside-scope conflict checks.
        const measured = {
          nasipaddress: { in: addresses },
          NOT: [{ acctsessionid: { startsWith: 'mt-sync-' } }, { acctsessionid: { startsWith: 'hs-sync-' } }],
        };
        const [activeSessions, staleSessions, lastAcct, newestStart] = addresses.length ? await Promise.all([
          prisma.radacct.count({
            where: { ...measured, acctstoptime: null },
          }),
          prisma.radacct.count({
            where: {
              ...measured, acctstoptime: null,
              OR: [
                { acctupdatetime: { lt: staleBefore } },
                { acctupdatetime: null, acctstarttime: { lt: staleBefore } },
              ],
            },
          }),
          prisma.radacct.findFirst({
            where: { ...measured, acctupdatetime: { not: null } },
            orderBy: { acctupdatetime: 'desc' },
            select: { acctupdatetime: true },
          }),
          // A new Start without Interim may be fresher than every updated row.
          prisma.radacct.findFirst({
            where: { ...measured, acctupdatetime: null, acctstarttime: { not: null } },
            orderBy: { acctstarttime: 'desc' },
            select: { acctstarttime: true },
          }),
        ]) : [0, 0, null, null] as const;

        const latestActivity = Math.max(lastAcct?.acctupdatetime?.getTime() ?? 0,
          newestStart?.acctstarttime?.getTime() ?? 0);
        const lastAcctDate = latestActivity ? new Date(latestActivity) : null;
        const radiusAccounting: PlaneStatus = !addresses.length
          ? { status: 'unverified', labelAr: 'غير مؤكدة', detail: 'لا يوجد عنوان محاسبة يمكن نسبته إلى هذا الراوتر وحده.', lastActivityAt: null }
          : lastAcctDate
          ? {
              status: !staleSessions && lastAcctDate >= recentThreshold ? 'online' : 'degraded',
              labelAr: staleSessions ? 'قراءة متأخرة' : lastAcctDate >= recentThreshold ? 'نشط' : 'خامل',
              detail: `جلسات مفتوحة ${activeSessions} · بلا تحديث منذ 15 دقيقة ${staleSessions}`,
              lastActivityAt: lastAcctDate.toISOString(),
            }
          : {
              status: 'degraded',
              labelAr: 'بانتظار حزم المحاسبة',
              detail: 'لم تصل حزم Accounting بعد من هذا الراوتر',
              lastActivityAt: null,
            };

        // 4. CoA / Disconnect plane
        const coaPort = Number(process.env.RADIUS_COA_PORT || 3799);
        const disconnect=attempts?.find(a=>a.disconnectAck!==null);
        const coaDisconnect: PlaneStatus = !resolvedSecret || !host
          ? { status: 'unconfigured', labelAr: 'غير مهيأ', detail: 'يتطلب عنوان NAS ومفتاح Secret' }
          : disconnect ? {
              status:disconnect.disconnectAck && disconnect.stopped?'online':'degraded',
              labelAr:disconnect.disconnectAck
                ? (disconnect.stopped?'تأكد انتهاء الجلسة':'أكّد الراوتر الفصل وبانتظار المحاسبة النهائية')
                : (disconnect.stopped?'انتهت الجلسة دون تأكيد طلب الفصل':'فصل غير مؤكد'),
              detail:`UDP ${disconnect.source}:${coaPort}`,
            } : {
              status: 'unverified',labelAr:'لم يُختبر',
              detail:`UDP ${router.nasname}:${coaPort}`,
            };

        return {
          routerId: router.id,
          routerName: router.name,
          nasname: router.nasname,
          ipAddress: router.ipAddress,
          authMode: router.authMode || 'radius',
          attempts:attempts ?? [],
          planes: {
            mikrotikApi,
            radiusAuth,
            radiusAccounting,
            coaDisconnect,
          },
        };
      };
    const results: Awaited<ReturnType<typeof readRouter>>[]=[];
    for(let offset=0;offset<routers.length;offset+=6)
      results.push(...await Promise.all(routers.slice(offset,offset+6).map(readRouter)));

    return NextResponse.json({
      success: true,
      architecture: 'CENTRALIZED_RADIUS',
      checkedAt: new Date().toISOString(),
      routers: results,
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    console.error('[RADIUS_CONNECTION_STATUS] تعذرت قراءة الحالة');
    return NextResponse.json(
      { success: false, error: 'تعذر فحص حالة اتصالات RADIUS' },
      { status: 500 },
    );
  }
}
