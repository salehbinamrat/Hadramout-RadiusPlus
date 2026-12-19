import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { monitorAccess, pageInfo, customerSearch } from '@/server/services/technician/monitor-access';
import {
  offlineWhere,
  loadPaymentStatus,
  loadLastOnline,
  TECH_CUSTOMER_SELECT,
} from '@/server/services/technician/connectivity.service';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const q = await monitorAccess(req);
  if (q instanceof NextResponse) return q;
  const { snap } = q;

  const search = customerSearch(q.search);
  const match = (state: 'offline' | 'unknown' | 'all') => ({ AND: [offlineWhere(snap, state), search] });
  const [offline, unknown] = await Promise.all([
    prisma.pppoeUser.count({ where: match('offline') }),
    prisma.pppoeUser.count({ where: match('unknown') }),
  ]);
  const total = q.state === 'all' ? offline + unknown : q.state === 'offline' ? offline : unknown;
  const pagination = pageInfo(q, total);
  const users = await prisma.pppoeUser.findMany({
    where: match(q.state), select: TECH_CUSTOMER_SELECT,
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    skip: (pagination.page - 1) * q.limit, take: q.limit,
  });

  const [payment, lastOnline] = await Promise.all([
    loadPaymentStatus(users.map((u) => u.id)),
    loadLastOnline(users, snap),
  ]);
  const bad = new Set(snap.unreachableRouterIds);

  const data = users.map((u) => ({
    ...u,
    paymentStatus: payment.get(u.id) ?? 'paid',
    connection: u.routerId && bad.has(u.routerId) ? 'unknown' : 'offline',
    lastOnlineAt: lastOnline.get(u.username) ?? null,
  }));

  return NextResponse.json({
    users: data,
    total,
    pagination, routers: snap.routers,
    summary: { offline, unknown, unreachableRouters: snap.unreachableRouters },
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}
