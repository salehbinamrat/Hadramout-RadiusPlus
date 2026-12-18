import { snapshotVoucherPrices } from '@/server/finance/historical-pricing';
import { intersectRouterScope, canAccessRouter, type OperatorScope } from '@/server/auth/tenant-scope';
import { mapVoucherListRow } from '@/lib/voucher-list-row';
import { normalizeVoucherCreationMode } from '@/lib/voucher-creation-mode';
import { normalizeArabicNumerals } from '@/lib/voucher-login-policy';
import 'server-only'
import { randomInt } from 'node:crypto';
/**
 * Hotspot Voucher service — business logic extracted from route handlers.
 */

import { prisma } from '@/server/db/client';
import { hotspotRateReply } from '@/lib/hotspot-speed';
import { logActivity } from '@/server/services/activity-log.service';
import {
  removeVoucherFromRadius,
} from '@/server/services/radius/hotspot-sync.service';
import { createAgentNotificationAndPush } from '@/server/services/agent-notification.service';
import { formatInTimeZone } from 'date-fns-tz';
import { WIB_TIMEZONE } from '@/lib/timezone';
import type { Session } from 'next-auth';
import type { Prisma } from '@prisma/client';

// ─── Code generation helpers ──────────────────────────────────────────────────

export const CODE_TYPES: Record<string, { name: string; chars: string }> = {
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

function generatePassword(length: number, codeType = 'alpha-upper'): string {
  const chars = CODE_TYPES[codeType]?.chars ?? CODE_TYPES['alpha-upper'].chars;
  let password = '';
  for (let i = 0; i < length; i++) {
    password += chars.charAt(randomInt(chars.length));
  }
  return password;
}

function generateBatchCode(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const time =
    String(now.getHours()).padStart(2, '0') + String(now.getMinutes()).padStart(2, '0');
  return `BATCH-${year}${month}${day}-${time}`;
}

// ─── List ─────────────────────────────────────────────────────────────────────

export interface ListVouchersParams {
  profileId?: string | null;
  batchCode?: string | null;
  status?: string | null;
  routerId?: string | null;
  agentId?: string | null;
  search?: string | null;
  page?: number;
  limit?: number;
  operatorScope?: OperatorScope | null;
}

export async function listVouchers(params: ListVouchersParams) {
  const { page = 1, limit = 100 } = params;

  const where: Record<string, unknown> = {};
  if (params.profileId && params.profileId !== 'all') where.profileId = params.profileId;
  if (params.batchCode && params.batchCode !== 'all') where.batchCode = params.batchCode;
  let scopedRouterIds: string[] | null = null;
  if (params.operatorScope && !params.operatorScope.isGlobal) {
    const scopeCheck = intersectRouterScope(params.operatorScope, params.routerId, 'routerId');
    if (!scopeCheck.allowed) {
      return {
        vouchers: [],
        batches: [],
        pagination: { total: 0, page, limit, totalPages: 0 },
        stats: { total: 0, waiting: 0, active: 0, expired: 0, totalValue: 0 },
      };
    }
    Object.assign(where, scopeCheck.where);
    scopedRouterIds = params.routerId && params.routerId !== 'all'
      ? [params.routerId]
      : (params.operatorScope.allowedRouterIds || []);
  } else if (params.routerId && params.routerId !== 'all') {
    where.routerId = params.routerId;
  }
  if (params.agentId && params.agentId !== 'all') where.agentId = params.agentId;
  const isDisabledFilter = params.status === 'DISABLED';
  if (params.status && params.status !== 'all' && ['WAITING', 'ACTIVE', 'EXPIRED'].includes(params.status)) {
    where.status = params.status;
  }
  if (isDisabledFilter) {
    const rejectedRows = await prisma.radcheck.findMany({
      where: { attribute: 'Auth-Type', value: 'Reject' },
      select: { username: true },
      distinct: ['username'],
    });
    const rejectedCodes = rejectedRows.map((r) => r.username).filter(Boolean);
    if (rejectedCodes.length === 0) {
      return {
        vouchers: [],
        batches: [],
        pagination: { total: 0, page, limit, totalPages: 0 },
        stats: { total: 0, waiting: 0, active: 0, expired: 0, totalValue: 0 },
      };
    }
    if (params.search && params.search.trim()) {
      where.AND = [
        { code: { in: rejectedCodes } },
        { code: { contains: params.search.trim() } },
      ];
    } else {
      where.code = { in: rejectedCodes };
    }
  } else if (params.search && params.search.trim()) {
    where.code = { contains: params.search.trim() };
  }

  // Stats use same filters minus status
  const statsWhere = { ...where };
  delete statsWhere.status;

  // V23 C01/C03: Database-side grouped aggregation instead of 5 count/findMany scans.
  const statusGroups = await prisma.hotspotVoucher.groupBy({
    by: ['status'], where: statsWhere,
    _count: { _all: true, snapshotSellingPrice: true },
    _sum: { snapshotSellingPrice: true },
  });

  let totalAll = 0;
  let waitingCount = 0;
  let activeCount = 0;
  let expiredCount = 0;
  let totalValue = 0;

  for (const row of statusGroups) {
    const cnt = Number(row._count?._all ?? 0);
    totalAll += cnt;
    totalValue += Number(row._sum?.snapshotSellingPrice ?? 0);
    if (row.status === 'WAITING') waitingCount += cnt;
    else if (row.status === 'ACTIVE') activeCount += cnt;
    else if (row.status === 'EXPIRED') expiredCount += cnt;
  }

  const unestablishedCount = totalAll - statusGroups.reduce((sum, row) => sum + row._count.snapshotSellingPrice, 0);
  const total = where.status
    ? statusGroups.find(row => row.status === where.status)?._count._all ?? 0
    : totalAll;

  const skip = (page - 1) * limit;

  const conditions: string[] = [];
  const sqlArgs: any[] = [];
  if (params.profileId && params.profileId !== 'all') { conditions.push('v.profileId = ?'); sqlArgs.push(params.profileId); }
  if (params.batchCode && params.batchCode !== 'all') { conditions.push('v.batchCode = ?'); sqlArgs.push(params.batchCode); }
  if (scopedRouterIds !== null) {
    if (scopedRouterIds.length === 0) {
      conditions.push('1 = 0');
    } else {
      conditions.push(`v.routerId IN (${scopedRouterIds.map(() => '?').join(', ')})`);
      sqlArgs.push(...scopedRouterIds);
    }
  } else if (params.routerId && params.routerId !== 'all') {
    conditions.push('v.routerId = ?');
    sqlArgs.push(params.routerId);
  }
  if (params.agentId && params.agentId !== 'all') { conditions.push('v.agentId = ?'); sqlArgs.push(params.agentId); }
  if (params.status && params.status !== 'all' && ['WAITING', 'ACTIVE', 'EXPIRED'].includes(params.status)) { conditions.push('v.status = ?'); sqlArgs.push(params.status); }
  if (isDisabledFilter) { conditions.push("EXISTS (SELECT 1 FROM radcheck rc WHERE rc.username = v.code AND rc.attribute = 'Auth-Type' AND rc.value = 'Reject')"); }
  if (params.search && params.search.trim()) { conditions.push('v.code LIKE ?'); sqlArgs.push('%' + params.search.trim() + '%'); }
  const whereClause = conditions.length > 0 ? 'WHERE ' + conditions.join(' AND ') : '';

  // Use raw SQL with CASE for reliable status ordering: ACTIVE=0, EXPIRED=1, WAITING=2
  // MySQL utf8mb4_unicode_ci collation sorts WAITING before ACTIVE, breaking alphabetical order
  const rawVouchers = await prisma.$queryRawUnsafe<any[]>(
    `SELECT v.*,
       p.name as \`profile.name\`, v.snapshot_selling_price as \`profile.sellingPrice\`,
       p.validityValue as \`profile.validityValue\`, p.validityUnit as \`profile.validityUnit\`,
       p.usageQuota as \`profile.usageQuota\`, p.usageDuration as \`profile.usageDuration\`,
       r.id as \`router.id\`, r.name as \`router.name\`, r.shortname as \`router.shortname\`,
       a.id as \`agent.id\`, a.name as \`agent.name\`, a.phone as \`agent.phone\`
     FROM hotspot_vouchers v
     LEFT JOIN hotspot_profiles p ON v.profileId = p.id
     LEFT JOIN nas r ON v.routerId = r.id
     LEFT JOIN agents a ON v.agentId = a.id
     ${whereClause}
     ORDER BY CASE v.status WHEN 'ACTIVE' THEN 0 WHEN 'EXPIRED' THEN 1 WHEN 'WAITING' THEN 2 ELSE 9 END, v.createdAt DESC, v.id ASC
     LIMIT ? OFFSET ?`,
    ...sqlArgs, limit, skip
  );

  // Normalize raw query results to match Prisma's nested structure
  const vouchers = rawVouchers.map(mapVoucherListRow);

  const batchesWhere = scopedRouterIds !== null
    ? { routerId: { in: scopedRouterIds } }
    : undefined;
  const batches = await prisma.hotspotVoucher.findMany({
    where: batchesWhere,
    select: { batchCode: true },
    distinct: ['batchCode'],
    orderBy: { batchCode: 'desc' },
  });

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
    vouchers: vouchersWithLocalTime,
    batches: batches.map((b) => b.batchCode).filter(Boolean),
    codeTypes,
    total,
    totalPages: Math.ceil(total / limit),
    currentPage: page,
    pageSize: limit,
    stats: {
      total: totalAll,
      waiting: waitingCount,
      active: activeCount,
      expired: expiredCount,
      totalValue,
      unestablishedCount,
    },
  };
}

// ─── Generate ─────────────────────────────────────────────────────────────────

export interface GenerateVouchersInput {
  quantity: number;
  profileId: string;
  routerId?: string;
  agentId?: string;
  codeLength?: number;
  prefix?: string;
  voucherType?: string;
  codeType?: string;
  lockMac?: boolean;
  batchCode?: string; // optional: reuse an existing batchCode for multi-chunk generation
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
    codeType = 'alpha-upper',
    lockMac: _lockMac = false,
    batchCode: inputBatchCode,
  } = data;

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

  if (quantity > 25000) {
    throw Object.assign(new Error('لا يمكن إنشاء أكثر من 25,000 كرت في الدفعة الواحدة'), {
      code: 'VALIDATION',
    });
  }

  const profile = await prisma.hotspotProfile.findUnique({ where: { id: profileId } });
  if (!profile) throw Object.assign(new Error('الباقة غير موجودة'), { code: 'NOT_FOUND' });

  if (routerId) {
    const router = await prisma.router.findUnique({ where: { id: routerId } });
    if (!router) throw Object.assign(new Error('الراوتر غير موجود'), { code: 'NOT_FOUND' });
  }

  if (agentId) {
    const agent = await prisma.agent.findUnique({ where: { id: agentId } });
    if (!agent) throw Object.assign(new Error('الوكيل غير موجود'), { code: 'NOT_FOUND' });
  }

  const batchCode = normalizedBatchInput || generateBatchCode();
  const codes = new Set<string>();
  const voucherData: Prisma.hotspotVoucherCreateManyInput[] = [];

  for (let i = 0; i < quantity; i++) {
    let code = '';
    let attempts = 0;
    do {
      code = generateVoucherCode(codeLength, normalizedPrefix, codeType);
      attempts++;
      if (attempts > 100) {
        throw new Error('تعذر توليد رموز كروت فريدة؛ جرّب بادئة أو طول رمز مختلفاً.');
      }
    } while (codes.has(code));

    codes.add(code);
    const password = voucherType === 'different' ? generatePassword(codeLength, codeType) : null;

    voucherData.push({
      id: crypto.randomUUID(),
      code,
      password,
      profileId,
      routerId: routerId || null,
      agentId: agentId || null,
      voucherType,
      codeType,
      batchCode,
      status: 'WAITING' as const,
      ...snapshotVoucherPrices(profile),
    });
  }

  // Central voucher and its RADIUS rows commit together; never report partial success.
  const result = await prisma.$transaction(async tx => {
    const codesToCheck = voucherData.map(v => v.code);
    const [existingRadius, existingPppoe, existingHistory, existingArchive] = await Promise.all([
      tx.radcheck.findFirst({ where: { username: { in: codesToCheck } }, select: { id: true } }),
      tx.pppoeUser.findFirst({ where: { username: { in: codesToCheck } }, select: { id: true } }),
      tx.radacct.findFirst({ where: { username: { in: codesToCheck } }, select: { radacctid: true } }),
      tx.radacctUsageArchive.findFirst({ where: { username: { in: codesToCheck } }, select: { username: true } }),
    ]);
    if (existingRadius || existingPppoe || existingHistory || existingArchive) {
      throw Object.assign(new Error('تعارض رمز كرت مع حساب أو سجل سابق. أعد إنشاء الدفعة.'), { code: 'VALIDATION' });
    }
    const result = await tx.hotspotVoucher.createMany({ data: voucherData });
    const profileName = profile.name.toLowerCase().replace(/[^a-z0-9]/g, '');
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

    await tx.radcheck.createMany({ data: radcheckRows });
    await tx.radusergroup.createMany({ data: radusergroupRows });
    await tx.radgroupreply.createMany({ data: radgroupreplyRows });
    return result;
  }, { isolationLevel: 'Serializable', timeout: 120_000 });
  const syncCount = result.count;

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
      metadata: { batchCode, profileId, quantity: result.count },
    });
  } catch (logError) {
    console.error('Activity log error:', logError);
  }

  // Notify agent if vouchers were assigned to one
  if (agentId && result.count > 0) {
    try {
      await createAgentNotificationAndPush(agentId, {
        type: 'voucher_generated',
        title: 'تمت إضافة كروت من الإدارة',
        message: `أضافت الإدارة ${result.count} كرت من باقة ${profile.name} إلى حسابك (دفعة: ${batchCode}).`,
      });
    } catch (notifError) {
      console.error('Failed to notify agent about voucher generation:', notifError);
    }
  }

  return { count: result.count, batchCode, syncCount };
}

// ─── Delete ───────────────────────────────────────────────────────────────────

export async function deleteVouchers(params: { id?: string; batchCode?: string; operatorScope?: OperatorScope | null }) {
  const { id, batchCode, operatorScope } = params;
  const scopeWhere = operatorScope && !operatorScope.isGlobal
    ? intersectRouterScope(operatorScope, null, 'routerId')
    : { allowed: true, where: {} };

  if (operatorScope && !operatorScope.isGlobal && !scopeWhere.allowed) {
    throw Object.assign(new Error('ليس لديك صلاحية حذف الكروت في هذا النطاق'), { code: 'FORBIDDEN' });
  }

  if (batchCode) {
    const batchWhere = { batchCode, ...(scopeWhere.where as Record<string, unknown>) };
    const vouchersToDelete = await prisma.hotspotVoucher.findMany({
      where: batchWhere,
      select: {
        code: true,
        agentId: true,
        routerId: true,
        profile: { select: { name: true } },
      },
    });
    if (vouchersToDelete.length === 0) {
      throw Object.assign(new Error('الدفعة غير موجودة أو خارج نطاق صلاحيتك'), { code: 'NOT_FOUND' });
    }

    const result = await prisma.hotspotVoucher.deleteMany({ where: batchWhere });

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

    // RADIUS cleanup - fire and forget so DB delete is not blocked
    for (const v of vouchersToDelete) {
      removeVoucherFromRadius(v.code).catch(err => {
        console.error(`Failed to remove ${v.code} from RADIUS:`, err);
      });
    }

    return { count: result.count };
  }

  if (id) {
    const voucher = await prisma.hotspotVoucher.findUnique({ where: { id } });
    if (!voucher) throw Object.assign(new Error('Voucher not found'), { code: 'NOT_FOUND' });
    if (operatorScope && !operatorScope.isGlobal && !canAccessRouter(operatorScope, voucher.routerId)) {
      throw Object.assign(new Error('ليس لديك صلاحية حذف هذا الكرت'), { code: 'FORBIDDEN' });
    }

    await prisma.hotspotVoucher.delete({ where: { id } });

    // Notify agent
    if (voucher.agentId) {
      try {
        const withProfile = await prisma.hotspotVoucher
          .findFirst({ where: { code: voucher.code }, include: { profile: { select: { name: true } } } })
          .catch(() => null);
        await createAgentNotificationAndPush(voucher.agentId, {
          type: 'voucher_deleted',
          title: 'تم حذف الكرت',
          message: `حذف المسؤول الكرت ${voucher.code} (${withProfile?.profile.name ?? 'Unknown'}).`,
        });
      } catch (err) {
        console.error('Failed to create agent notification:', err);
      }
    }

    // RADIUS cleanup - fire and forget so DB delete is not blocked
    removeVoucherFromRadius(voucher.code).catch(err => {
      console.error('Failed to remove from RADIUS:', err);
    });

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
    clearRouter?: boolean;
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

  const result = await prisma.hotspotVoucher.updateMany({
    where: { id: { in: ids }, ...(scopeWhere.where as Record<string, unknown>) },
    data: updateData,
  });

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
