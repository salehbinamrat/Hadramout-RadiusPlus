import 'server-only';
import { prisma } from '@/server/db/client';

// No join rows means "inherit the role". An empty or partly invalid replacement
// must never silently turn into a reset. Reset has its own explicit endpoint.
export async function permissionRows(keys: unknown) {
  if (!Array.isArray(keys) || !keys.length || keys.length > 500 ||
      keys.some(key => typeof key !== 'string' || !key.trim()) || new Set(keys).size !== keys.length) return null;
  const found = await prisma.permission.findMany({
    where: { isActive: true, key: { in: keys } }, select: { id: true, key: true },
  });
  const exact = new Set(found.map(row => row.key));
  if (found.length !== keys.length || keys.some(key => !exact.has(key))) return null;
  return found.map(row => ({ id: crypto.randomUUID(), permissionId: row.id }));
}
