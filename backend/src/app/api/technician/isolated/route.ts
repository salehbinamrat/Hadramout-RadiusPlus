import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { monitorAccess } from '@/server/services/technician/monitor-access';
import {
  loadPaymentStatus,
  TECH_CUSTOMER_SELECT,
} from '@/server/services/technician/connectivity.service';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const q = await monitorAccess(req);
  if (q instanceof NextResponse) return q;
  const { snap } = q;
  // Isolated/suspended customers with their unpaid invoices and full record.
  const users = await prisma.pppoeUser.findMany({
    where: { AND: [snap.where, { status: { in: ['isolated', 'suspended'] } }] },
    select: {
      ...TECH_CUSTOMER_SELECT,
      invoices: {
        where: { status: { in: ['PENDING', 'OVERDUE'] } },
        select: { id: true, invoiceNumber: true, amount: true, dueDate: true, status: true },
        orderBy: { dueDate: 'asc' },
      },
    },
    orderBy: { name: 'asc' },
  });

  // Online = same rule as the Online page (RADIUS + live router sessions).
  const payment = await loadPaymentStatus(users.map((u) => u.id));

  const data = users.map((u) => {
    const { invoices, ...customer } = u;
    const live = snap.sessions.get(u.username);
    const routerDown = !live && !!u.routerId && snap.unreachableRouterIds.includes(u.routerId);
    return {
      id: u.id,
      username: u.username,
      name: u.name,
      phone: u.phone,
      status: u.status,
      profileName: u.profile?.name ?? '-',
      profilePrice: u.profile?.price ?? 0,
      totalUnpaid: invoices.reduce((sum, inv) => sum + inv.amount, 0),
      unpaidInvoicesCount: invoices.length,
      isOnline: !!live,
      connection: live ? 'online' : routerDown ? 'unknown' : 'offline',
      source: live?.source ?? null,
      ipAddress: live?.ip ?? null,
      areaName: u.area?.name ?? null,
      routerName: u.router?.name ?? null,
      expiredAt: u.expiredAt,
      unpaidInvoices: invoices,
      customer: { ...customer, paymentStatus: payment.get(u.id) ?? 'paid' },
    };
  });

  const stats = {
    totalIsolated: data.length,
    totalOnline: data.filter((d) => d.connection === 'online').length,
    totalOffline: data.filter((d) => d.connection === 'offline').length,
    totalUnknown: data.filter((d) => d.connection === 'unknown').length,
    totalUnpaidAmount: data.reduce((sum, d) => sum + d.totalUnpaid, 0),
  };

  return NextResponse.json({ success: true, data, stats, unreachableRouters: snap.unreachableRouters }, { headers: { 'Cache-Control': 'private, no-store' } });
}
