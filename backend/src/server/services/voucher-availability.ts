import type { hotspotVoucher, Prisma } from '@prisma/client';

export async function availableVouchers<T extends Pick<hotspotVoucher,
  'code' | 'pausedAt' | 'status' | 'firstLoginAt' | 'lastUsedBy' | 'orderId' | 'expiresAt'>>(
  db: Prisma.TransactionClient, rows: T[],
) {
  // RADIUS can already have recorded first use before the periodic status sync.
  const blocked = new Set<string>();
  for (let i = 0; i < rows.length; i += 1000) {
    const names = rows.slice(i, i + 1000).map(v => v.code);
    const [disabled, used, archived] = await Promise.all([
      db.radcheck.findMany({ where: { username: { in: names }, attribute: 'Auth-Type', value: 'Reject' }, select: { username: true } }),
      db.radacct.groupBy({ by: ['username'], where: { username: { in: names } } }),
      db.radacctUsageArchive.findMany({ where: { username: { in: names } }, select: { username: true } }),
    ]);
    for (const r of [...disabled, ...used, ...archived]) blocked.add(r.username.toLowerCase());
  }
  const now = Date.now();
  return rows.filter(v => !v.pausedAt && v.status === 'WAITING' && !v.firstLoginAt && !v.lastUsedBy && !v.orderId &&
    (!v.expiresAt || v.expiresAt.getTime() > now) && !blocked.has(v.code.toLowerCase()));
}
