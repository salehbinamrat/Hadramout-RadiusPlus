import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { intersectRouterScope, type OperatorScope } from '@/server/auth/tenant-scope';
import { mapVoucherListRow } from '@/lib/voucher-list-row';
import { escapeVoucherSearch, voucherCreationRange } from './voucher-deletion';

export const voucherStatuses = ['ACTIVE', 'EXPIRED', 'WAITING', 'SOLD'];

export interface ListVouchersParams {
  profileId?: string | null;
  batchCode?: string | null;
  status?: string | null;
  routerId?: string | null;
  agentId?: string | null;
  search?: string | null;
  createdOn?: string;
  page?: number;
  limit?: number;
  operatorScope?: OperatorScope | null;
}

const joins = Prisma.sql`
  FROM hotspot_vouchers v
  LEFT JOIN hotspot_profiles p ON v.profileId = p.id
  LEFT JOIN nas r ON v.routerId = r.id
  LEFT JOIN agents a ON v.agentId = a.id`;

// Compile the same bound SQL for the list, its counters and both exports.
// "Disabled" is a RADIUS condition, separate from the voucher's lifecycle.
export function resolveVoucherFilters(params: ListVouchersParams) {
  const creation = voucherCreationRange(params.createdOn);
  const scope = params.operatorScope;
  const selected = (value?: string | null) => value && value !== 'all' ? value : null;
  const routerId = selected(params.routerId)?.trim() || null;
  const profileId = selected(params.profileId);
  const batchCode = selected(params.batchCode);
  const agentId = selected(params.agentId);
  const search = params.search?.trim() || null;
  const status = params.status && voucherStatuses.includes(params.status) ? params.status : null;
  const isDisabledFilter = params.status === 'DISABLED';

  if (scope && !intersectRouterScope(scope, routerId).allowed) return null;
  const scopedRouterIds = scope && !scope.isGlobal
    ? routerId ? [routerId] : [...(scope.allowedRouterIds || [])].sort()
    : null;

  const conditions: Prisma.Sql[] = [Prisma.sql`1 = 1`];
  if (scopedRouterIds) {
    if (!scopedRouterIds.length) return null;
    conditions.push(Prisma.sql`v.routerId IN (${Prisma.join(scopedRouterIds)})`);
  } else if (routerId) conditions.push(Prisma.sql`v.routerId = ${routerId}`);
  if (profileId) conditions.push(Prisma.sql`v.profileId = ${profileId}`);
  if (batchCode) conditions.push(Prisma.sql`v.batchCode = ${batchCode}`);
  if (agentId) conditions.push(Prisma.sql`v.agentId = ${agentId}`);
  if (creation) conditions.push(Prisma.sql`v.createdAt >= ${creation.gte} AND v.createdAt < ${creation.lt}`);
  if (search) conditions.push(Prisma.sql`v.code LIKE ${'%' + escapeVoucherSearch(search) + '%'}`);
  if (params.status === 'PAUSED') conditions.push(Prisma.sql`v.pausedAt IS NOT NULL`);
  if (isDisabledFilter) conditions.push(Prisma.sql`(v.pausedAt IS NOT NULL OR EXISTS (
    SELECT 1 FROM radcheck rc WHERE rc.username = v.code AND rc.attribute = 'Auth-Type' AND rc.value = 'Reject'
  ))`);

  const base = Prisma.sql`${joins} WHERE ${Prisma.join(conditions, ' AND ')}`;
  const rows = status ? Prisma.sql`${base} AND v.status = ${status}` : base;
  return {
    scopedRouterIds, status, isDisabledFilter, base, rows,
    identity: [scope?.userId, scope?.isGlobal, params.status === 'PAUSED', scopedRouterIds, routerId, agentId, profileId, batchCode, status, isDisabledFilter, search, params.createdOn],
  };
}

type Selection = NonNullable<ReturnType<typeof resolveVoucherFilters>>;
type Group = {
  status: string; quantity: bigint; known: bigint; amount: Prisma.Decimal | null; revision: string;
};

// One row per status, regardless of stock size. Include all exported values,
// including missing vs zero price, association names and validity. Only the
// digest of matching groups participates in the page-independent revision.
export async function voucherSummary(tx: Prisma.TransactionClient, selection: Selection) {
  const groups = await tx.$queryRaw<Group[]>`
    SELECT v.status AS status, COUNT(*) AS quantity, COUNT(v.snapshot_selling_price) AS known,
      SUM(v.snapshot_selling_price) AS amount,
      CAST(BIT_XOR(CAST(CONV(LEFT(SHA2(JSON_ARRAY(
        v.id, v.code, v.password, v.status, v.voucherType, v.codeType, v.batchCode,
        v.createdAt, v.updatedAt, v.firstLoginAt, v.expiresAt, v.lastUsedBy, v.orderId,
        v.profileId, p.name, p.validityValue, p.validityUnit, v.snapshot_selling_price,
        v.routerId, r.name, v.agentId, a.name
      ), 256), 16), 16, 10) AS UNSIGNED)) AS CHAR) AS revision
    ${selection.base} GROUP BY v.status ORDER BY v.status`;
  const count = (rows: Group[]) => rows.reduce((n, row) => n + Number(row.quantity), 0);
  const value = (rows: Group[]) => rows.reduce((n, row) => n + Number(row.amount ?? 0), 0);
  const unknown = (rows: Group[]) => rows.reduce((n, row) => n + Number(row.quantity) - Number(row.known), 0);
  const withStatus = (status: string) => groups.filter(row => row.status === status);
  const matched = selection.status ? withStatus(selection.status) : groups;
  const snapshot = createHash('sha256').update(JSON.stringify([
    selection.identity, matched.map(row => [row.status, Number(row.quantity), row.revision]),
  ])).digest('hex');
  return {
    total: count(matched), snapshot,
    stats: {
      total: count(groups), waiting: count(withStatus('WAITING')), active: count(withStatus('ACTIVE')),
      expired: count(withStatus('EXPIRED')), sold: count(withStatus('SOLD')),
      totalValue: value(groups), unestablishedCount: unknown(groups),
      matchedValue: value(matched), matchedUnknown: unknown(matched),
    },
  };
}

export async function voucherRows(
  tx: Prisma.TransactionClient, selection: Selection, limit: number, offset: number, ids?: string[],
) {
  const subset = ids?.length ? Prisma.sql`AND v.id IN (${Prisma.join(ids)})` : Prisma.empty;
  const rows = await tx.$queryRaw<Record<string, unknown>[]>`
    SELECT v.*,
      p.name as \`profile.name\`, v.snapshot_selling_price as \`profile.sellingPrice\`,
      p.validityValue as \`profile.validityValue\`, p.validityUnit as \`profile.validityUnit\`,
      p.usageQuota as \`profile.usageQuota\`, p.usageDuration as \`profile.usageDuration\`,
      r.id as \`router.id\`, r.name as \`router.name\`, r.shortname as \`router.shortname\`,
      a.id as \`agent.id\`, a.name as \`agent.name\`, a.phone as \`agent.phone\`
    ${selection.rows} ${subset}
    ORDER BY CASE v.status WHEN 'ACTIVE' THEN 0 WHEN 'EXPIRED' THEN 1 WHEN 'WAITING' THEN 2 ELSE 9 END,
      v.createdAt DESC, v.id ASC LIMIT ${limit} OFFSET ${offset}`;
  return rows.map(mapVoucherListRow);
}
