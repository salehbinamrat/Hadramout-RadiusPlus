import { prisma } from '@/server/db/client';
import { readApprovedUpdate } from '@/server/server-update';
import { voucherCategoryHealth } from '@/server/update-tools';
import { panelPrerequisites, requestPermission } from '@/server/panel-prerequisites';
import { cacheUpdateEstimate, measureUpdateMiB, updateStorage } from '@/server/update-storage';

const estimate = cacheUpdateEstimate(() => measureUpdateMiB(async () => {
  const [row] = await prisma.$queryRaw<Array<{ kib: string }>>`
    SELECT CAST(CEIL(SUM(data_length+index_length)/1024) AS CHAR) AS kib
    FROM information_schema.tables WHERE table_schema=DATABASE()`;
  if (!row?.kib || !/^\d+$/.test(row.kib)) throw Error('Unknown database size');
  return Number(row.kib);
}));

export async function panelOffer(req: Request, fresh = false) {
  const offer = await readApprovedUpdate(fresh);
  const restoring = 'restored' in offer && !!offer.restored;
  const [required, request, accounting] = await Promise.all([
    offer.checks.supervisor ? estimate(fresh) : null,
    offer.checks.supervisor ? requestPermission() : false,
    restoring || voucherCategoryHealth().then(rows => rows.length > 0 && rows.every(c => c.state === 'ready')).catch(() => false),
  ]);
  const storage = updateStorage(undefined, undefined, required);
  const local = panelPrerequisites(offer.checks, storage, request, accounting,
    req.headers.get('sec-fetch-site') === 'same-origin');
  return { ...offer, ...local,
    reason: offer.reason || (local.ready ? '' : 'أكمل متطلبات التحديث الموضحة في اللوحة.') };
}
