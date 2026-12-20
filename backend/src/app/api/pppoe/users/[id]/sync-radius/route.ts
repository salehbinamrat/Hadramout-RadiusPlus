import type { NextRequest } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { buildPppoeScopeWhere, canAccessPppoeRecord, canAccessRouter } from '@/server/auth/tenant-scope';
import { ok, forbidden, notFound, serverError } from '@/lib/api-response';
import { prisma } from '@/server/db/client';
import { reloadFreeRadius } from '@/server/services/radius/freeradius.service';

// POST /api/pppoe/users/[id]/sync-radius — re-sync a single user to RADIUS tables
export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const authCheck = await requirePermission('customers.edit');
  if (!authCheck.authorized) return authCheck.response;

  try {
    const { id } = await params;
    const scope = await resolveSessionOperatorScope(authCheck.session);
    const filter = buildPppoeScopeWhere(scope);
    if (!filter.allowed || (!scope.isGlobal && !scope.allowedRouterIds?.length)) return forbidden();

    const result = await prisma.$transaction(async tx => {
      const user = await tx.pppoeUser.findFirst({
        where: { ...filter.where, id },
        select: {
          id: true, username: true, password: true, routerId: true, areaId: true, updatedAt: true,
          status: true, approvalStatus: true, connectionType: true, ipAddress: true, profile: { select: { groupName: true } },
        },
      });
      if (!user || user.id !== id || !canAccessPppoeRecord(scope, user) || !canAccessRouter(scope, user.routerId)) {
        return null;
      }
      if ((user.approvalStatus && user.approvalStatus !== 'approved') ||
          !['active', 'isolated'].includes(user.status) || user.connectionType !== 'PPPOE') return null;
      const { username, routerId: nasIdentifier } = user;

      // Claim this version first. A concurrent transfer or edit must veto all RADIUS changes.
      const claimed = await tx.pppoeUser.updateMany({
        where: { id, updatedAt: user.updatedAt, routerId: nasIdentifier, areaId: user.areaId },
        data: { syncedToRadius: true, lastSyncAt: new Date() },
      });
      if (claimed.count !== 1) return null;

      // MySQL null-safe equality matches only global rows for unassigned accounts.
      await tx.$executeRaw`
        DELETE FROM radcheck WHERE username = ${username} AND attribute = 'Cleartext-Password' AND nas_identifier <=> ${nasIdentifier}
      `;
      await tx.radcheck.create({
        data: { username, attribute: 'Cleartext-Password', op: ':=', value: user.password, nas_identifier: nasIdentifier },
      });

      await tx.$executeRaw`
        DELETE FROM radusergroup WHERE username = ${username} AND nas_identifier <=> ${nasIdentifier}
      `;
      if (user.profile || user.status === 'isolated') {
        await tx.radusergroup.create({
          data: { username, groupname: user.status === 'isolated' ? 'isolir' : user.profile!.groupName, priority: 0, nas_identifier: nasIdentifier },
        });
      }

      await tx.$executeRaw`
        DELETE FROM radreply WHERE username = ${username} AND attribute = 'Framed-IP-Address' AND nas_identifier <=> ${nasIdentifier}
      `;
      if (user.ipAddress) {
        await tx.radreply.create({
          data: { username, attribute: 'Framed-IP-Address', op: ':=', value: user.ipAddress, nas_identifier: nasIdentifier },
        });
      }
      return { username, nasIdentifier };
    });
    if (!result) return notFound('User');

    try {
      await reloadFreeRadius();
    } catch {
      console.warn('FreeRADIUS reload failed after user sync');
    }

    const { username, nasIdentifier } = result;
    return ok({ success: true, message: `تمت مزامنة ${username} مع RADIUS بنجاح${nasIdentifier ? ` (NAS: ${nasIdentifier})` : ' (global)'}` });
  } catch {
    return serverError();
  }
}
