import { Prisma } from '@prisma/client';
import { routerPredicate } from '@/server/finance/revenue-series';

type NetworkScope = Parameters<typeof routerPredicate>[0];
type Totals = {
  available: number;
  value: number;
  missing: number;
  paused: number;
  cancelled: number;
};

const empty = (): Totals => ({ available: 0, value: 0, missing: 0, paused: 0, cancelled: 0 });

// SQL equivalent of availableVouchers for *current* stock. Keep all counters
// scoped to the owner and NAS, including just-recorded RADIUS usage that the
// scheduled status sync has not processed yet. Never load card credentials.
export async function agentStock(
  tx: Pick<Prisma.TransactionClient, '$queryRaw'>,
  scope: NetworkScope,
  access: Map<string, {active: boolean; profileIds: string[] | null}>,
  now: Date,
) {
  const ids = [...access].filter(([, rules]) => rules.active).map(([id]) => id);
  const result = new Map<string, Totals & { profiles: Map<string, number> }>();
  if (!ids.length) return result;
  const rows = await tx.$queryRaw<Array<{
    agentId: string; profileId: string; state: string; qty: bigint; cost: bigint | null; missing: bigint;
  }>>`
    SELECT v.agentId, v.profileId,
      CASE WHEN v.cancelledAt IS NOT NULL THEN 'cancelled'
           WHEN v.pausedAt IS NOT NULL THEN 'paused' ELSE 'available' END AS state,
      COUNT(*) AS qty, SUM(v.snapshot_cost_price) AS cost, COUNT(*)-COUNT(v.snapshot_cost_price) AS missing
    FROM hotspot_vouchers v
    JOIN agents a ON a.id = v.agentId AND a.routerId = v.routerId AND a.isActive = 1
    JOIN nas n ON n.id = v.routerId AND n.isActive = 1 AND n.authMode = 'radius'
    WHERE v.agentId IN (${Prisma.join(ids)}) AND ${routerPredicate(scope, Prisma.sql`v.routerId`)}
      AND v.status='WAITING' AND v.soldAt IS NULL AND v.firstLoginAt IS NULL
      AND v.lastUsedBy IS NULL AND v.orderId IS NULL
      AND (v.cancelledAt IS NOT NULL OR v.pausedAt IS NOT NULL OR (
        (v.expiresAt IS NULL OR v.expiresAt > ${now})
        AND NOT EXISTS (SELECT 1 FROM radcheck r WHERE r.username=v.code AND r.attribute='Auth-Type' AND r.value='Reject')
        AND NOT EXISTS (SELECT 1 FROM radacct r WHERE r.username=v.code)
        AND NOT EXISTS (SELECT 1 FROM radacct_usage_archive r WHERE r.username=v.code)
      ))
    GROUP BY v.agentId, v.profileId, state`;
  for (const row of rows) {
    const rule = access.get(row.agentId);
    if (!rule?.active || (rule.profileIds && !rule.profileIds.includes(row.profileId))) continue;
    const item = result.get(row.agentId) ?? {...empty(), profiles:new Map<string, number>()};
    if (row.state === 'available') {
      item.available += Number(row.qty);
      item.value += Number(row.cost ?? 0);
      item.missing += Number(row.missing);
      item.profiles.set(row.profileId, Number(row.qty));
    } else if (row.state === 'paused') item.paused += Number(row.qty);
    else if (row.state === 'cancelled') item.cancelled += Number(row.qty);
    result.set(row.agentId, item);
  }
  return result;
}
