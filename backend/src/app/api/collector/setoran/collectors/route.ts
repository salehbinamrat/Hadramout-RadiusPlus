import { NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { parseRouterIdList } from '@/server/auth/tenant-scope';
import { requireAnyPermission } from '@/server/middleware/api-auth';

/** Active collectors, for choosing who took a payment. Name and username only. */
export async function GET() {
  const authCheck = await requireAnyPermission(['invoices.edit', 'keuangan.edit']);
  if (!authCheck.authorized) return authCheck.response;

  const scope = await resolveSessionOperatorScope(authCheck.session);
  if (scope.isDenied) return NextResponse.json({ error: 'غير مصرح.' }, { status: 403 });
  const candidates = await prisma.adminUser.findMany({
    where: { role: 'COLLECTOR', isActive: true },
    select: { id: true, name: true, username: true, areaId: true, collectorRouterIds: true },
    orderBy: { name: 'asc' },
  });
  const collectors = candidates.filter(row => {
    if (scope.isGlobal) return true;
    if (scope.allowedAreaId && row.areaId !== scope.allowedAreaId) return false;
    if (!scope.allowedRouterIds?.length) return !!scope.allowedAreaId;
    return parseRouterIdList(row.collectorRouterIds).some(id => scope.allowedRouterIds!.includes(id));
  }).map(({ id, name, username }) => ({ id, name, username }));
  return NextResponse.json({ collectors }, { headers: { 'Cache-Control': 'private, no-store' } });
}
