import { NextRequest, NextResponse } from 'next/server';
import net from 'node:net';
import { requirePermission } from '@/server/middleware/api-auth';
import { prisma } from '@/server/db/client';
import { evaluateNasDiagnostics, type ProbeOutcome } from '@/lib/nas-diagnostics';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { canAccessRouter } from '@/server/auth/tenant-scope';
import { decryptSecret } from '@/server/crypto/secret-vault';
import { isRadclientAvailable } from '@/server/services/radius/coa.service';
import { redactSensitiveSecrets, resolveBlastRadiusPolicy } from '@/lib/radius-security-policy';

/**
 * Independent Read-Only NAS & RADIUS Diagnostic Wizard Endpoint
 * Hadramout RADIUS — Strict API vs RADIUS Separation + Zero Production Mutation
 *
 * Performs non-destructive, read-only diagnostics across:
 *   1. MikroTik API TCP reachability
 *   2. Optional (?deep=1) read-only RouterOS inspection using strictly /print commands
 *   3. FreeRADIUS NAS client registration & secret integrity
 *   4. Accounting freshness & stale open-session audit
 *   5. CoA disconnect readiness (radclient binary availability)
 *
 * NEVER modifies any setting on production MikroTik routers or FreeRADIUS.
 */

const READ_ONLY_ROUTEROS_COMMANDS = [
  '/system/identity/print',
  '/radius/print',
  '/radius/incoming/print',
  '/ip/hotspot/profile/print',
] as const;

export interface DiagnosticCheckItem {
  id: string;
  titleAr: string;
  status: 'pass' | 'warn' | 'fail' | 'untested';
  detailAr: string;
}

function probeTcpPort(host: string, port: number, timeoutMs = 3000): Promise<ProbeOutcome> {
  const startedAt = Date.now();
  const checkedAt = new Date().toISOString();

  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;

    const finish = (outcome: ProbeOutcome) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(outcome);
    };

    socket.setTimeout(timeoutMs);
    socket.once('connect', () => {
      finish({ ok: true, latencyMs: Date.now() - startedAt, checkedAt, error: null });
    });
    socket.once('timeout', () => {
      finish({ ok: false, latencyMs: null, checkedAt, error: `انتهت مهلة الاتصال بالمنفذ ${port}` });
    });
    socket.once('error', (err) => {
      finish({ ok: false, latencyMs: null, checkedAt, error: err.message });
    });

    socket.connect(port, host);
  });
}

async function runReadOnlyRouterOsInspection(router: {
  host: string;
  port: number;
  username: string;
  password: string;
}): Promise<{
  ok: boolean;
  identity: string | null;
  radiusEntriesCount: number;
  incomingCoaEnabled: boolean | null;
  incomingCoaPort: number | null;
  hotspotRadiusProfilesCount: number;
  error: string | null;
}> {
  let api: any = null;
  try {
    const { RouterOSAPI } = await import('node-routeros');
    api = new RouterOSAPI({
      host: router.host,
      port: router.port,
      user: router.username,
      password: router.password,
      timeout: 5,
    });
    api.on('error', () => {});
    await api.connect();

    // Strictly execute only allowlisted read-only /print commands
    const [identityRes, radiusRes, incomingRes, hsProfilesRes] = await Promise.all([
      api.write(READ_ONLY_ROUTEROS_COMMANDS[0]).catch(() => []),
      api.write(READ_ONLY_ROUTEROS_COMMANDS[1]).catch(() => []),
      api.write(READ_ONLY_ROUTEROS_COMMANDS[2]).catch(() => []),
      api.write(READ_ONLY_ROUTEROS_COMMANDS[3]).catch(() => []),
    ]);

    const identity = Array.isArray(identityRes) && identityRes[0]?.name ? String(identityRes[0].name) : null;
    const radiusEntries = Array.isArray(radiusRes) ? radiusRes : [];
    const incoming = Array.isArray(incomingRes) && incomingRes[0] ? incomingRes[0] : null;
    const hsProfiles = Array.isArray(hsProfilesRes) ? hsProfilesRes : [];

    const incomingCoaEnabled = incoming
      ? String(incoming.accept ?? '').toLowerCase() === 'true' || String(incoming.accept ?? '') === 'yes'
      : null;
    const incomingCoaPort = incoming?.port ? Number(incoming.port) : null;
    const hotspotRadiusProfilesCount = hsProfiles.filter(
      (p: any) => String(p['use-radius'] ?? '').toLowerCase() === 'true' || String(p['use-radius'] ?? '') === 'yes',
    ).length;

    return {
      ok: true,
      identity,
      radiusEntriesCount: radiusEntries.length,
      incomingCoaEnabled,
      incomingCoaPort: Number.isFinite(incomingCoaPort) ? incomingCoaPort : null,
      hotspotRadiusProfilesCount,
      error: null,
    };
  } catch (err: any) {
    return {
      ok: false,
      identity: null,
      radiusEntriesCount: 0,
      incomingCoaEnabled: null,
      incomingCoaPort: null,
      hotspotRadiusProfilesCount: 0,
      error: redactSensitiveSecrets(err?.message || 'تعذر قراءة إعدادات RouterOS', [router.password]),
    };
  } finally {
    try {
      await api?.close?.();
    } catch {
      // ignore close errors
    }
  }
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requirePermission('routers.view');
  if (!auth.authorized) return auth.response;

  const { id } = await context.params;
  const operatorScope = await resolveSessionOperatorScope(auth.session);
  if (!canAccessRouter(operatorScope, id)) {
    return NextResponse.json({ error: 'غير مصرح بالوصول إلى تشخيص هذا الراوتر' }, { status: 403 });
  }

  const deep = new URL(req.url).searchParams.get('deep') === '1';

  const router = await prisma.router.findUnique({
    where: { id },
    select: {
      id: true,
      name: true,
      nasname: true,
      ipAddress: true,
      port: true,
      username: true,
      password: true,
      secret: true,
      authMode: true,
      isActive: true,
      vpnClientId: true,
    },
  });

  if (!router) {
    return NextResponse.json({ error: 'الراوتر غير موجود' }, { status: 404 });
  }

  const host = router.ipAddress || router.nasname;
  const apiPort = router.port || 8728;
  const staleCutoff = new Date(Date.now() - 6 * 60 * 60 * 1000);

  const [apiProbe, lastAcct, activeSessionsCount, staleSessionsCount, radclientReady] = await Promise.all([
    host
      ? probeTcpPort(host, apiPort, 3000)
      : Promise.resolve<ProbeOutcome>({
          ok: false,
          latencyMs: null,
          checkedAt: new Date().toISOString(),
          error: 'عنوان IP للراوتر غير مضبوط',
        }),
    prisma.radacct.findFirst({
      where: { nasipaddress: router.nasname },
      orderBy: { acctupdatetime: 'desc' },
      select: { acctupdatetime: true, acctstarttime: true },
    }),
    prisma.radacct.count({
      where: { nasipaddress: router.nasname, acctstoptime: null },
    }),
    prisma.radacct.count({
      where: {
        nasipaddress: router.nasname,
        acctstoptime: null,
        acctupdatetime: { lt: staleCutoff },
      },
    }),
    isRadclientAvailable(),
  ]);

  const lastAccountingPacketAt = lastAcct?.acctupdatetime || lastAcct?.acctstarttime || null;
  const decryptedSecret = router.secret ? decryptSecret(router.secret) : '';
  const hasValidSecret = decryptedSecret.trim().length >= 6 && decryptedSecret !== 'secret123';
  const decryptedPassword = router.password ? decryptSecret(router.password) : '';
  const knownSecrets = [decryptedSecret, decryptedPassword];
  const blastPolicy = resolveBlastRadiusPolicy();

  let routerOsInspection: Awaited<ReturnType<typeof runReadOnlyRouterOsInspection>> | null = null;
  if (deep && apiProbe.ok && host && router.username && router.password) {
    routerOsInspection = await runReadOnlyRouterOsInspection({
      host,
      port: apiPort,
      username: router.username,
      password: decryptedPassword,
    });
  }

  const snapshot = evaluateNasDiagnostics({
    routerId: router.id,
    routerName: router.name,
    authMode: router.authMode,
    apiProbe,
    // RADIUS Auth requires explicit radtest execution; never inferred from API TCP success
    radiusAuthProbe: null,
    lastAccountingPacketAt,
  });

  const checks: DiagnosticCheckItem[] = [
    {
      id: 'api_tcp',
      titleAr: 'الاتصال الشبكي بمنفذ MikroTik API',
      status: apiProbe.ok ? 'pass' : 'fail',
      detailAr: apiProbe.ok
        ? `المنفذ ${apiPort} قابل للوصول بزمن استجابة ${apiProbe.latencyMs ?? 0} مللي ثانية (${router.vpnClientId ? 'عبر VPN' : 'شبكة محلية LAN'}).`
        : redactSensitiveSecrets(apiProbe.error, knownSecrets) || `تعذر الوصول إلى المنفذ ${apiPort}.`,
    },
    {
      id: 'radius_secret',
      titleAr: 'إعداد عميل RADIUS والسر المشترك (NAS Secret)',
      status: router.authMode === 'radius' ? (hasValidSecret ? 'pass' : 'warn') : 'warn',
      detailAr:
        router.authMode !== 'radius'
          ? 'الراوتر مضبوط على الوضع المحلي وليس RADIUS المركزي.'
          : hasValidSecret
            ? `عميل NAS (${router.nasname}) مسجل بسر مشترك مخصص ومشفر.`
            : 'السر المشترك غير مضبوط أو يستخدم القيمة الافتراضية الضعيفة؛ يُنصح بتحديثه يدويًا.',
    },
    {
      id: 'accounting_health',
      titleAr: 'سلامة حزم المحاسبة والجلسات النشطة',
      status: lastAccountingPacketAt ? (staleSessionsCount > 0 ? 'warn' : 'pass') : 'untested',
      detailAr: lastAccountingPacketAt
        ? `آخر حزمة محاسبة: ${lastAccountingPacketAt.toISOString()} — الجلسات المفتوحة: ${activeSessionsCount}${staleSessionsCount > 0 ? ` (منها ${staleSessionsCount} جلسة عالقة لأكثر من 6 ساعات)` : ''}.`
        : 'لم تصل حزم محاسبة مسجلة من هذا الراوتر بعد.',
    },
    {
      id: 'coa_readiness',
      titleAr: 'جاهزية أوامر الفصل الفوري (CoA / Disconnect)',
      status: radclientReady ? (routerOsInspection?.incomingCoaEnabled === false ? 'warn' : 'pass') : 'fail',
      detailAr: !radclientReady
        ? 'أداة radclient غير متوفرة على الخادم؛ يرجى تثبيت حزمة freeradius-utils.'
        : routerOsInspection?.incomingCoaEnabled === false
          ? 'أداة radclient جاهزة، لكن ميزة RADIUS Incoming (CoA) معطلة في إعدادات MikroTik.'
          : routerOsInspection?.incomingCoaEnabled === true
            ? `جاهز بالكامل: radclient متوفر ومنفذ CoA (${routerOsInspection.incomingCoaPort ?? 3799}) مفعّل في MikroTik.`
            : 'أداة radclient جاهزة على الخادم (يمكن تشغيل الفحص العميق للقراءة فقط للتحقق من منفذ 3799 على MikroTik).',
    },
    {
      id: 'blastradius_policy',
      titleAr: 'سياسة أمان حزم RADIUS (Message-Authenticator / BlastRADIUS)',
      status: blastPolicy.hardened ? 'pass' : 'warn',
      detailAr: blastPolicy.recommendationAr,
    },
  ];

  if (routerOsInspection) {
    checks.push({
      id: 'routeros_readonly',
      titleAr: 'فحص إعدادات MikroTik (للقراءة فقط دون أي تعديل)',
      status: routerOsInspection.ok
        ? routerOsInspection.radiusEntriesCount > 0 && routerOsInspection.hotspotRadiusProfilesCount > 0
          ? 'pass'
          : 'warn'
        : 'fail',
      detailAr: routerOsInspection.ok
        ? `الهوية: ${routerOsInspection.identity || router.name} — مدخلات RADIUS: ${routerOsInspection.radiusEntriesCount} — ملفات هوتسبوت مفعلة بـ RADIUS: ${routerOsInspection.hotspotRadiusProfilesCount}.`
        : redactSensitiveSecrets(routerOsInspection.error, knownSecrets) || 'تعذر القراءة من MikroTik API.',
    });
  }

  return NextResponse.json({
    success: true,
    data: {
      ...snapshot,
      readOnly: true,
      noProductionMutation: true,
      api: {
        ...snapshot.api,
        state: routerOsInspection?.ok ? 'connected' : apiProbe.ok ? 'untested' : 'disconnected',
        tcpReachable: apiProbe.ok,
        lastSuccessAt: routerOsInspection?.ok ? new Date().toISOString() : null,
        authenticationVerified: Boolean(routerOsInspection?.ok),
      },
      radiusAccounting: {
        ...snapshot.radiusAccounting,
        evidence: 'stored-packet-history',
        activeSessionsCount,
        staleSessionsCount,
      },
      coa: {
        state: radclientReady ? 'ready' : 'unavailable',
        radclientAvailable: radclientReady,
        incomingCoaEnabled: routerOsInspection?.incomingCoaEnabled ?? null,
        incomingCoaPort: routerOsInspection?.incomingCoaPort ?? null,
        error: radclientReady ? null : 'أداة radclient غير مثبتة على الخادم',
      },
      routerOsInspection,
      checks,
      overallSummaryAr: apiProbe.ok
        ? routerOsInspection?.ok
          ? 'تم الفحص التشخيصي الكامل للقراءة فقط دون إجراء أي تغيير على الراوتر.'
          : 'منفذ API قابل للوصول فقط؛ لم تُختبر مصادقة API أو RADIUS أو CoA.'
        : 'تعذر الوصول إلى منفذ API؛ لم تُختبر مصادقة RADIUS أو CoA.',
    },
  });
}
