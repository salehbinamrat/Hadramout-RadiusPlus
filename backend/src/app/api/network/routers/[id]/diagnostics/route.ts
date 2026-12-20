import { NextRequest, NextResponse } from 'next/server';
import net from 'node:net';
import { requirePermission } from '@/server/middleware/api-auth';
import { prisma } from '@/server/db/client';
import { evaluateNasDiagnostics, type ProbeOutcome } from '@/lib/nas-diagnostics';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { canAccessRouter } from '@/server/auth/tenant-scope';
import { inspectRouterOs, unavailableInspection } from '@/server/services/mikrotik/router-inspection';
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

export interface DiagnosticCheckItem {
  id: string;
  titleAr: string;
  status: 'pass' | 'warn' | 'fail' | 'untested';
  detailAr: string;
  readingState?: 'success' | 'failed' | 'unsupported';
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

    try { socket.connect(port, host); } catch {
      finish({ ok: false, latencyMs: null, checkedAt, error: 'بيانات اتصال المنفذ غير صالحة.' });
    }
  });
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
      type: true,
      nasname: true,
      ipAddress: true,
      port: true,
      username: true,
      password: true,
      secret: true,
      authMode: true,
    },
  });

  if (!router) {
    return NextResponse.json({ error: 'الراوتر غير موجود' }, { status: 404 });
  }

  const host = router.ipAddress || router.nasname;
  const apiPort = router.port || 8728;
  const staleCutoff = new Date(Date.now() - 6 * 60 * 60 * 1000);

  const supported = router.type === 'mikrotik';
  const nas = { nasipaddress: router.nasname };
  const [apiProbe, history, activeSessionsCount, staleSessionsCount, radclientReady] = await Promise.all([
    supported && host ? probeTcpPort(host, apiPort) : Promise.resolve<ProbeOutcome>({
      ok: false, latencyMs: null, checkedAt: new Date().toISOString(),
      error: supported ? 'عنوان IP للراوتر غير مضبوط.' : 'الجهاز لا يدعم MikroTik API.',
    }),
    // Start and Stop can be more recent than the latest interim update.
    prisma.radacct.aggregate({
      where: nas, _max: { acctupdatetime: true, acctstarttime: true, acctstoptime: true },
    }).catch(() => null),
    prisma.radacct.count({ where: { ...nas, acctstoptime: null } }).catch(() => null),
    prisma.radacct.count({
      where: { ...nas, acctstoptime: null, OR: [
        { acctupdatetime: { lt: staleCutoff } },
        { acctupdatetime: null, acctstarttime: { lt: staleCutoff } },
      ] },
    }).catch(() => null),
    isRadclientAvailable().catch(() => null),
  ]);
  const lastAccountingPacketAt = history
    ? Object.values(history._max).reduce<Date | null>((last, stamp) => stamp && (!last || stamp > last) ? stamp : last, null)
    : null;
  const accountingIncomplete = !history || activeSessionsCount == null || staleSessionsCount == null;
  let decryptedSecret = '', decryptedPassword = '';
  try { decryptedSecret = router.secret ? decryptSecret(router.secret) : ''; } catch { /* unavailable */ }
  if (deep && supported && apiProbe.ok && router.password) {
    try { decryptedPassword = decryptSecret(router.password); } catch { /* unavailable */ }
  }
  const hasValidSecret = decryptedSecret.trim().length >= 6 && decryptedSecret !== 'secret123';
  const knownSecrets = [decryptedSecret, decryptedPassword];
  const blastPolicy = resolveBlastRadiusPolicy();

  const routerOsInspection = !deep ? null
    : !supported ? unavailableInspection('هذا النوع لا يدعم RouterOS.', 'unsupported')
    : !apiProbe.ok ? unavailableInspection('تعذّر الوصول إلى منفذ الإدارة.')
    : !router.username || !decryptedPassword ? unavailableInspection('بيانات الدخول إلى RouterOS غير متاحة.')
    : await inspectRouterOs({ host, port: apiPort, username: router.username, password: decryptedPassword }, knownSecrets);

  const snapshot = evaluateNasDiagnostics({
    routerId: router.id,
    routerName: router.name,
    authMode: router.authMode,
    apiProbe: supported ? apiProbe : null,
    // RADIUS Auth requires explicit radtest execution; never inferred from API TCP success
    radiusAuthProbe: null,
    lastAccountingPacketAt,
  });

  const stale = snapshot.radiusAccounting.state === 'degraded';
  const packetTime = lastAccountingPacketAt?.toLocaleString('ar-YE-u-nu-latn', { timeZone: 'Asia/Aden' });
  const incoming = routerOsInspection?.incomingCoaEnabled;
  const coaPort = routerOsInspection?.incomingCoaPort;
  const coaConfigured = radclientReady && incoming === true && coaPort != null;
  const checks: DiagnosticCheckItem[] = [
    {
      id: 'api_tcp',
      titleAr: 'الاتصال الشبكي بمنفذ MikroTik API',
      status: !supported ? 'untested' : apiProbe.ok ? 'pass' : 'fail',
      detailAr: apiProbe.ok
        ? `استجاب المنفذ ${apiPort} في ${apiProbe.latencyMs === 0 ? 'أقل من 1' : apiProbe.latencyMs} ملّي ثانية.`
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
            ? `يوجد سر مخصّص في سجل NAS (${router.nasname}). لم تُختبر المطابقة على الجهاز.`
            : 'السر المشترك غير مضبوط أو يستخدم القيمة الافتراضية الضعيفة؛ يُنصح بتحديثه يدويًا.',
    },
    {
      id: 'accounting_health',
      titleAr: 'سلامة حزم المحاسبة والجلسات النشطة',
      status: accountingIncomplete ? 'fail' : !lastAccountingPacketAt ? 'untested'
        : stale || staleSessionsCount > 0 ? 'warn' : 'pass',
      detailAr: [
        !history ? 'تعذّرت قراءة سجل المحاسبة.'
          : packetTime ? `آخر حزمة مسجّلة في ${packetTime} بتوقيت عدن.` : 'لا توجد حزم محاسبة مسجّلة.',
        stale ? 'وقت الحزمة خارج نافذة آخر 30 دقيقة.' : '',
        activeSessionsCount == null ? 'تعذّر عدّ الجلسات المفتوحة.' : `الجلسات المفتوحة ${activeSessionsCount}.`,
        staleSessionsCount == null ? 'تعذّر عدّ الجلسات العالقة.' :
          staleSessionsCount ? `منها ${staleSessionsCount} بلا تحديث لأكثر من ست ساعات.` : '',
      ].filter(Boolean).join(' '),
    },
    {
      id: 'coa_readiness',
      titleAr: 'إعدادات الفصل الفوري (CoA / Disconnect)',
      status: !radclientReady ? 'fail' : coaConfigured ? 'pass' : incoming == null ? 'untested' : 'warn',
      detailAr: radclientReady == null ? 'تعذّر التحقق من أداة radclient.'
        : !radclientReady ? 'أداة radclient غير متوفرة على الخادم.'
        : incoming === false ? 'الاستقبال معطّل على الجهاز.'
        : incoming == null ? 'أداة radclient متوفرة. لم يتأكد استقبال الأوامر على الجهاز.'
        : !coaPort ? 'الاستقبال مفعّل دون رقم منفذ مؤكّد.'
        : `الاستقبال مفعّل على المنفذ ${coaPort}. لم يُرسل أمر فصل.`,
    },
    {
      id: 'blastradius_policy',
      titleAr: 'سياسة أمان حزم RADIUS (Message-Authenticator / BlastRADIUS)',
      status: blastPolicy.hardened ? 'pass' : 'warn',
      detailAr: blastPolicy.recommendationAr,
    },
  ];

  let summary = !supported ? 'هذا الجهاز لا يدعم تشخيص RouterOS.'
    : apiProbe.ok ? 'منفذ الإدارة قابل للوصول. لم تُختبر مصادقة API.'
    : 'تعذّر الاتصال بمنفذ الإدارة.';
  if (routerOsInspection) {
    summary = routerOsInspection.error || 'نجحت قراءات RouterOS الأربع.';
    checks.push({
      id: 'routeros_readonly', titleAr: 'قراءات RouterOS',
      status: routerOsInspection.ok ? 'pass' : routerOsInspection.completed ? 'warn'
        : routerOsInspection.state === 'unsupported' ? 'untested' : 'fail',
      detailAr: summary,
    });
    const readings = routerOsInspection.readings.map((reading): DiagnosticCheckItem => {
      return {
        id: 'routeros_' + reading.id, readingState: reading.state, titleAr: reading.titleAr, detailAr: reading.detailAr,
        status: reading.state === 'success' ? 'pass' : reading.state === 'unsupported' ? 'untested' : 'fail',
      };
    });
    checks.unshift(...readings);
  }
  if (accountingIncomplete) summary += ' بيانات المحاسبة غير مكتملة.';
  else if (stale) summary += ' بيانات المحاسبة خارج نافذة الحداثة.';
  summary += ' لم تُختبر مصادقة RADIUS أو عملية الفصل.';

  return NextResponse.json({
    success: true,
    data: {
      ...snapshot,
      readOnly: true,
      noProductionMutation: true,
      checkedAt: new Date().toISOString(),
      api: {
        ...snapshot.api,
        state: !supported ? 'untested' : !apiProbe.ok ? 'disconnected' : !deep ? 'untested'
          : routerOsInspection?.ok ? 'connected' : 'degraded',
        tcpReachable: supported ? apiProbe.ok : null,
        error: routerOsInspection?.error ?? snapshot.api.error,
        lastSuccessAt: routerOsInspection?.ok ? new Date().toISOString() : null,
        authenticationVerified: Boolean(routerOsInspection?.authenticated),
      },
      radiusAccounting: {
        ...snapshot.radiusAccounting, evidence: 'stored-packet-history',
        state: !history ? 'untested' : accountingIncomplete ? 'degraded' : snapshot.radiusAccounting.state,
        error: accountingIncomplete ? 'تعذّرت قراءة بعض بيانات المحاسبة.' : snapshot.radiusAccounting.error,
        activeSessionsCount, staleSessionsCount,
      },
      coa: {
        state: !radclientReady ? 'unavailable' : coaConfigured ? 'configured' : incoming === false ? 'disabled' : 'untested',
        radclientAvailable: radclientReady,
        incomingCoaEnabled: incoming ?? null, incomingCoaPort: coaPort ?? null,
        error: radclientReady ? null : 'تعذّر تأكيد توفر radclient على الخادم.',
      },
      routerOsInspection, checks, overallSummaryAr: summary,
    },
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}
