import { createHmac, timingSafeEqual } from 'node:crypto';
import { prisma } from '@/server/db/client';
import { hotspotVoucherGroup } from '@/lib/hotspot-speed';
import { canAccessRouter, type OperatorScope } from '@/server/auth/tenant-scope';
import { snapshotVoucherPrices } from '@/server/finance/historical-pricing';
import { insertVoucherStock, voucherProfileSnapshot } from '../hotspot.service';
import { claimCodes, excludeOccupiedCodes, retryVoucherIssue } from '../voucher-issue';
import { ImportFormatError } from './voucher-import';
import type { readVoucherFile } from './voucher-file';

type Source = Awaited<ReturnType<typeof readVoucherFile>>;
type RequestOptions = {
  batchCode: string; profileId: string; routerId: string;
  action: 'preview' | 'commit'; snapshot: string;
};

function sign(parts: unknown[]) {
  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret) throw new Error('Missing signing configuration');
  return createHmac('sha256', secret).update('hotspot-import-v1').update(JSON.stringify(parts)).digest('hex');
}

// Same policy for previously used and unused external codes. Local stock is immutable on import.
export async function importStock(scope: OperatorScope, options: RequestOptions, source: Source) {
  const { profileId, routerId, batchCode, action, snapshot } = options;
  if (scope.isDenied || !routerId || !canAccessRouter(scope, routerId))
    throw new ImportFormatError('اختر شبكة مصرحًا بها.');
  if (!/^[a-zA-Z0-9._-]{1,64}$/.test(batchCode) || /^(?:all$|BATCH-)/i.test(batchCode))
    throw new ImportFormatError('استخدم رمز دفعة من أحرف إنجليزية وأرقام ونقاط وشرطات أو اتركه فارغًا.');
  if (!profileId || !source.cards.length || source.cards.length > 2000)
    throw new ImportFormatError('تحقق من الدفعة والباقة والعدد.');
  const fingerprint = sign([scope.userId, batchCode, profileId, routerId, source]);
  const commit = action === 'commit';
  return retryVoucherIssue(() => prisma.$transaction(async tx => {
    const router = await tx.router.findUnique({ where: { id: routerId },
      select: { name: true, isActive: true, authMode: true, updatedAt: true } });
    if (!router?.isActive || router.authMode !== 'radius')
      throw new ImportFormatError('اختر راوترًا نشطًا يعمل بنظام RADIUS.');
    const profile = await tx.hotspotProfile.findUnique({ where: { id: profileId } });
    if (!profile?.isActive) throw new ImportFormatError('اختر باقة نشطة.');
    const prior = await tx.voucherIssueBatch.findUnique({ where: { batchCode } });
    if (commit && prior?.fingerprint === fingerprint && prior.issued === prior.total) {
      return { saved: true, replayed: true, batchCode, count: prior.issued };
    }
    if (prior || await tx.hotspotVoucher.count({ where: { batchCode } }))
      throw new ImportFormatError('هذه الدفعة محجوزة. ابدأ معاينة جديدة.');
    const prefix = hotspotVoucherGroup(profile.name, '');
    const choices = new Map<string, string>();
    for (const { code, line } of source.cards) {
      if (prefix.length + code.length > 64)
        throw new ImportFormatError('الصف ' + line + ' — طول رقم الكرت واسم مجموعة الباقة يتجاوز 64 حرفًا.');
      choices.set(code.toLowerCase(), code);
    }
    await excludeOccupiedCodes(tx, choices, [...choices.values()], prefix);
    const available = source.cards.filter(c => choices.has(c.code.toLowerCase()));
    const count = available.length;
    const profileSnapshot = voucherProfileSnapshot(profile);
    const review = sign([fingerprint, router.updatedAt, profile.updatedAt, profileSnapshot, [...choices.keys()]]);
    if (!commit) {
      const passwords = available.filter(c => c.voucherType === 'different').length;
      const usernameOnly = available.filter(c => c.voucherType === 'username_only').length;
      return {
        saved: false, batchCode, count, snapshot: review, profile: profile.name, router: router.name,
        total: source.cards.length + source.repeated.length, repeated: source.repeated.length,
        occupied: source.cards.length - count, ignored: source.ignored, passwords, usernameOnly,
        skippedLines: [...source.repeated, ...source.cards.filter(c => !choices.has(c.code.toLowerCase())).map(c => c.line)].sort((a,b) => a-b),
        sample: available.slice(0, 5).map(({ line, code }) => ({
          line, suffix: code.length > 4 ? code.slice(-3) : '', length: code.length,
        })),
      };
    }
    if (!count || !/^[0-9a-f]{64}$/.test(snapshot) || !timingSafeEqual(Buffer.from(snapshot), Buffer.from(review)))
      throw new ImportFormatError('تغيّرت البيانات أو الباقة أو الكروت المتاحة. أعد المعاينة قبل الحفظ.');
    await tx.voucherIssueBatch.create({ data: {
      batchCode, fingerprint, total: count, issued: count, profileSnapshot,
      parts: [{ number: 1, count, issuedAt: new Date().toISOString() }],
    } });
    await claimCodes(tx, [...choices.values()]);
    const prices = snapshotVoucherPrices(profile);
    await insertVoucherStock(tx, profile, available.map(({ code, password, voucherType }) => ({
      id: crypto.randomUUID(), batchCode, profileId, routerId, code, password, voucherType,
      status: 'WAITING', ...prices,
    })));
    await tx.activityLog.create({ data: {
      userId: scope.userId, username: scope.username, userRole: scope.role,
      action: 'IMPORT_VOUCHERS', module: 'hotspot', description: 'استيراد كروت برصيد الباقة الكامل',
      metadata: JSON.stringify({ batchCode, routerId, profileId, count,
        occupied: source.cards.length - count, repeated: source.repeated.length }),
    } });
    return { saved: true, replayed: false, batchCode, count };
  }, { isolationLevel: 'Serializable', timeout: 60000 }));
}
