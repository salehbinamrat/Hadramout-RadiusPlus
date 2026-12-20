import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { intersectRouterScope } from '@/server/auth/tenant-scope';
import { prisma } from '@/server/db/client';
import { RouterOSAPI } from 'node-routeros';
import { decryptSecret } from '@/server/crypto/secret-vault';
import { parseUptime } from '@/server/services/mikrotik/active-sessions.service';

type Protocol = 'hotspot' | 'pppoe';
type Router = {
  id: string; name: string; ipAddress: string; nasname: string;
  username: string | null; password: string | null; port: number | null;
};
type Row = Record<string, string>;
const headers = { 'Cache-Control': 'private, no-store' };

function formatBytes(bytes: number | null) {
  if (bytes == null) return null;
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return Number((bytes / 1024 ** i).toFixed(2)) + ' ' + units[i];
}

function formatDuration(seconds: number | null) {
  if (seconds == null) return null;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours > 0) return `${hours}h ${minutes}m`;
  return minutes > 0 ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
}

function counter(value?: string): number | null {
  if (value == null || !/^\d+$/.test(value)) return null;
  return Number.isSafeInteger(Number(value)) ? Number(value) : null;
}

async function within<T>(work: Promise<T>, ms = 12_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('read timeout')), ms);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

async function readDevice(router: Router, type: Protocol) {
  if (!router.username || !router.password) throw new Error('unconfigured');
  const api = new RouterOSAPI({
    host: router.ipAddress || router.nasname, port: router.port || 8728, user: router.username,
    password: decryptSecret(router.password), timeout: 10,
  });
  let transportFailed = false;
  api.on('error', () => { transportFailed = true; });
  try {
    await within(api.connect());
    const hotspot = type === 'hotspot';
    const rows: Row[] = await within(api.write(hotspot ? '/ip/hotspot/active/print' : '/ppp/active/print'));
    const username = (row: Row) => (hotspot ? row.user : row.name) || row.username;
    if (transportFailed || !Array.isArray(rows) ||
        rows.some(row => !row || typeof username(row) !== 'string' || !username(row).trim())) {
      throw new Error('incomplete session list');
    }
    const sampledAt = new Date();
    // A failed interface read loses the counters, not the measured session count.
    const interfaces = new Map<string, Row>();
    if (!hotspot && rows.length) {
      try {
        const counters: Row[] = await within(api.write('/interface/print'));
        for (const iface of counters) {
          const name = iface.type === 'pppoe-in' && iface.name?.match(/^(?:<pppoe-(.+)>|pppoe-(.+))$/);
          if (name) interfaces.set(name[1] || name[2], iface);
        }
      } catch {
        interfaces.clear();
      }
    }
    const sessions = rows.map((row, index) => {
      const name = username(row);
      const iface = interfaces.get(name);
      const uploadBytes = counter(row['bytes-in'] ?? iface?.['rx-byte']);
      const downloadBytes = counter(row['bytes-out'] ?? iface?.['tx-byte']);
      const totalBytes = uploadBytes == null || downloadBytes == null ? null : uploadBytes + downloadBytes;
      const duration = row.uptime && /^(?:\d+[wdhms])+$/.test(row.uptime) ? parseUptime(row.uptime) : null;
      const sessionId = row['session-id'] || row['.id'] || '';
      return {
        id: [router.id, type, name, sessionId || index].join('-'), type, username: name, sessionId,
        nasIpAddress: router.ipAddress || router.nasname, framedIpAddress: row.address || row['local-address'] || '',
        macAddress: row['mac-address'] || row['caller-id'] || '',
        startTime: duration == null ? null : new Date(+sampledAt - duration * 1000).toISOString(),
        duration, durationFormatted: formatDuration(duration),
        uploadBytes, downloadBytes, totalBytes,
        uploadFormatted: formatBytes(uploadBytes), downloadFormatted: formatBytes(downloadBytes), totalFormatted: formatBytes(totalBytes),
        router: { id: router.id, name: router.name }, source: 'realtime', sampledAt: sampledAt.toISOString(),
      };
    });
    return { sessions, sampledAt: sampledAt.toISOString() };
  } finally {
    try { await within(Promise.resolve(api.close()), 2000); } catch { /* bounded cleanup */ }
  }
}

async function readSource(router: Router, type: Protocol, areaId: string | null, search: string) {
  const source = { routerId: router.id, type };
  try {
    const { sessions, sampledAt } = await readDevice(router, type);
    const names = [...new Set(sessions.map(row => row.username))];
    // Always match against the same router. A branch operator is only
    // allowed to see PPP sessions linked to that branch's subscribers.
    const users = names.length && type === 'pppoe' ? await prisma.pppoeUser.findMany({
      where: { username: { in: names }, routerId: router.id, ...(areaId && { areaId }) },
      select: { id: true, username: true, name: true, phone: true, profile: { select: { name: true } } },
    }) : [];
    const vouchers = names.length && type === 'hotspot' ? await prisma.hotspotVoucher.findMany({
      where: { code: { in: names }, routerId: router.id },
      select: { id: true, code: true, status: true, profile: { select: { name: true } } },
    }) : [];
    const byName = new Map(users.map(user => [user.username, user]));
    const byCode = new Map(vouchers.map(voucher => [voucher.code, voucher]));
    const visible = sessions.flatMap(session => {
      const user = byName.get(session.username) ?? null;
      if (areaId && !user) return [];
      if (search && ![session.username, session.framedIpAddress, session.macAddress, user?.name, user?.phone]
        .some(value => value?.toLowerCase().includes(search))) return [];
      return [{ ...session, user, voucher: byCode.get(session.username) ?? null }];
    });
    return { sessions: visible, observation: {
      ...source, status: 'ready', sampledAt, count: visible.length,
      countersAvailable: visible.every(row => row.totalBytes != null), reason: null,
    } };
  } catch {
    return { sessions: [], observation: {
      ...source, status: 'failed', sampledAt: null, count: null, countersAvailable: false,
      reason: !router.username || !router.password ? 'بيانات الاتصال غير مكتملة.' : 'تعذّرت قراءة الجلسات لهذا المصدر.',
    } };
  }
}

/** Counts are exact only if every requested source for that measure succeeded.
 * Partial rows remain usable with their own timestamps and source coverage. */
export async function GET(request: NextRequest) {
  const auth = await requirePermission('sessions.view');
  if (!auth.authorized) return auth.response;
  try {
    const params = request.nextUrl.searchParams;
    const type = params.get('type');
    if (type && type !== 'hotspot' && type !== 'pppoe') {
      return NextResponse.json({ error: 'نوع الجلسة غير صالح.' }, { status: 400, headers });
    }
    const scope = await resolveSessionOperatorScope(auth.session);
    const access = intersectRouterScope(scope, params.get('routerId'), 'id');
    if (!access.allowed || (scope.allowedAreaId && type === 'hotspot')) {
      return NextResponse.json({ error: 'ليس لديك صلاحية عرض جلسات هذه الشبكة.' }, { status: 403, headers });
    }
    const search = params.get('search')?.trim().toLowerCase() || '';
    const routers = await prisma.router.findMany({
      where: { ...access.where, isActive: true },
      select: { id: true, name: true, nasname: true, ipAddress: true, username: true, password: true, port: true },
    });
    const protocols: Protocol[] = type === 'pppoe' || type === 'hotspot' ? [type] : scope.allowedAreaId ? ['pppoe'] : ['hotspot', 'pppoe'];
    const jobs = routers.flatMap(router => protocols.map(protocol => ({ router, protocol })));
    const results: Awaited<ReturnType<typeof readSource>>[] = [];
    let next = 0;
    async function worker() {
      while (next < jobs.length) {
        const index = next++;
        const { router, protocol } = jobs[index];
        results[index] = await readSource(router, protocol, scope.allowedAreaId, search);
      }
    }
    await Promise.all(Array.from({ length: Math.min(jobs.length, 8) }, worker));
    const observations = results.map(result => result.observation);
    const sessions = results.flatMap(result => result.sessions);
    const ready = observations.filter(item => item.status === 'ready').length;
    const complete = ready > 0 && ready === observations.length;
    const status = !routers.length ? 'no_routers' : !ready ? 'unavailable' : complete ? 'ready' : 'partial';
    const count = (protocol: Protocol) => {
      const selected = observations.filter(o => o.type === protocol);
      return selected.length && selected.every(o => o.status === 'ready')
        ? sessions.filter(row => row.type === protocol).length : null;
    };
    const sum = (key: 'uploadBytes' | 'downloadBytes' | 'totalBytes') =>
      complete && sessions.every(row => row[key] != null)
        ? sessions.reduce((total, row) => total + row[key]!, 0) : null;
    const totalBandwidth = sum('totalBytes');
    const note = {
      no_routers: 'لا توجد راوترات مفعّلة في النطاق المطلوب.',
      unavailable: 'تعذّرت قراءة جميع مصادر الجلسات المطلوبة.',
      partial: 'بعض المصادر غير متاحة. تظهر الجلسات المقروءة فقط.',
      ready: totalBandwidth === null ? 'اكتملت قراءة الجلسات ونقصت عدّادات النقل.' : 'اكتملت قراءة الجلسات من MikroTik.',
    }[status];
    return NextResponse.json({
      success: ready > 0, status, source: 'mikrotik-api', routersQueried: routers.length, note,
      ...(status === 'unavailable' && { error: note }),
      coverage: { expected: observations.length, ready, failed: observations.length - ready, observations },
      sessions,
      stats: {
        total: complete ? sessions.length : null, hotspot: count('hotspot'), pppoe: count('pppoe'),
        totalUpload: sum('uploadBytes'), totalDownload: sum('downloadBytes'),
        totalBandwidth, totalBandwidthFormatted: formatBytes(totalBandwidth),
      },
    }, { status: status === 'unavailable' ? 503 : 200, headers });
  } catch {
    return NextResponse.json({ error: 'تعذّر تحميل بيانات الجلسات الحية.' }, { status: 500, headers });
  }
}
