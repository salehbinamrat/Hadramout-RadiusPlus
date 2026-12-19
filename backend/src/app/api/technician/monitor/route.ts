import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { monitorAccess, onlineWhere, pageInfo, customerSearch } from '@/server/services/technician/monitor-access';
import {
  offlineWhere,
} from '@/server/services/technician/connectivity.service';

export const dynamic = 'force-dynamic';

function formatUptime(seconds: number): string {
  if (!seconds) return '0s';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

function fmtBytes(b: number): string {
  if (b >= 1073741824) return `${(b / 1073741824).toFixed(2)} GB`;
  if (b >= 1048576) return `${(b / 1048576).toFixed(2)} MB`;
  if (b >= 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${b} B`;
}

export async function GET(req: NextRequest) {
  const q = await monitorAccess(req);
  if (q instanceof NextResponse) return q;
  const { snap } = q;

  const showOnline = q.view === 'all' || q.view === 'online';
  const showIsolated = q.view === 'all' || q.view === 'isolated';
  const online = onlineWhere(q);
  const isolated = { AND: [snap.where, { status: { in: ['isolated', 'suspended'] } }, customerSearch(q.search)] };
  const [statusCounts, onlineCount, offlineCount, unknownCount, isolatedCount] = await Promise.all([
    prisma.pppoeUser.groupBy({ by: ['status'], where: snap.where, _count: { id: true } }),
    showOnline ? prisma.pppoeUser.count({ where: online }) : 0,
    prisma.pppoeUser.count({ where: offlineWhere(snap, 'offline') }),
    prisma.pppoeUser.count({ where: offlineWhere(snap, 'unknown') }),
    showIsolated ? prisma.pppoeUser.count({ where: isolated }) : 0,
  ]);
  const pagination = pageInfo(q, onlineCount);
  const isolatedPagination = pageInfo(q, isolatedCount);
  const [onlineCustomers, isolatedCustomers] = await Promise.all([
    showOnline ? prisma.pppoeUser.findMany({
      where: online,
      select: {
        username: true, name: true, phone: true, profile: { select: { name: true } },
        area: { select: { name: true } }, router: { select: { name: true } },
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      skip: (pagination.page - 1) * q.limit, take: q.limit,
    }) : [],
    showIsolated ? prisma.pppoeUser.findMany({
      where: isolated,
      select: {
        id: true, username: true, name: true, phone: true, expiredAt: true,
        profile: { select: { name: true } }, area: { select: { name: true } },
      },
      orderBy: [{ expiredAt: 'asc' }, { id: 'asc' }],
      skip: (isolatedPagination.page - 1) * q.limit, take: q.limit,
    }) : [],
  ]);

  const countByStatus: Record<string, number> = {};
  for (const row of statusCounts) countByStatus[row.status] = row._count.id;

  const sessions = onlineCustomers.map(c => {
    const s = snap.sessions.get(c.username)!;
    return {
      uniqueId: `${s.source}-${s.username}`,
      username: s.username,
      source: s.source,
      framedIp: s.ip ?? '-',
      nasIp: '-',
      uptimeSec: s.uptimeSec,
      uptime: formatUptime(s.uptimeSec),
      download: fmtBytes(s.txBytes),
      upload: fmtBytes(s.rxBytes),
      customerName: c.name ?? null,
      customerPhone: c.phone ?? null,
      profileName: c.profile?.name ?? null,
      areaName: c.area?.name ?? null,
      routerName: s.routerName ?? c.router?.name ?? null,
    };
  });

  const stats = {
    online: snap.sessions.size,
    offline: offlineCount,
    unknown: unknownCount,
    isolated: (countByStatus.isolated ?? 0) + (countByStatus.suspended ?? 0),
    active: countByStatus['active'] ?? 0,
    stopped: countByStatus['stopped'] ?? 0,
    total: Object.values(countByStatus).reduce((a, b) => a + b, 0),
  };

  return NextResponse.json({
    stats, pagination, isolatedPagination, routers: snap.routers,
    sessions,
    isolatedCustomers,
    unreachableRouters: snap.unreachableRouters,
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}
