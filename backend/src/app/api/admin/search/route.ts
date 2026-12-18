import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { checkAuth } from '@/server/middleware/api-auth';
import { getUserPermissions, isSuperAdmin } from '@/server/auth/permissions';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const LIMIT = 5;

/**
 * GET /api/admin/search?q=…
 *
 * Read-only header search for the admin panel. Respects both RBAC permissions
 * and tenant/router operator isolation (`resolveSessionOperatorScope`).
 */
export async function GET(request: NextRequest) {
  const auth = await checkAuth();
  if (!auth.authorized) return auth.response;

  const q = (new URL(request.url).searchParams.get('q') || '').trim().slice(0, 64);
  if (q.length < 2) {
    return NextResponse.json({ success: true, query: q, customers: [], invoices: [], tickets: [] });
  }

  try {
    const [superAdmin, operatorScope] = await Promise.all([
      isSuperAdmin(auth.userId),
      resolveSessionOperatorScope(auth.session),
    ]);
    const perms = superAdmin ? [] : await getUserPermissions(auth.userId);
    const can = (p: string) => superAdmin || perms.includes(p);

    const allowedRouterIds = operatorScope.allowedRouterIds;
    const hasScopedRouters = allowedRouterIds !== null;
    if (hasScopedRouters && allowedRouterIds.length === 0) {
      return NextResponse.json({ success: true, query: q, customers: [], invoices: [], tickets: [] });
    }

    const routerFilter = hasScopedRouters ? { routerId: { in: allowedRouterIds } } : {};

    const [customers, invoices] = await Promise.all([
      can('customers.view')
        ? prisma.pppoeUser.findMany({
            where: {
              ...routerFilter,
              OR: [
                { name: { contains: q } },
                { username: { contains: q } },
                { customerId: { contains: q } },
                { phone: { contains: q } },
              ],
            },
            select: { id: true, name: true, username: true, customerId: true, status: true },
            orderBy: { name: 'asc' },
            take: LIMIT,
          })
        : Promise.resolve([]),
      can('invoices.view')
        ? prisma.invoice.findMany({
            where: {
              ...(hasScopedRouters ? { user: { routerId: { in: allowedRouterIds } } } : {}),
              OR: [
                { invoiceNumber: { contains: q } },
                { customerName: { contains: q } },
                { customerUsername: { contains: q } },
              ],
            },
            select: { id: true, invoiceNumber: true, customerName: true, amount: true, status: true },
            orderBy: { createdAt: 'desc' },
            take: LIMIT,
          })
        : Promise.resolve([]),
    ]);

    // Support tickets module is retired by owner decision; keep empty array for UI contract compatibility
    return NextResponse.json({ success: true, query: q, customers, invoices, tickets: [] });
  } catch (error) {
    console.error('[admin search] error:', error);
    return NextResponse.json({ success: false, error: 'تعذر تنفيذ البحث' }, { status: 500 });
  }
}
