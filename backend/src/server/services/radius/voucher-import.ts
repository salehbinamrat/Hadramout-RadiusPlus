import type { Prisma, PrismaClient } from '@prisma/client';
import { claimCodes, codeDigest } from '../voucher-issue.ts';
import Papa from 'papaparse';
import { normalizeVoucherCreationMode } from '../../../lib/voucher-creation-mode.ts';
import { normalizeVoucherUsername } from '../../../lib/voucher-login-policy.ts';
import { snapshotVoucherPrices } from '../../finance/historical-pricing.ts';

export class ImportFormatError extends Error {}

type Batch = { batchCode: string; profileId: string; routerId: string | null };
type Sync = (id: string, tx: Prisma.TransactionClient) => Promise<{ success: boolean }>;
const conflict = 'رمز الكرت موجود مسبقًا ولا يطابق صفًا قابلًا لإعادة المزامنة في هذه الدفعة.';
const retry = 'لم تتأكد مزامنة الكرت. أعد المحاولة بنفس الملف ورمز الدفعة.';

export function voucherCredentials(username: string, raw = '', mode = '', fallback = 'same') {
  const code = normalizeVoucherUsername(username);
  if (!code) throw new ImportFormatError('رمز الكرت مفقود.');
  if (code.length > 64 || /[\p{Cc}\p{Cf}]/u.test(code + raw) || Buffer.byteLength(raw) > 128)
    throw new ImportFormatError('تحقق من طول الرقم وكلمة المرور واكتبهما كنص دون محارف تحكم.');
  const voucherType = mode.trim() ? normalizeVoucherCreationMode(mode)
    : raw && raw !== code ? 'different' : normalizeVoucherCreationMode(fallback);
  if (!voucherType) throw new ImportFormatError('نمط دخول الكرت غير صالح.');
  if (voucherType === 'different' && (!raw.trim() || raw === code))
    throw new ImportFormatError('أدخل كلمة مرور مستقلة تختلف عن رمز الكرت.');
  if ((voucherType === 'same' && raw && raw !== code) || (voucherType === 'username_only' && raw))
    throw new ImportFormatError('كلمة المرور لا تطابق نمط الدخول المحدد.');
  return { code, voucherType, password: voucherType === 'different' ? raw : null };
}

export async function importVoucherCsv(
  db: Pick<PrismaClient, '$transaction'>, sync: Sync,
  csv: string, batch: Batch, defaultMode = 'same'
) {
  const file = Papa.parse<string[]>(csv, { delimiter: ',', skipEmptyLines: true });
  if (file.errors.length) throw new ImportFormatError('تعذّرت قراءة بنية CSV. راجع الفواصل وعلامات الاقتباس.');
  const [rawHeaders, ...rows] = file.data;
  const headers = rawHeaders?.map(value => value.trim().toLowerCase()) ?? [];
  if (!headers.includes('code') || !rows.length) throw new ImportFormatError('يلزم عمود code وصف بيانات واحد على الأقل.');
  const modes = ['vouchertype','voucher_type','loginmode'];
  if (new Set(headers).size !== headers.length || headers.filter(k => modes.includes(k)).length > 1)
    throw new ImportFormatError('أسماء أعمدة الملف مكررة أو متعارضة.');
  const fallback = normalizeVoucherCreationMode(defaultMode);
  if (!fallback) throw new ImportFormatError('نمط الكروت الافتراضي غير صالح.');
  const modeIndex = headers.findIndex(k => modes.includes(k));
  const codeIndex = headers.indexOf('code');
  const passIndex = headers.indexOf('password');
  const results = { success: 0, imported: 0, reconciled: 0, failed: 0, errors: [] as { line: number; error: string }[] };
  const seen = new Set<string>();
  for (const [i, row] of rows.entries()) {
    function reject(error: string) {
      results.failed++;
      results.errors.push({ line: i + 2, error });
    }
    if (row.length !== headers.length) { reject('عدد الحقول لا يطابق الأعمدة.'); continue; }
    let card;
    try { card = voucherCredentials(row[codeIndex], row[passIndex], row[modeIndex], fallback); }
    catch (e) { if (e instanceof ImportFormatError) { reject(e.message); continue; } throw e; }
    const { code, password, voucherType } = card;
    if (seen.has(code.toLowerCase())) { reject('رمز الكرت مكرر في الملف.'); continue; }
    seen.add(code.toLowerCase());
    try {
      // One commit per CSV row. RADIUS uses the same MariaDB transaction as the voucher.
      const outcome = await db.$transaction(async tx => {
        // A numbered issue is immutable even if its stock has since been deleted.
        if (await tx.voucherIssueBatch.findUnique({ where: { batchCode: batch.batchCode }, select: { batchCode: true } })) {
          return 'reserved';
        }
        const existing = await tx.hotspotVoucher.findUnique({ where: { code } });
        if (existing) {
          // Reconcile only an exact, unused import. Never reissue or reprice a sold card.
          if (existing.soldAt || existing.cancelledAt || existing.pausedAt || existing.code !== code || existing.batchCode !== batch.batchCode ||
              existing.routerId !== batch.routerId || existing.profileId !== batch.profileId ||
              existing.status !== 'WAITING' || existing.firstLoginAt || existing.expiresAt ||
              existing.lastUsedBy || existing.agentId || existing.orderId ||
              existing.voucherType !== voucherType || existing.password !== password) return 'conflict';
          if (!(await sync(existing.id, tx)).success) throw new Error('sync');
          return 'reconciled';
        }
        const profile = await tx.hotspotProfile.findUniqueOrThrow({ where: { id: batch.profileId },
          select: { costPrice: true, sellingPrice: true, resellerFee: true, isActive: true } });
        if (!profile.isActive) return 'inactive';
        if (await tx.voucherCodeHistory.findUnique({ where: { digest: codeDigest(code) } })) return 'retired';
        const username = { username: code };
        const occupied = await Promise.all([
          tx.pppoeUser.count({ where: username }), tx.radcheck.count({ where: username }),
          tx.radreply.count({ where: username }), tx.radusergroup.count({ where: username }),
          tx.radacct.count({ where: username }), tx.radacctUsageArchive.count({ where: username }),
        ]);
        if (occupied.some(Boolean)) return 'conflict';
        await claimCodes(tx, [code]);
        const saved = await tx.hotspotVoucher.create({
          data: { ...batch, id: crypto.randomUUID(), code, password, voucherType, status: 'WAITING',
            ...snapshotVoucherPrices(profile) },
          select: { id: true },
        });
        if (!(await sync(saved.id, tx)).success) throw new Error('sync');
        return 'imported';
      }, { isolationLevel: 'Serializable', timeout: 15000 });
      if (outcome === 'retired') { reject('سبق إصدار هذا الرمز ولا يمكن إعادة استخدامه.'); continue; }
      if (outcome === 'inactive') { reject('الباقة موقوفة ولا تقبل كروتًا جديدة.'); continue; }
      if (outcome === 'reserved') { reject('رقم الدفعة محجوز لإصدار الكروت. اختر رقمًا آخر للاستيراد.'); continue; }
      if (outcome === 'conflict') { reject(conflict); continue; }
      results[outcome]++;
      results.success++;
    } catch {
      // Never send SQL diagnostics or credential fields back to the importer.
      reject(retry);
    }
  }
  return results;
}
