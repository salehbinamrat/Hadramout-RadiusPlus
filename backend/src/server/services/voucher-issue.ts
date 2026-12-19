import type { Prisma } from '@prisma/client';
import { voucherInputError } from './voucher-deletion.ts';

// Compare the ASCII codes as MariaDB's case-insensitive unique index does.
// Query the names, not just whether a conflict exists. A collision discards only
// its own candidate. Grouped history avoids loading a row per past connection.
export async function reserveFreeCodes(
  tx: Prisma.TransactionClient, choices: Map<string, string>, count: number,
  groupPrefix: string, draw: () => string,
) {
  const exhausted = () => voucherInputError('تعذّر توفير رموز فريدة. جرّب بادئة أخرى أو طولًا أكبر.');
  const used = new Set(choices.keys());
  let pending = Array.from(choices.values());
  for (let round = 0; round < 32; round++) {
    let misses = 0;
    while (choices.size < count) {
      const code = draw();
      const key = code.toLowerCase();
      if (used.has(key)) {
        if (++misses > 200) throw exhausted();
        continue;
      }
      misses = 0;
      used.add(key);
      choices.set(key, code);
      pending.push(code);
    }
    for (let i = 0; i < pending.length; i += 2000) {
      const codes = pending.slice(i, i + 2000);
      const where = { username: { in: codes } };
      const groups = { groupname: { in: codes.map(code => groupPrefix + code) } };
      const conflicts = await Promise.all([
        tx.radcheck.groupBy({ by: ['username'], where }),
        tx.radreply.groupBy({ by: ['username'], where }),
        tx.radusergroup.groupBy({ by: ['username'], where }),
        tx.pppoeUser.findMany({ where, select: { username: true } }),
        tx.radacct.groupBy({ by: ['username'], where }),
        tx.radacctUsageArchive.findMany({ where, select: { username: true } }),
      ]);
      for (const rows of conflicts) for (const row of rows) choices.delete(row.username.toLowerCase().trimEnd());
      for (const row of await tx.hotspotVoucher.findMany({ where: { code: { in: codes } }, select: { code: true } })) {
        choices.delete(row.code.toLowerCase().trimEnd());
      }
      const existingGroups = await Promise.all([
        tx.radusergroup.groupBy({ by: ['groupname'], where: groups }),
        tx.radgroupreply.groupBy({ by: ['groupname'], where: groups }),
        tx.radgroupcheck.groupBy({ by: ['groupname'], where: groups }),
      ]);
      for (const rows of existingGroups) for (const row of rows) {
        choices.delete(row.groupname.slice(groupPrefix.length).toLowerCase().trimEnd());
      }
    }
    if (choices.size === count) return;
    pending = [];
  }
  throw exhausted();
}

export async function retryVoucherIssue<T>(run: () => Promise<T>): Promise<T> {
  for (let n = 0; ; n++) {
    try {
      return await run();
    } catch (error) {
      const db = error as { code?: string; meta?: { code?: string } };
      const conflict = db.code === 'P2002' || db.code === 'P2034' ||
        (db.code === 'P2010' && ['1020', '1205', '1213'].includes(db.meta?.code ?? ''));
      if (!conflict || n >= 3) throw error;
      await new Promise(resolve => setTimeout(resolve, 60 * (n + 1)));
    }
  }
}
