import { pdfGrid, type DesignVersion } from '../../lib/print-sheet';
import { distributionAccess, parentSelection, tree } from '@/server/auth/agent-distribution';
import { availableVouchers } from './voucher-availability';
import { agentInventory } from '@/server/auth/agent-inventory';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/server/db/client';
import { intersectRouterScope, type OperatorScope } from '@/server/auth/tenant-scope';
import { escapeVoucherSearch, voucherCreationRange, voucherInputError } from './voucher-deletion';
import { MAX_PRINT_JOB_VOUCHERS, voucherPrintJobManager } from './voucher-print-job.service';

// The issuance price is stored on the voucher. A later tariff change must not
// change the price printed on an already issued card.
const fields = {
  id: true, code: true, updatedAt: true, createdAt: true, batchCode: true, routerId: true,
  agentId: true, profileId: true, snapshotSellingPrice: true, voucherType: true,
  pausedAt: true, password: true, expiresAt: true, status: true, firstLoginAt: true, orderId: true, lastUsedBy: true,
  profile: { select: { voucherTemplateId:true, name: true, speed: true, validityValue: true, validityUnit: true } },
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

function scopedWhere(scope: OperatorScope, routerId: string | null): Prisma.hotspotVoucherWhereInput {
  const access = intersectRouterScope(scope, routerId, 'routerId');
  if (!access.allowed) throw voucherInputError('لا تملك صلاحية طباعة كروت هذه الشبكة.', 'FORBIDDEN');
  return { ...access.where, status: 'WAITING', firstLoginAt: null, lastUsedBy: null, orderId: null,
    OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] };
}

export async function preparePrintStock(body: Record<string, unknown>, scope: OperatorScope, routerId: string | null) {
  const { rows, ...job } = await readPrintStock(body, scope, routerId);
  if (body.format==='csv' || body.format==='xlsx' || !rows.length) return job;
  const explicit = typeof body.templateId==='string' && body.templateId.trim() || null;
  const ids = explicit ? [explicit] : [...new Set(rows.flatMap(r=>r.profile.voucherTemplateId?[r.profile.voucherTemplateId]:[]))];
  // Fetch each design once, never one raster per card.
  const select = {id:true, updatedAt:true, visualConfig:true} as const;
  const linked = new Map((ids.length ? await prisma.voucherTemplate.findMany({
    where:{id:{in:ids},isActive:true}, select,
  }):[]).map(t=>[t.id,t]));
  if(explicit && !linked.has(explicit)) throw voucherInputError('القالب المحدد غير متاح.');
  const fallback=explicit || rows.every(r=>linked.has(r.profile.voucherTemplateId??'')) ? null :
    await prisma.voucherTemplate.findFirst({where:{isActive:true,isDefault:true}, orderBy:{id:'asc'}, select}) ??
    await prisma.voucherTemplate.findFirst({where:{isActive:true},orderBy:[{createdAt:'desc'},{id:'asc'}], select});
  const designs = new Map<string,DesignVersion>();
  const cache = new Map<string,DesignVersion>();
  for(const row of rows) {
    const t=linked.get(explicit??row.profile.voucherTemplateId??'')??fallback;
    if(!t)throw voucherInputError('حدّد قالبًا نشطًا للكروت.');
    if(!cache.has(t.id)){
      const config=t.visualConfig as {size?:{width:number;height:number};a4?:Record<string,number>}|null;
      const grid=config?.size && pdfGrid(config.size.width,config.size.height,config.a4??{},body.paper==='58'||body.paper==='80');
      if(body.format==='pdf' && !grid)throw voucherInputError('اختر قالبًا مرئيًا صالحًا لمقاس ورق PDF.');
      cache.set(t.id,{id:t.id,updatedAt:t.updatedAt,capacity:grid?grid.cols*grid.rows:undefined});
    }
    designs.set(row.code,cache.get(t.id)!);
  }
  if (body.groupByTemplate===true && body.format==='pdf' && !explicit) {
    const rank=new Map<string,number>();
    for(const code of job.voucherCodes) {
      const id=designs.get(code)!.id;
      if (!rank.has(id)) rank.set(id,rank.size);
    }
    job.voucherCodes.sort((a,b)=>rank.get(designs.get(a)!.id)!-rank.get(designs.get(b)!.id)!);
  }
  return {...job, designs};

}

export async function readPrintStock(body: Record<string, unknown>, scope: OperatorScope, routerId: string | null) {
  const where = scopedWhere(scope, routerId);
  if (body.createdOn !== undefined) where.createdAt = voucherCreationRange(body.createdOn);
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
  const ready = await availableVouchers(prisma, rows);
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
      where: { id: scope.agentId }, select: { ...parentSelection, ...tree },
    });
    if (!agent?.routerId || !distributionAccess(agent).canPrint || (routerId && routerId !== agent.routerId)) {
      throw voucherInputError('لا تملك صلاحية طباعة كروت هذه الشبكة.', 'FORBIDDEN');
    }
    const {profileIds} = distributionAccess(agent);
    where = {...agentInventory(scope.agentId,agent.routerId), ...(profileIds && {profileId:{in:profileIds}})};
  } else {
    where = scopedWhere(scope, routerId);
  }
  const rows = await prisma.hotspotVoucher.findMany({
    where: { ...where, code: { in: codes } }, select: fields,
  });
  if (rows.length !== codes.length || (await availableVouchers(prisma, rows)).length !== codes.length) throw changed();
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
