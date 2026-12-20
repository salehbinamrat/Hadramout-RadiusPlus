import type { Prisma } from '@prisma/client';
import { paymentStamp } from '@/server/collector-settlement-dates';
import { prisma } from '@/server/db/client';
import { startOfDayWIBtoUTC, endOfDayWIBtoUTC, formatWIB, refreshTimezoneFromDB } from '@/lib/timezone';
import { notifyCollectorsOfPayments, fmtRupiah } from '@/server/services/collector-notification.service';

const confirmedNotice = (count: number, amount: number) => ({
  type: 'settlement_confirmed',
  title: 'تم اعتماد التسوية',
  message: `تمت مطابقة واعتماد ${count} دفعة بإجمالي ${fmtRupiah(amount)} من قبل الإدارة.`,
  link: '/collector/settlements',
});
const unconfirmedNotice = (count: number, amount: number) => ({
  type: 'settlement_unconfirmed',
  title: 'تم إلغاء تأكيد التوريد',
  message: `ألغت الإدارة تأكيد ${count} دفعة (${fmtRupiah(amount)}). يرجى التواصل مع الإدارة في حال الحاجة لإعادة المطابقة.`,
  link: '/collector/settlements',
});

const methods = [{ paymentMethod: null }, { paymentMethod: { in: ['cash', 'transfer'] } }];
const bounds = (date: string) => ({ gte: startOfDayWIBtoUTC(date), lte: endOfDayWIBtoUTC(date) });
type Target = ({ ids: string[] } | { collectorId: string; date: string }) & { expected?: { count: number; amount: number } };

export async function activeSettlementAdmin(tx: Prisma.TransactionClient, id: string) {
  const admin = await tx.adminUser.findUnique({ where: { id }, select: { id: true, role: true, isActive: true } });
  return admin?.id === id && admin.isActive && admin.role === 'SUPER_ADMIN';
}

// A serializable transaction binds the exact receipt set and previous state
// to this decision. Materialize legacy days once, never write an open-ended
// day marker that could auto-confirm a receipt arriving after the decision.
async function change(target: Target, confirm: boolean, adminId: string) {
  await refreshTimezoneFromDB();
  const run = () => prisma.$transaction(async tx => {
    if (!await activeSettlementAdmin(tx, adminId)) return null;
    const rows = await tx.invoice.findMany({
      where: {
        status: 'PAID', OR: methods,
        ...('ids' in target ? { id: { in: target.ids }, paidAt: { not: null }, paidById: { not: null } }
          : { paidById: target.collectorId, paidAt: bounds(target.date) }),
      },
      select: { id: true, paidById: true, paidAt: true, amount: true, settlementConfirmedAt: true, settlementConfirmedById: true },
      orderBy: { id: 'asc' },
    });
    if (!rows.length || (target.expected && (target.expected.count !== rows.length ||
        target.expected.amount !== rows.reduce((sum, row) => sum + row.amount, 0)))) return null;
    if ('ids' in target) {
      const actual = new Set(rows.map(row => row.id));
      if (rows.length !== target.ids.length || target.ids.some(id => !actual.has(id))) return null;
    } else if (rows.some(row => row.paidById !== target.collectorId)) return null;
    const ids = [...new Set(rows.map(row => row.paidById!))];
    const collectors = await tx.adminUser.findMany({
      where: { id: { in: ids }, role: 'COLLECTOR' }, select: { id: true },
    });
    if (ids.some(id => !collectors.some(c => c.id === id))) return null;
    const dates = [...new Set(rows.map(row => formatWIB(row.paidAt!, 'yyyy-MM-dd')))];
    const records = await tx.collectorSettlementConfirmation.findMany({
      where: { collectorId: { in: ids }, date: { in: dates } },
    });
    const key = (id: string, day: string) => JSON.stringify([id, day]);
    const seen = new Set<string>();
    const stamps = new Map(records.map(r => [key(r.collectorId, r.date), r]));
    const changing = rows.filter(row => {
      const k = key(row.paidById!, formatWIB(row.paidAt!, 'yyyy-MM-dd'));
      seen.add(k);
      return !!paymentStamp(row, stamps.get(k)) !== confirm;
    });
    for (const rec of records) {
      if (!seen.has(key(rec.collectorId, rec.date))) continue;
      const range = bounds(rec.date);
      await tx.invoice.updateMany({
        where: { paidById: rec.collectorId, status: 'PAID', OR: methods, settlementConfirmedAt: null,
          paidAt: { gte: range.gte, lte: rec.confirmedAt < range.lte ? rec.confirmedAt : range.lte } },
        data: { settlementConfirmedById: rec.confirmedBy, settlementConfirmedAt: rec.confirmedAt },
      });
      await tx.collectorSettlementConfirmation.delete({ where: { id: rec.id } });
    }
    if (changing.length) {
      const write = await tx.invoice.updateMany({
        where: { id: { in: changing.map(row => row.id) }, status: 'PAID', OR: methods },
        data: { settlementConfirmedById: confirm ? adminId : null, settlementConfirmedAt: confirm ? new Date() : null },
      });
      if (write.count !== changing.length) throw new Error('Settlement changed');
    }
    return { id: rows[0].id, changing };
  }, { isolationLevel: 'Serializable', timeout: 15000 });
  const result = await run().catch(error => {
    if (error?.code === 'P2034') return run();
    throw error;
  });
  if (!result) return null;
  if (result.changing.length) {
    await notifyCollectorsOfPayments(result.changing, confirm ? confirmedNotice : unconfirmedNotice).catch(() => {});
  }
  return { id: result.id, updated: result.changing.length };
}

export async function setInvoiceConfirmation(ids: string[], confirm: boolean, adminId: string, expected?: Target['expected']) {
  return (await change({ ids, expected }, confirm, adminId))?.updated ?? null;
}

export function setDayConfirmation(collectorId: string, date: string, confirm: boolean, adminId: string,
  expected?: { count: number; amount: number }) {
  return change({ collectorId, date, expected }, confirm, adminId);
}
