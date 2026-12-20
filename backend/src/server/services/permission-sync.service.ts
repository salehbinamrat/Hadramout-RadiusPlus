import 'server-only';
import { AdminRole } from '@prisma/client';
import { prisma } from '@/server/db/client';
import { PERMISSIONS, ROLE_TEMPLATES } from '../../../prisma/seeds/permissions';

/**
 * Brings the permission tables in line with prisma/seeds/permissions.ts:
 *  1. adds permissions that are in the code but not in the database;
 *  2. links KEPEGAWAIAN permissions to the roles whose template lists them;
 * Custom grants are an explicit replacement, not a subset to refill on login.
 * They can only be changed through an authorized management request.
 */
export async function syncPermissions(): Promise<{ created: number; userLinks: number }> {
  const existing = await prisma.permission.findMany({ select: { id: true, key: true } });
  const idByKey = new Map(existing.map((p) => [p.key, p.id]));
  let created = 0;

  for (const perm of PERMISSIONS) {
    if (idByKey.has(perm.key)) continue;
    const row = await prisma.permission.create({
      data: { id: crypto.randomUUID(), key: perm.key, name: perm.name, description: perm.description, category: perm.category, isActive: true },
    });
    idByKey.set(perm.key, row.id);
    created++;
  }

  const kepKeys = PERMISSIONS.filter((p) => p.category === 'KEPEGAWAIAN').map((p) => p.key);

  for (const [role, keys] of Object.entries(ROLE_TEMPLATES)) {
    for (const key of keys.filter((k) => kepKeys.includes(k))) {
      const permissionId = idByKey.get(key);
      if (!permissionId) continue;
      await prisma.rolePermission.upsert({
        where: { role_permissionId: { role: role as AdminRole, permissionId } },
        update: {},
        create: { id: crypto.randomUUID(), role: role as AdminRole, permissionId },
      });
    }
  }

  return { created, userLinks: 0 };
}

// Runs once per server process, the first time any user's permissions are read,
// so every install heals itself after an update, whichever way it was updated.
let syncOnce: Promise<void> | null = null;
export function ensurePermissionsSynced(): Promise<void> {
  if (!syncOnce) {
    syncOnce = syncPermissions()
      .then((r) => {
        if (r.created || r.userLinks) console.log(`[permissions] synced: ${r.created} new, ${r.userLinks} user links`);
      })
      .catch((e) => {
        console.error('[permissions] auto-sync failed, will retry:', e);
        syncOnce = null;
      });
  }
  return syncOnce;
}
