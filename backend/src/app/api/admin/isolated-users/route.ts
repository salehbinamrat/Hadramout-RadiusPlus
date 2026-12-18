import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';

const DEFAULT_LIMIT = 500;
const MAX_LIMIT = 2000;

export async function GET(request: NextRequest) {
  try {
    // Verify admin authentication
    const authCheck = await requirePermission('customers.view');
    if (!authCheck.authorized) return authCheck.response;
    const operatorScope = await resolveSessionOperatorScope(authCheck.session);

    const { searchParams } = new URL(request.url);
    const rawLimit = Number.parseInt(searchParams.get('limit') || String(DEFAULT_LIMIT), 10);
    const limit = Number.isFinite(rawLimit)
      ? Math.min(Math.max(rawLimit, 1), MAX_LIMIT)
      : DEFAULT_LIMIT;

    const routerScopeFilter =
      operatorScope.allowedRouterIds !== null
        ? { routerId: { in: operatorScope.allowedRouterIds } }
        : {};

    const isolatedUsers = await prisma.pppoeUser.findMany({
      where: {
        status: {
          in: ['isolated', 'suspended'],
        },
        ...routerScopeFilter,
      },
      select: {
        id: true,
        username: true,
        name: true,
        phone: true,
        email: true,
        status: true,
        expiredAt: true,
        createdAt: true,
        customerId: true,
        area: {
          select: { name: true },
        },
        profile: {
          select: {
            name: true,
            price: true,
          },
        },
        invoices: {
          where: {
            status: {
              in: ['PENDING', 'OVERDUE'],
            },
          },
          select: {
            id: true,
            amount: true,
            invoiceNumber: true,
            dueDate: true,
            status: true,
            paymentLink: true,
            paymentToken: true,
          },
          orderBy: { createdAt: 'desc' },
          take: 50,
        },
      },
      orderBy: {
        expiredAt: 'desc',
      },
      take: limit,
    });

    const usernames = isolatedUsers.map((u) => u.username);
    const activeSessions =
      usernames.length > 0
        ? await prisma.radacct.findMany({
            where: {
              username: {
                in: usernames,
              },
              acctstoptime: null,
            },
            select: {
              username: true,
              framedipaddress: true,
              acctstarttime: true,
              nasipaddress: true,
            },
            orderBy: { acctstarttime: 'desc' },
            take: Math.min(usernames.length * 2, MAX_LIMIT * 2),
          })
        : [];

    // Map sessions to users (keep latest session per username)
    const sessionsMap = new Map<string, (typeof activeSessions)[number]>();
    for (const session of activeSessions) {
      if (!sessionsMap.has(session.username)) {
        sessionsMap.set(session.username, session);
      }
    }

    // Combine data
    const result = isolatedUsers.map((user) => {
      const session = sessionsMap.get(user.username);
      const totalUnpaid = user.invoices.reduce((sum, inv) => sum + Number(inv.amount), 0);

      return {
        id: user.id,
        username: user.username,
        name: user.name,
        phone: user.phone,
        email: user.email,
        status: user.status,
        expiredAt: user.expiredAt,
        createdAt: user.createdAt,
        customerId: user.customerId || null,
        areaName: user.area?.name || null,
        profileName: user.profile?.name,
        profilePrice: user.profile?.price,
        unpaidInvoicesCount: user.invoices.length,
        totalUnpaid: totalUnpaid,
        unpaidInvoices: user.invoices,
        // Session info
        isOnline: !!session,
        ipAddress: session?.framedipaddress || null,
        loginTime: session?.acctstarttime || null,
        nasIp: session?.nasipaddress || null,
      };
    });

    // Statistics
    const stats = {
      totalIsolated: result.length,
      totalOnline: result.filter((u) => u.isOnline).length,
      totalOffline: result.filter((u) => !u.isOnline).length,
      totalUnpaidAmount: result.reduce((sum, u) => sum + u.totalUnpaid, 0),
      totalUnpaidInvoices: result.reduce((sum, u) => sum + u.unpaidInvoicesCount, 0),
    };

    return NextResponse.json({
      success: true,
      data: result,
      stats,
      meta: {
        limit,
        truncated: isolatedUsers.length >= limit,
      },
    });
  } catch (error: any) {
    console.error('Get isolated users error:', error);
    return NextResponse.json(
      { success: false, error: 'Internal server error' },
      { status: 500 },
    );
  }
}
