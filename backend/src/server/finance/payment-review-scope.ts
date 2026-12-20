import type { Prisma } from '@prisma/client';
import { buildOperatorScope, type OperatorScope } from '@/server/auth/tenant-scope';

// Reload after locking the reviewer. A custom assignment replaces, rather
// than extends, the role template, even when its permissions are inactive.
export async function paymentWriteScope(
  tx: Prisma.TransactionClient, actor: OperatorScope, required: readonly string[],
) {
  if (actor.isDenied) return null;
  await tx.$queryRaw`SELECT id FROM admin_users WHERE id = ${actor.userId} FOR UPDATE`;
  const assignment = { permission: { select: { key: true, isActive: true } } } as const;
  const row = await tx.adminUser.findUnique({
    where: { id: actor.userId },
    select: {
      id: true, role: true, isActive: true, areaId: true, collectorRouterIds: true,
      userPermissions: { select: assignment },
    },
  });
  if (!row?.isActive || row.id !== actor.userId || row.role !== actor.role) return null;
  const scope = buildOperatorScope(row);
  if (scope.isDenied) return null;
  if (scope.isGlobal) return scope;
  const grants = row.userPermissions.length ? row.userPermissions :
    await tx.rolePermission.findMany({ where: { role: row.role }, select: assignment });
  return required.every(key => grants.some(g => g.permission.isActive && g.permission.key === key)) ? scope : null;
}
