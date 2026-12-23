import { resolveVoucherFilters, voucherRows, voucherSummary, type ListVouchersParams } from '@/server/services/voucher-list-filters';
export type { ListVouchersParams } from '@/server/services/voucher-list-filters';
import { reserveFreeCodes, retryVoucherIssue } from '@/server/services/voucher-issue';
import { snapshotVoucherPrices } from '@/server/finance/historical-pricing';
import { intersectRouterScope, canAccessRouter, type OperatorScope } from '@/server/auth/tenant-scope';
import { normalizeVoucherCreationMode } from '@/lib/voucher-creation-mode';
import { normalizeArabicNumerals } from '@/lib/voucher-login-policy';
import 'server-only'
import { randomInt, createHash } from 'node:crypto';
/**
 * Hotspot Voucher service — business logic extracted from route handlers.
 */

import { prisma } from '@/server/db/client';
import { hotspotRateReply } from '@/lib/hotspot-speed';
import { logActivity } from '@/server/services/activity-log.service';
import { assignIssuedStock, transferStock } from './voucher-transfer';
import { deleteVoucherSelection, voucherInputError } from '@/server/services/voucher-deletion';
import { createAgentNotificationAndPush } from '@/server/services/agent-notification.service';
import { formatInTimeZone } from 'date-fns-tz';
import { WIB_TIMEZONE } from '@/lib/timezone';
import type { Session } from 'next-auth';
import type { Prisma } from '@prisma/client';

// ─── Code generation helpers ──────────────────────────────────────────────────

export const CODE_TYPES: Record<string, { name: string; chars: string }> = {
  clear: { name: 'Clear', chars: 'ACDEFGHJKMNPQRTUVWXY346' },
  'alpha-upper': { name: 'ABCDEFGHJKLMN', chars: 'ABCDEFGHJKLMNPQRSTUVWXYZ' },
  'alpha-lower': { name: 'abcdefghjklmnp', chars: 'abcdefghjklmnpqrstuvwxyz' },
  'alpha-mixed': {
    name: 'AbCdEfGhJKLMN',
    chars: 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjklmnpqrstuvwxyz',
  },
  'alpha-camel': {
    name: 'aBcDeFgHjKmn',
    chars: 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjklmnpqrstuvwxyz',
  },
  numeric: { name: '123456789563343', chars: '123456789' },
  'alphanumeric-lower': {
    name: '123456abcdefgkh',
    chars: 'abcdefghjklmnpqrstuvwxyz123456789',
  },
  'alphanumeric-upper': {
    name: '456789ABCDEFGHJ',
    chars: 'ABCDEFGHJKLMNPQRSTUVWXYZ123456789',
  },
  'alphanumeric-mixed': {
    name: '56789aBcDefgiJKlm',
    chars: 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjklmnpqrstuvwxyz123456789',
  },
};

function generateVoucherCode(length: number, prefix = '', codeType = 'alpha-upper'): string {
  const chars = CODE_TYPES[codeType]?.chars ?? CODE_TYPES['alpha-upper'].chars;
  // length is the TOTAL code length including prefix
  const randomLength = Math.max(1, length - prefix.length);
  let code = prefix;
  for (let i = 0; i < randomLength; i++) {
    code += chars.charAt(randomInt(chars.length));
  }
  return code;
}

function generatePassword(length: number, codeType: string, code: string): string {
  const chars = CODE_TYPES[codeType]?.chars ?? CODE_TYPES['alpha-upper'].chars;
  let password = '';
  for (let i = 0; i < length; i++) {
    password += chars.charAt(randomInt(chars.length));
  }
  // A separate password cannot equal the login, even for short numeric cards.
  if (password === code) {
    const digit = chars.indexOf(password[0]);
    password = chars[(digit + 1 + randomInt(chars.length - 1)) % chars.length] + password.slice(1);
  }
  return password;
}


// ─── List ─────────────────────────────────────────────────────────────────────

export async function listVouchers(params: ListVouchersParams) {
  const { page = 1, limit = 100 } = params;
  const selection = resolveVoucherFilters(params);
  if (!selection) {
    return {
      vouchers: [], batches: [], total: 0, totalPages: 0, currentPage: page, pageSize: limit,
      stats: { total: 0, waiting: 0, active: 0, expired: 0, sold: 0, matchedValue: 0, matchedUnknown: 0, totalValue: 0, unestablishedCount: 0 },
    };
  }
  const { scopedRouterIds } = selection;
  // The selected rows and their revision must describe the same read view.
  const { total, stats, snapshot, vouchers } = await prisma.$transaction(async tx => {
    const summary=await voucherSummary(tx, selection);
    const rows=await voucherRows(tx, selection, limit, (page - 1) * limit);
    if(!params.operatorScope?.isGlobal || params.operatorScope.role!=='SUPER_ADMIN' || !rows.length)
      return {...summary,vouchers:rows};
    const grants=await tx.voucherRadiusGrant.findMany({
      where:{voucherId:{in:rows.map(v=>v.id)}},select:{voucherId:true,routerId:true},
    });
    const grouped=new Map<string,string[]>();
    for(const g of grants){
      const ids=grouped.get(g.voucherId)??[];
      ids.push(g.routerId);
      grouped.set(g.voucherId,ids);
    }
    return {...summary,vouchers:rows.map(v=>({...v,extraRouterIds:grouped.get(v.id)??[]}))};
  }, { isolationLevel: 'RepeatableRead', timeout: 30_000 });

  const batchesWhere = scopedRouterIds !== null
    ? { routerId: { in: scopedRouterIds } }
    : undefined;
  const batches = await prisma.hotspotVoucher.groupBy({
    where: batchesWhere,
    by: ['batchCode'],
    orderBy: { batchCode: 'desc' },
  });

  const first = vouchers[0];
  const pdfBatch = params.batchCode && first && first.batchCode === params.batchCode && /^BATCH-[a-f0-9]{24}$/.test(params.batchCode)
    ? await prisma.voucherIssueBatch.findUnique({ where: { batchCode: params.batchCode },
        select: { batchCode: true, issued: true, total: true, printCount: true, lastPdfAt: true } })
    : null;
  const batchPdf = pdfBatch && pdfBatch.total === pdfBatch.issued && pdfBatch.total === total
    ? { ...pdfBatch, profileId: first.profileId } : null;
  const codeTypes = Object.entries(CODE_TYPES).map(([key, value]) => ({
    value: key,
    label: value.name,
  }));

  const vouchersWithLocalTime = vouchers.map((v) => ({
    ...v,
    createdAt: formatInTimeZone(v.createdAt, WIB_TIMEZONE, "yyyy-MM-dd'T'HH:mm:ss.SSS"),
    updatedAt: formatInTimeZone(v.updatedAt, WIB_TIMEZONE, "yyyy-MM-dd'T'HH:mm:ss.SSS"),
    firstLoginAt: v.firstLoginAt ? formatInTimeZone(v.firstLoginAt, WIB_TIMEZONE, "yyyy-MM-dd'T'HH:mm:ss.SSS") : null,
    expiresAt: v.expiresAt ? formatInTimeZone(v.expiresAt, WIB_TIMEZONE, "yyyy-MM-dd'T'HH:mm:ss.SSS") : null,
  }));

  return {
    batchPdf, vouchers: vouchersWithLocalTime,
    batches: batches.map((b) => b.batchCode).filter(Boolean),
    codeTypes,
    total,
    totalPages: Math.ceil(total / limit),
    currentPage: page,
    pageSize: limit,
    stats,
    snapshot,
  };
}

// ─── Generate ─────────────────────────────────────────────────────────────────

export interface GenerateVouchersInput {
  quantity: number;
  profileId: string;
  routerId?: string;
  agentId?: string;
  assignmentSnapshot?: string;
  extraRouterIds?: string[];
  codeLength?: number;
  prefix?: string;
  voucherType?: string;
  codeType?: string;
  lockMac?: boolean;
  batchCode?: string;
  part?: number; // one-based, fixed-size 2,000-card parts
  totalQuantity?: number;
}

export function voucherProfileSnapshot(profile: import('@prisma/client').hotspotProfile) {
  const prices = snapshotVoucherPrices(profile);
  return JSON.stringify({
    ...prices, name: profile.name, group: profile.groupProfile, speed: profile.speed,
    validity: [profile.validityValue, profile.validityUnit], sharedUsers: profile.sharedUsers,
    usage: [profile.usageQuota?.toString(), profile.usageDuration, profile.usageDurationUnit],
  });
}

// Imports and generated stock share the exact same RADIUS credential and policy writes.
export async function insertVoucherStock(
  tx: Prisma.TransactionClient,
  profile: Pick<import('@prisma/client').hotspotProfile, 'name' | 'groupProfile' | 'speed' | 'validityUnit' | 'validityValue'>,
  voucherData: Prisma.hotspotVoucherCreateManyInput[],
): Promise<{ count: number }> {
  // Limit time spent serializing large INSERTs on the authentication event
  // loop. All chunks still share the caller's transaction and one receipt.
  if (voucherData.length > 250) {
    let count = 0;
    for (let offset = 0; offset < voucherData.length; offset += 250) {
      const batch = await insertVoucherStock(tx, profile, voucherData.slice(offset, offset + 250));
      count += batch.count;
    }
    return { count };
  }
  const profileName = profile.name.toLowerCase().replace(/[^a-z0-9]/g, '');
  const result = await tx.hotspotVoucher.createMany({ data: voucherData });
  if (result.count !== voucherData.length) throw new Error('Incomplete voucher issuance');
  const mikrotikProfile = profile.groupProfile || 'HADRAMOUT';

  let sessionTimeout = 0;
  switch (profile.validityUnit) {
    case 'MINUTES': sessionTimeout = profile.validityValue * 60; break;
    case 'HOURS':   sessionTimeout = profile.validityValue * 3600; break;
    case 'DAYS':    sessionTimeout = profile.validityValue * 86400; break;
    case 'MONTHS':  sessionTimeout = profile.validityValue * 30 * 86400; break;
  }

  const radcheckRows: { username: string; attribute: string; op: string; value: string }[] = [];
  const radusergroupRows: { username: string; groupname: string; priority: number }[] = [];
  const radgroupreplyRows: { groupname: string; attribute: string; op: string; value: string }[] = [];

  for (const v of voucherData) {
    const uniqueGroup = `hotspot-${profileName}-${v.code}`;
    if (v.voucherType === 'username_only') {
      radcheckRows.push({ username: v.code, attribute: 'Auth-Type', op: ':=', value: 'Accept' });
    } else {
      const pwd = v.password || v.code;
      radcheckRows.push({ username: v.code, attribute: 'Cleartext-Password', op: ':=', value: pwd });
    }
    radusergroupRows.push({ username: v.code, groupname: uniqueGroup, priority: 1 });
    radgroupreplyRows.push(
      { groupname: uniqueGroup, attribute: 'Mikrotik-Group',      op: ':=', value: mikrotikProfile },
      ...hotspotRateReply(uniqueGroup, profile.speed),
      { groupname: uniqueGroup, attribute: 'Session-Timeout',     op: ':=', value: sessionTimeout.toString() },
    );
  }

  const checks = await tx.radcheck.createMany({ data: radcheckRows });
  const memberships = await tx.radusergroup.createMany({ data: radusergroupRows });
  const replies = await tx.radgroupreply.createMany({ data: radgroupreplyRows });
  if (checks.count !== result.count || memberships.count !== result.count || replies.count !== radgroupreplyRows.length)
    throw voucherInputError('لم تكتمل قواعد RADIUS. أُلغي حفظ الجزء بأكمله.');
  return result;
}

export async function generateVouchers(data: GenerateVouchersInput, session: Session | null) {
  const {
    quantity,
    profileId,
    routerId,
    agentId,
    codeLength = 6,
    prefix = '',
    voucherType: requestedVoucherType = 'same',
    codeType: requestedCodeType = 'alpha-upper',
    lockMac: _lockMac = false,
    batchCode: inputBatchCode,
  } = data;

  // Old clients can send false. Never issue unbound cards on a request
  // that promises to restrict the first device, including resumed parts.
  if (_lockMac !== false) {
    throw Object.assign(new Error('ربط الكرت بأول جهاز غير مدعوم في خدمة الإصدار الحالية.'), { code: 'VALIDATION' });
  }
  const codeType = requestedCodeType === 'alpha' ? 'alpha-upper' :
    requestedCodeType === 'alphanumeric' ? 'alphanumeric-upper' : requestedCodeType;
  const voucherType = normalizeVoucherCreationMode(requestedVoucherType);
  if (voucherType === null) throw Object.assign(new Error('نوع إنشاء الكرت غير صالح'), { code: 'VALIDATION' });

  const normalizedPrefix = normalizeArabicNumerals(String(prefix || '')).trim();
  if (normalizedPrefix && !/^[A-Za-z0-9._-]+$/.test(normalizedPrefix)) {
    throw Object.assign(
      new Error('البادئة يجب أن تحتوي على حروف إنجليزية وأرقام فقط (A-Z, a-z, 0-9, -, _, .)'),
      { code: 'VALIDATION' },
    );
  }

  const normalizedBatchInput = inputBatchCode
    ? normalizeArabicNumerals(String(inputBatchCode)).trim()
    : '';
  if (normalizedBatchInput && !/^[A-Za-z0-9._-]+$/.test(normalizedBatchInput)) {
    throw Object.assign(
      new Error('رمز الدفعة يجب أن يحتوي على حروف إنجليزية وأرقام فقط (A-Z, a-z, 0-9, -, _, .)'),
      { code: 'VALIDATION' },
    );
  }

  // Clients that do not split large batches can still send a single request.
  // A batch code is an idempotency key, never an instruction to append stock.
  const chunked = data.part !== undefined || data.totalQuantity !== undefined;
  const part = chunked ? data.part! : 1;
  const total = chunked ? data.totalQuantity! : quantity;
  const perPart = chunked ? 2000 : quantity;
  const offset = (part - 1) * perPart;
  if (!Number.isSafeInteger(total) || total < 1 || total > 25000 ||
      !Number.isSafeInteger(part) || part < 1 || part > Math.ceil(total / perPart) ||
      !Number.isSafeInteger(quantity) || quantity < 1 || quantity !== Math.min(perPart, total - offset) ||
      (chunked && !normalizedBatchInput) || normalizedBatchInput.length > 191 || normalizedBatchInput.toLowerCase() === 'all') {
    throw voucherInputError('تحقق من رقم الدفعة وترتيب أجزائها والكمية المطلوبة (حتى 25,000 كرت).');
  }
  if (!Number.isSafeInteger(codeLength) || codeLength < 4 || codeLength > 16 || normalizedPrefix.length >= codeLength ||
      !Object.hasOwn(CODE_TYPES, codeType)) {
    throw voucherInputError('اختر نمطًا متاحًا وطولًا من 4 إلى 16 أكبر من طول البادئة.');
  }
  const alphabetSize = new Set(CODE_TYPES[codeType].chars.toLowerCase()).size;
  if (alphabetSize ** (codeLength - normalizedPrefix.length) < total) {
    throw voucherInputError('عدد الرموز الممكنة أقل من الكمية المطلوبة. زد طول الرمز أو قصّر البادئة.');
  }
  const batchCode = normalizedBatchInput || 'BATCH-' + crypto.randomUUID();
  const extra = [...(data.extraRouterIds ?? [])].sort();
  if (extra.length && (!routerId || agentId || extra.length>32 || new Set([routerId,...extra]).size!==extra.length+1))
    throw voucherInputError('راجع نطاق استخدام الكروت والشبكات المختارة.');
  const fingerprint = createHash('sha256').update(JSON.stringify([
    session?.user?.id, batchCode, total, perPart, profileId, routerId || null, agentId || null,
    codeLength, normalizedPrefix, codeType, voucherType, _lockMac, ...extra,
  ])).digest('hex');
  // Preserve unoccupied candidates even if a concurrent write forces a transaction retry.
  const choices = new Map<string, string>();
  const issue = () => prisma.$transaction(async tx => {
    // Acquire one row lock before inspecting progress. A failed first part leaves no row.
    await tx.$executeRaw`
      INSERT INTO voucher_issue_batches (batch_code, fingerprint, profile_snapshot, total, parts, updated_at)
      VALUES (${batchCode}, ${fingerprint}, '', ${total}, '[]', CURRENT_TIMESTAMP(3))
      ON DUPLICATE KEY UPDATE batch_code = batch_code
    `;
    const batch = await tx.voucherIssueBatch.findUniqueOrThrow({ where: { batchCode } });
    if (batch.fingerprint !== fingerprint || batch.total !== total) {
      throw voucherInputError('رقم الدفعة مستخدم لطلب آخر. راجع بيانات الإصدار الأصلية.');
    }
    const parts = batch.parts as { number: number; count: number; issuedAt: string }[];
    if (await tx.hotspotVoucher.count({ where: { batchCode } }) !== batch.issued) {
      throw voucherInputError('تغيّر مخزون الدفعة أو استُخدم رقمها من قبل. راجع المخزون قبل المتابعة.');
    }
    const prior = parts[part - 1];
    if (prior?.number === part && prior.count === quantity) {
      return { count: prior.count, issued: batch.issued, replayed: true, profileName: '' };
    }
    if (agentId && (!session?.user?.id || !routerId || !data.assignmentSnapshot || total !== quantity || total > 500)) {
      throw voucherInputError('راجع التخصيص قبل إصدار دفعة للموزع، بحد أقصى 500 كرت.');
    }
    if (offset !== batch.issued || parts.length !== part - 1) {
      throw voucherInputError('أكمل الجزء السابق من الدفعة أولاً.');
    }

    const profile = await tx.hotspotProfile.findUnique({ where: { id: profileId } });
    if (!profile?.isActive) throw voucherInputError('الباقة غير موجودة أو موقوفة.', 'NOT_FOUND');
    if (routerId && await tx.router.count({
      where:{id:{in:[routerId,...extra]},isActive:true,authMode:'radius'},
    }) !== extra.length+1) throw voucherInputError('اختر راوترات نشطة تعمل بنظام RADIUS.');
    const prices = snapshotVoucherPrices(profile);
    const profileSnapshot = voucherProfileSnapshot(profile);
    if (batch.issued && batch.profileSnapshot !== profileSnapshot) {
      throw voucherInputError('تغيّرت الباقة أو أسعارها. حُفظت الأجزاء السابقة. راجع الباقة قبل متابعة الإصدار.');
    }
    const profileName = profile.name.toLowerCase().replace(/[^a-z0-9]/g, '');
    const groupPrefix = 'hotspot-' + profileName + '-';
    if (groupPrefix.length + codeLength > 64) throw voucherInputError('اسم مجموعة الباقة مع رقم الكرت يتجاوز 64 حرفًا.');
    await reserveFreeCodes(tx, choices, quantity, groupPrefix,
      () => generateVoucherCode(codeLength, normalizedPrefix, codeType));
    const voucherData: Prisma.hotspotVoucherCreateManyInput[] = Array.from(choices.values(), code => ({
      id: crypto.randomUUID(), code, password: voucherType === 'different' ? generatePassword(codeLength, codeType, code) : null,
      profileId, routerId: routerId || null, agentId: null, voucherType, codeType, batchCode,
      status: 'WAITING', ...prices,
    }));
    const result = await insertVoucherStock(tx, profile, voucherData);
    if (routerId && extra.length) {
      for (let start=0;start<voucherData.length;start+=250) {
        const rows=voucherData.slice(start,start+250).flatMap(v=>extra.map(id=>({
          voucherId:v.id!, ownerId:routerId, routerId:id,
        })));
        const saved=await tx.voucherRadiusGrant.createMany({data:rows});
        if (saved.count!==rows.length) throw voucherInputError('لم يكتمل حفظ نطاق الكروت.');
      }
    }
    const issued = batch.issued + result.count;
    await tx.voucherIssueBatch.update({
      where: { batchCode },
      data: {
        issued, profileSnapshot,
        parts: [...parts, { number: part, count: result.count, issuedAt: new Date().toISOString() }],
      },
    });
    if (agentId) {
      await assignIssuedStock(tx, voucherData.map(v=>v.id!), {
        agentId, routerId:routerId!, profileId, batchCode, quantity,
      }, session!.user.id, data.assignmentSnapshot!);
    }
    return { count: result.count, issued, replayed: false, profileName: profile.name };
  }, { isolationLevel: 'Serializable', timeout: 120_000 });
  const result = await retryVoucherIssue(issue);
  const response = {
    count: result.count, syncCount: result.count, batchCode, part, totalQuantity: total,
    issued: result.issued, remaining: total - result.issued, replayed: result.replayed,
  };
  if (result.replayed) return response;

  // Central RADIUS Policy (P0): Hadramout RADIUS + FreeRADIUS is the sole central authority for vouchers.
  // Never copy, push, or sync RADIUS vouchers to MikroTik /ip/hotspot/user or require MikroTik API.

  // Activity log
  try {
    await logActivity({
      userId: (session?.user as never as { id: string })?.id,
      username: (session?.user as never as { username: string })?.username || 'Admin',
      userRole: (session?.user as never as { role: string })?.role,
      action: 'GENERATE_VOUCHERS',
      description: `Generated ${result.count} vouchers in batch ${batchCode}`,
      module: 'hotspot',
      status: 'success',
      metadata: { batchCode, profileId, agentId, routerId, extraRouterIds:extra, part, total, quantity: result.count },
    });
  } catch (logError) {
    console.error('Activity log error:', logError);
  }

  return response;
}

// ─── Delete ───────────────────────────────────────────────────────────────────

export async function deleteVouchers(params: { id?: string; batchCode?: string; operatorScope?: OperatorScope | null }) {
  const { id, batchCode, operatorScope } = params;
  if (!operatorScope) throw voucherInputError('لم يتحدد نطاق الكروت.', 'FORBIDDEN');
  const scopeWhere = intersectRouterScope(operatorScope, null, 'routerId');
  if (!scopeWhere.allowed) {
    throw Object.assign(new Error('ليس لديك صلاحية حذف الكروت في هذا النطاق'), { code: 'FORBIDDEN' });
  }

  if (batchCode) {
    const batchWhere = { batchCode, ...(scopeWhere.where as Record<string, unknown>) };
    const vouchersToDelete = await deleteVoucherSelection(prisma, batchWhere);
    if (vouchersToDelete.length === 0) {
      throw Object.assign(new Error('الدفعة غير موجودة أو خارج نطاق صلاحيتك'), { code: 'NOT_FOUND' });
    }

    // Notify agents
    const agentIds = [...new Set(vouchersToDelete.filter((v) => v.agentId).map((v) => v.agentId))];
    for (const agentIdValue of agentIds) {
      if (agentIdValue) {
        const count = vouchersToDelete.filter((v) => v.agentId === agentIdValue).length;
        const profileName = vouchersToDelete.find((v) => v.agentId === agentIdValue)?.profile.name ?? 'Unknown';
        try {
          await createAgentNotificationAndPush(agentIdValue, {
            type: 'voucher_deleted',
            title: 'تم حذف الكرت',
            message: `قام المسؤول بحذف ${count} كرت من باقة ${profileName} ضمن الدفعة ${batchCode}.`,
          });
        } catch (err) {
          console.error('Failed to create agent notification:', err);
        }
      }
    }

    return { count: vouchersToDelete.length };
  }

  if (id) {
    const [voucher] = await deleteVoucherSelection(prisma, { id, ...scopeWhere.where });
    if (!voucher) throw Object.assign(new Error('الكرت غير موجود أو خارج نطاقك'), { code: 'NOT_FOUND' });
    if (voucher.agentId) {
      try {
        await createAgentNotificationAndPush(voucher.agentId, {
          type: 'voucher_deleted',
          title: 'تم حذف الكرت',
          message: 'حذف المسؤول الكرت ' + voucher.code + ' (' + voucher.profile.name + ').',
        });
      } catch (err) {
        console.error('Failed to notify agent about voucher deletion', err);
      }
    }
    return { count: 1 };
  }

  throw Object.assign(new Error('Voucher ID or Batch Code required'), { code: 'VALIDATION' });
}

// ─── Patch (bulk update) ──────────────────────────────────────────────────────

export async function patchVouchers(
  ids: string[],
  fields: {
    profileId?: string;
    routerId?: string | null;
    agentId?: string | null;
    clearAgent?: boolean;
    extraRouterIds?:string[]; clearRouter?: boolean; preview?: boolean; snapshot?: string;
  },
  session: Session | null,
  operatorScope?: OperatorScope | null
) {
  if (operatorScope && !operatorScope.isGlobal) {
    if (fields.clearRouter) {
      throw Object.assign(new Error('لا يمكن إزالة ربط الراوتر خارج صلاحية المدير العام'), { code: 'FORBIDDEN' });
    }
    if (fields.routerId && !canAccessRouter(operatorScope, fields.routerId)) {
      throw Object.assign(new Error('ليس لديك صلاحية نقل الكروت إلى هذه الشبكة'), { code: 'FORBIDDEN' });
    }
  }

  const updateData: Record<string, unknown> = {};
  if (fields.extraRouterIds!==undefined) {
    const extra=fields.extraRouterIds;
    if (!operatorScope?.isGlobal || operatorScope.role!=='SUPER_ADMIN')
      throw voucherInputError('تعديل النطاق الإضافي يتطلب صلاحية المدير العام.', 'FORBIDDEN');
    if (!fields.routerId || fields.clearRouter || fields.agentId || !Array.isArray(extra) || extra.length>32 ||
        extra.some(id=>typeof id!=='string'||!id||id.length>191) || new Set([fields.routerId,...extra]).size!==extra.length+1)
      throw voucherInputError('راجع النطاق الإضافي والراوتر الرئيسي.');
    updateData.extraRouterIds=[...extra].sort();
  }
  if (fields.profileId) updateData.profileId = fields.profileId;
  if (fields.routerId) updateData.routerId = fields.routerId;
  else if (fields.clearRouter) updateData.routerId = null;
  if (fields.agentId) updateData.agentId = fields.agentId;
  else if (fields.clearAgent) updateData.agentId = null;

  if (Object.keys(updateData).length === 0) {
    throw Object.assign(new Error('No fields to update'), { code: 'VALIDATION' });
  }

  const scopeWhere = operatorScope && !operatorScope.isGlobal
    ? intersectRouterScope(operatorScope, null, 'routerId')
    : { allowed: true, where: {} };
  if (operatorScope && !operatorScope.isGlobal && !scopeWhere.allowed) {
    throw Object.assign(new Error('ليس لديك صلاحية تعديل هذه الكروت'), { code: 'FORBIDDEN' });
  }

  if (!operatorScope || operatorScope.isDenied) throw voucherInputError('خارج نطاقك.', 'FORBIDDEN');
  const result = await transferStock(ids, updateData, scopeWhere.where, operatorScope.userId, fields.preview === true, fields.snapshot);
  if (fields.preview) return { ...result, updated: 0 };

  try {
    await logActivity({
      action: 'UPDATE',
      module: 'voucher',
      description: `Updated ${result.count} voucher(s): ${Object.keys(updateData).join(', ')}`,
      userId: (session?.user as never as { id: string })?.id,
      username: (session?.user as never as { username: string })?.username || 'Admin',
      userRole: (session?.user as never as { role: string })?.role,
      status: 'success',
    });
  } catch (logError) {
    console.error('Activity log error:', logError);
  }

  // Notify agent when vouchers are assigned to them
  if (fields.agentId && result.count > 0) {
    try {
      const sampleVoucher = await prisma.hotspotVoucher.findFirst({
        where: { id: { in: ids } },
        select: { profile: { select: { name: true } } },
      });
      const profileName = sampleVoucher?.profile?.name || 'Voucher';
      await createAgentNotificationAndPush(fields.agentId, {
        type: 'voucher_generated',
        title: 'تمت إضافة كروت من الإدارة',
        message: `أضافت الإدارة ${result.count} كرت من باقة ${profileName} إلى حسابك.`,
      });
    } catch (notifError) {
      console.error('Failed to notify agent about voucher assignment:', notifError);
    }
  }

  return { updated: result.count };
}
