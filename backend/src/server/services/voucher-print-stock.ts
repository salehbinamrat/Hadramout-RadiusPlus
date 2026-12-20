import { agentInventory } from '@/server/auth/agent-inventory';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/server/db/client';
import { intersectRouterScope, type OperatorScope } from '@/server/auth/tenant-scope';
import { escapeVoucherSearch, voucherInputError } from './voucher-deletion';
import { MAX_PRINT_JOB_VOUCHERS, voucherPrintJobManager } from './voucher-print-job.service';

// The issuance price is stored on the voucher. A later tariff change must not
// change the price printed on an already issued card.
const fields = {
  id: true, code: true, updatedAt: true, createdAt: true, batchCode: true, routerId: true,
  agentId: true, profileId: true, snapshotSellingPrice: true, voucherType: true,
  pausedAt: true, password: true, expiresAt: true, status: true, firstLoginAt: true, orderId: true, lastUsedBy: true,
  profile: { select: { name: true, speed: true, validityValue: true, validityUnit: true } },
} as const;
type Row = Prisma.hotspotVoucherGetPayload<{ select: typeof fields }>;
const changed = () => voucherInputError(
  'توقّف الإخراج لأن كرتًا لم يعد متاحًا للبيع أو تغيّر بعد التحضير. راجع الجزء المتأثر فقط واحتفظ بالأجزاء المؤكدة.',
  'CONFLICT',
);

function versions(rows: Row[]) {
  return new Map(rows.map(v => [v.code, JSON.stringify([
    v.id, v.createdAt, v.updatedAt, v.routerId, v.agentId, v.profileId, v.batchCode,
    v.snapshotSellingPrice, v.voucherType, v.password, v.expiresAt, v.status, v.firstLoginAt, v.orderId, v.lastUsedBy,
  ])]));
}

async function available(rows: Row[]) {
  // RADIUS can already have recorded first use before the periodic status sync.
  const blocked = new Set<string>();
  for (let i = 0; i < rows.length; i += 1000) {
    const names = rows.slice(i, i + 1000).map(v => v.code);
    const [disabled, used, archived] = await Promise.all([
      prisma.radcheck.findMany({ where: { username: { in: names }, attribute: 'Auth-Type', value: 'Reject' }, select: { username: true } }),
      prisma.radacct.groupBy({ by: ['username'], where: { username: { in: names } } }),
      prisma.radacctUsageArchive.findMany({ where: { username: { in: names } }, select: { username: true } }),
    ]);
    for (const r of [...disabled, ...used, ...archived]) blocked.add(r.username.toLowerCase());
  }
  const now = Date.now();
  return rows.filter(v => !v.pausedAt && v.status === 'WAITING' && !v.firstLoginAt && !v.lastUsedBy && !v.orderId &&
    (!v.expiresAt || v.expiresAt.getTime() > now) && !blocked.has(v.code.toLowerCase()));
}

function scopedWhere(scope: OperatorScope, routerId: string | null): Prisma.hotspotVoucherWhereInput {
  const access = intersectRouterScope(scope, routerId, 'routerId');
  if (!access.allowed) throw voucherInputError('لا تملك صلاحية طباعة كروت هذه الشبكة.', 'FORBIDDEN');
  return { ...access.where, status: 'WAITING', firstLoginAt: null, lastUsedBy: null, orderId: null,
    OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] };
}

export async function preparePrintStock(body: Record<string, unknown>, scope: OperatorScope, routerId: string | null) {
  const { rows: _rows, ...job } = await readPrintStock(body, scope, routerId);
  return job;
}

export async function readPrintStock(body: Record<string, unknown>, scope: OperatorScope, routerId: string | null) {
  const where = scopedWhere(scope, routerId);
  if (body.status && body.status !== 'all' && body.status !== 'WAITING') {
    throw voucherInputError('تُطبع فقط الكروت المتاحة للبيع. استخدم التقارير لعرض الحالات الأخرى.');
  }
  for (const k of ['batchCode', 'profileId', 'agentId', 'search'] as const) {
    const value = body[k];
    if (value == null || value === '' || (k !== 'search' && value === 'all')) continue;
    if (typeof value !== 'string' || !value.trim() || value.length > 255) throw voucherInputError('مرشح طباعة غير صالح.');
    if (k === 'search') where.code = { contains: escapeVoucherSearch(value.trim()) };
    else where[k] = value.trim();
  }
  let selection: string[] | undefined;
  if (body.codes !== undefined) {
    if (!Array.isArray(body.codes) || !body.codes.length || body.codes.length > MAX_PRINT_JOB_VOUCHERS ||
        body.codes.some(c => typeof c !== 'string' || !c.trim() || c.trim() !== c || c.length > 255)) {
      throw voucherInputError('حدد كروتًا صالحة للطباعة من الصفحة.');
    }
    selection = [...new Set<string>(body.codes)];
    where.AND = [{ code: { in: selection } }];
  }
  const rows = await prisma.hotspotVoucher.findMany({
    where, select: fields, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: MAX_PRINT_JOB_VOUCHERS + 1,
  });
  if (rows.length > MAX_PRINT_JOB_VOUCHERS) {
    throw voucherInputError('يتجاوز العدد 25,000 كرت. حدّد الدفعة أو الباقة.');
  }
  const ready = await available(rows);
  const stockVersions = versions(ready);
  if (selection && (ready.length !== selection.length || selection.some(c => !stockVersions.has(c)))) throw changed();
  if (selection && body.voucherIds != null) {
    const ids = body.voucherIds;
    const byCode = new Map(ready.map(r => [r.code, r.id]));
    if (!Array.isArray(ids) || ids.length !== selection.length || selection.some((c,i) => byCode.get(c) !== ids[i])) throw changed();
  }
  const batchCode = typeof where.batchCode === 'string' ? where.batchCode : null;
  const progress = batchCode && ready.length ? await prisma.voucherIssueBatch.findUnique({
    where: { batchCode }, select: { issued: true, total: true },
  }) : null;
  return {
    rows: ready, voucherCodes: selection ?? ready.map(v => v.code), stockVersions,
    issueProgress: progress && progress.issued < progress.total ? progress : undefined, batchCode,
  };
}

export async function currentPrintStock(scope: OperatorScope | { agentId: string }, routerId: string | null, codes: string[]) {
  let where: Prisma.hotspotVoucherWhereInput;
  if ('agentId' in scope) {
    const agent = await prisma.agent.findUnique({
      where: { id: scope.agentId }, select: { routerId: true },
    });
    if (!agent?.routerId || (routerId && routerId !== agent.routerId)) {
      throw voucherInputError('لا تملك صلاحية طباعة كروت هذه الشبكة.', 'FORBIDDEN');
    }
    where = agentInventory(scope.agentId, agent.routerId);
  } else {
    where = scopedWhere(scope, routerId);
  }
  const rows = await prisma.hotspotVoucher.findMany({
    where: { ...where, code: { in: codes } }, select: fields,
  });
  if (rows.length !== codes.length || (await available(rows)).length !== codes.length) throw changed();
  const byCode = new Map(rows.map(v => [v.code, v]));
  return codes.map(c => {
    const row = byCode.get(c);
    if (!row) throw changed();
    return row;
  });
}

export async function verifyPrintPart(scope: OperatorScope, id: string, routerId: string | null, index: number, codes: string[]) {
  const rows = await currentPrintStock(scope, routerId, codes);
  voucherPrintJobManager.verifyStock(id, index, codes, versions(rows));
  return rows;
}
