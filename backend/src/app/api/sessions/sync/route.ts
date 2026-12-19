import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { requireAnyPermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { intersectRouterScope } from '@/server/auth/tenant-scope';
import { runPppoeSessionSync } from '@/server/cron/additional-jobs';
import { listHotspotActiveStrict, listPppActiveStrict } from '@/server/services/mikrotik/active-sessions.service';
import { invalidateDisplaySessions } from '@/server/services/mikrotik/display-sampler';
import { lastSessionObservations, storeSessionObservations, type SessionKind } from '@/server/services/session-sync-report';

export const maxDuration = 180;
type Target = { id: string; name: string; authMode: string };
type Read = { id: string; ok: boolean; readAt: string | null; active: number | null; issue?: string | null };

const resultJson = (value: unknown, status = 200) =>
  NextResponse.json(value, { status, headers: { 'Cache-Control': 'private, no-store' } });

// Manual observation reads skip the polling cache. Only PPPoE on RADIUS
// reconciles accounting. Hotspot expiration and billing run in their own job.
async function syncKind(type: SessionKind, devices: Target[], areaLimited: boolean, stopAt: number) {
  const reconcile = type === 'pppoe' && !areaLimited ? devices.filter(r => r.authMode === 'radius') : [];
  const direct = devices.filter(r => type === 'hotspot' || areaLimited || r.authMode !== 'radius');
  const readings = new Map<string, Read>();
  let closed = 0;
  let warning = false;
  if (reconcile.length) {
    try {
      const result = await runPppoeSessionSync({ routerIds: reconcile.map(r => r.id), deadlineMs: stopAt + 35_000 });
      for (const row of result.routers) readings.set(row.id, row);
      closed = result.closed;
      warning = result.errors.length > 0 && result.routers.every(r => r.ok);
    } catch {
      warning = true;
    }
  }
  // Bound simultaneous device requests for installations with many local NAS.
  // Reserve time for already-started connect/print/close and the report.
  // Any device left in the queue is reported as unread and can be retried.
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(4, direct.length) }, async () => {
    while (cursor < direct.length && Date.now() < stopAt) {
      const { id } = direct[cursor++];
      try {
        const readAt = new Date().toISOString();
        const sessions = type === 'hotspot' ? await listHotspotActiveStrict(id) : await listPppActiveStrict(id, false);
        readings.set(id, { id, ok: true, readAt, active: areaLimited ? null : sessions.length });
      } catch {
        readings.set(id, { id, ok: false, readAt: null, active: null });
      }
    }
  }));
  const ids = devices.map(d => d.id);
  invalidateDisplaySessions(ids, type);
  let last = new Map<string, string>();
  let historyUnavailable = false;
  try {
    await storeSessionObservations(type, [...readings.values()]);
  } catch {
    historyUnavailable = true;
  }
  try {
    last = await lastSessionObservations(type, ids);
  } catch {
    historyUnavailable = true;
  }
  const observations = devices.map(({ id, name }) => {
    const source = readings.get(id);
    const readAt = source?.ok && source.readAt && Number.isFinite(Date.parse(source.readAt)) ? source.readAt : null;
    const previous = last.get(id) ?? null;
    const lastReadAt = readAt && (!previous || readAt > previous) ? readAt : previous;
    return {
      type, routerId: id, name,
      status: readAt ? 'ready' as const : 'failed' as const,
      active: readAt && !areaLimited ? source?.active ?? null : null,
      readAt, lastReadAt,
      needsReview: !!readAt && !!source?.issue,
    };
  });
  return { observations, closed, historyUnavailable, warning: warning || observations.some(r => r.needsReview) };
}

export async function POST(request: NextRequest) {
  const stopAt = Date.now() + (maxDuration - 45) * 1000;
  const authCheck = await requireAnyPermission(['customers.isolate', 'network.edit']);
  if (!authCheck.authorized) return authCheck.response;
  const scope = await resolveSessionOperatorScope(authCheck.session);
  const params = request.nextUrl.searchParams;
  const type = params.get('type') ?? 'all';
  const routerId = params.get('routerId');
  if ((type !== 'pppoe' && type !== 'hotspot' && type !== 'all') || params.getAll('type').length > 1 ||
    params.getAll('routerId').length > 1 || (routerId !== null && (!routerId.trim() || routerId.trim() !== routerId || routerId === 'all'))) {
    return resultJson({ success: false, error: 'حدّد نوع الجلسات وراوترًا واحدًا أو اترك النطاق دون مرشّح.' }, 400);
  }
  const access = intersectRouterScope(scope, routerId, 'id');
  if (!access.allowed) return resultJson({ success: false, error: 'هذا النطاق غير متاح للمزامنة.' }, 403);
  try {
    const devices = await prisma.router.findMany({
      where: { isActive: true, ...access.where },
      select: { id: true, name: true, authMode: true },
      orderBy: { id: 'asc' },
    });
    const kinds: SessionKind[] = type === 'all' ? ['pppoe', 'hotspot'] : [type];
    const groups = [];
    for (const kind of kinds) groups.push(await syncKind(kind, devices, !!scope.allowedAreaId, stopAt));
    const observations = groups.flatMap(g => g.observations);
    const ready = observations.filter(row => row.status === 'ready').length;
    const failed = observations.length - ready;
    const historyUnavailable = groups.some(g => g.historyUnavailable);
    const warning = groups.some(g => g.warning);
    const state = !observations.length ? 'empty' : !ready ? 'failed' :
      failed || warning || historyUnavailable ? 'partial' : 'complete';
    const message = state === 'empty' ? 'لا يوجد راوتر نشط في النطاق المحدد.' :
      state === 'failed' ? 'تعذّرت قراءة جميع المصادر. عدد الجلسات غير معلوم.' :
        state === 'partial' ? 'اكتمل جزء من المزامنة. راجع تفاصيل المصادر.' : 'تمت قراءة جميع المصادر.';
    const summary = {
      state, ready, failed, total: observations.length,
      closed: groups.reduce((n, g) => n + g.closed, 0),
      historyUnavailable, warning, areaLimited: !!scope.allowedAreaId, observations,
    };
    const status = { empty: 404, failed: 503, partial: 207, complete: 200 };
    return resultJson({
      success: state === 'complete', message, summary,
      ...(!ready ? { error: message } : {}),
    }, status[state]);
  } catch {
    return resultJson({ success: false, error: 'تعذّر استكمال مزامنة الجلسات. حدّث القائمة قبل المحاولة مجددًا.' }, 500);
  }
}
