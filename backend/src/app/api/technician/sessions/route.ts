import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { monitorAccess, onlineWhere, pageInfo } from '@/server/services/technician/monitor-access';
import {
  loadPaymentStatus,
  TECH_CUSTOMER_SELECT,
} from '@/server/services/technician/connectivity.service';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

function fmtBytes(b: number): string {
  if (b >= 1073741824) return `${(b / 1073741824).toFixed(2)} GB`;
  if (b >= 1048576) return `${(b / 1048576).toFixed(2)} MB`;
  if (b >= 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${b} B`;
}

function fmtDuration(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export async function GET(req: NextRequest) {
  const q = await monitorAccess(req);
  if (q instanceof NextResponse) return q;
  const { snap } = q;

  const where = onlineWhere(q);
  const total = await prisma.pppoeUser.count({ where });
  const pagination = pageInfo(q, total);
  const customers = await prisma.pppoeUser.findMany({
    where, select: TECH_CUSTOMER_SELECT,
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    skip: (pagination.page - 1) * q.limit, take: q.limit,
  });
  const payment = await loadPaymentStatus(customers.map(c => c.id));
  const sessions = customers.map(c => {
    const s = snap.sessions.get(c.username)!;
    const routerId = s.routerId ?? c.router?.id ?? null;
    const routerName = s.routerName ?? c.router?.name ?? null;
    return {
      id: `${s.source}-${s.username}`,
      username: s.username,
      source: s.source,
      sessionId: s.sessionId,
      framedIpAddress: s.ip ?? '',
      macAddress: s.mac ?? '',
      startTime: s.startTime ?? '',
      duration: s.uptimeSec,
      durationFormatted: fmtDuration(s.uptimeSec),
      uploadFormatted: fmtBytes(s.rxBytes),
      downloadFormatted: fmtBytes(s.txBytes),
      totalFormatted: fmtBytes(s.rxBytes + s.txBytes),
      router: routerId ? { id: routerId, name: routerName ?? '' } : null,
      status: c.status,
      user: {
        id: c.id,
        customerId: c.customerId,
        name: c.name ?? '',
        phone: c.phone ?? '',
        profile: c.profile?.name ?? '',
        area: c.area ?? null,
      },
      customer: { ...c, paymentStatus: payment.get(c.id) ?? 'paid' },
    };
  });
  const radius = [...snap.sessions.values()].filter(s => s.source === 'radius').length;
  const isolated = await prisma.pppoeUser.count({
    where: { AND: [snap.where, { status: { in: ['isolated', 'suspended'] }, username: { in: [...snap.sessions.keys()] } }] },
  });
  return NextResponse.json({
    sessions, pagination, routers: snap.routers,
    summary: { radius, mikrotik: snap.sessions.size - radius, isolated, unreachableRouters: snap.unreachableRouters },
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}
