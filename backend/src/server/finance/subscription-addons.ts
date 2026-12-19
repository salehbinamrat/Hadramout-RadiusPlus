import type { PrismaClient } from '@prisma/client';
import { canAccessPppoeRecord, type OperatorScope } from '@/server/auth/tenant-scope';
import { companyDate, companyMonthRange } from '@/server/services/billing/invoice-schedule';
import { hasOpenGatewayPayment, hasPendingProof } from './payment-reservation';

type AddonChange = {
  action: 'start'; userId: string; addonTypeId: string; priceOverride?: number | null; date: Date; notes?: string | null;
} | { action: 'stop'; assignmentId: string };

export class AddonConflict extends Error {
  constructor(message: string, readonly status = 409) { super(message); }
}

const stale = () => new AddonConflict('تغيّرت بيانات الإضافة أو الفاتورة. حدّث الصفحة وراجع السعر.');

/** A recurring charge belongs only to open subscription periods. Lock matching
 * invoices before the customer in the same order used by the receipt service.
 * A pending collection freezes the whole edit, including the assignment. */
export async function changeSubscriptionAddon(db: PrismaClient, scope: OperatorScope, change: AddonChange) {
  const previous = change.action === 'stop' ? await db.customerAddon.findUnique({
    where: { id: change.assignmentId }, select: { pppoeUserId: true, addonTypeId: true, startDate: true },
  }) : null;
  const userId = change.action === 'start' ? change.userId : previous?.pppoeUserId;
  const addonTypeId = change.action === 'start' ? change.addonTypeId : previous?.addonTypeId;
  if (!userId || !addonTypeId) throw new AddonConflict('الإضافة غير موجودة.', 404);
  const date = change.action === 'start' ? change.date : new Date();
  if (!Number.isFinite(date.getTime())) throw new AddonConflict('تاريخ الإضافة غير صحيح.', 400);
  const { year, month } = companyDate(previous && previous.startDate > date ? previous.startDate : date);
  const period = companyMonthRange(year, month).start;

  return db.$transaction(async tx => {
    // Scan the stable (userId, primary key) order. The optimizer may
    // otherwise lock status-index entries while waiting for a receipt that
    // holds the invoice row and needs those entries to mark it paid.
    const locked = await tx.$queryRaw<Array<{id: string}>>`
      SELECT id FROM invoices FORCE INDEX (invoices_userId_fkey)
      WHERE userId = ${userId} AND invoiceType IN ('MONTHLY', 'RENEWAL')
        AND status IN ('PENDING', 'OVERDUE') AND paidAt IS NULL AND dueDate >= ${period}
      ORDER BY id FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM pppoe_users WHERE id = ${userId} FOR UPDATE`;
    const user = await tx.pppoeUser.findUnique({
      where: { id: userId }, select: { id: true, areaId: true, routerId: true },
    });
    if (!user || user.id !== userId || !canAccessPppoeRecord(scope, user)) {
      throw new AddonConflict('المشترك غير موجود ضمن نطاقك.', 404);
    }
    const type = await tx.addonType.findUnique({ where: { id: addonTypeId } });
    if (!type || type.id !== addonTypeId || (change.action === 'start' && !type.isActive)) {
      throw new AddonConflict('نوع الإضافة غير متاح.', 400);
    }
    const price = change.action === 'start' ? change.priceOverride ?? type.price : 0;
    if (!Number.isSafeInteger(price) || price < 0 || price > 2147483647) {
      throw new AddonConflict('قيمة الإضافة غير صحيحة.', 400);
    }
    if (type.isRecurring) {
      const active = await tx.customerAddon.findMany({
        where: { pppoeUserId: userId, addonTypeId, endDate: null }, select: { id: true }, take: 2,
      });
      if (change.action === 'start' ? active.length : (active.length !== 1 || active[0].id !== change.assignmentId)) {
        throw new AddonConflict('تحقق من تكرار الإضافة أو سبق إيقافها.');
      }
    }
    const assignment = change.action === 'start' ? await tx.customerAddon.create({
      data: {
        pppoeUserId: userId, addonTypeId, priceOverride: change.priceOverride ?? null, startDate: date,
        notes: change.notes?.trim() || null, createdByAdminId: scope.userId,
      },
      include: { addonType: true },
    }) : null;
    if (change.action === 'stop') {
      const stopped = await tx.customerAddon.updateMany({
        where: { id: change.assignmentId, pppoeUserId: userId, addonTypeId, endDate: null, startDate: previous?.startDate },
        data: { endDate: date },
      });
      if (stopped.count !== 1) throw stale();
    }
    if (type.isRecurring && locked.length) {
      const invoices = await tx.invoice.findMany({
        where: {
          id: { in: locked.map(row => row.id) }, userId, invoiceType: { in: ['MONTHLY', 'RENEWAL'] },
          status: { in: ['PENDING', 'OVERDUE'] }, paidAt: null, dueDate: { gte: period },
        },
        select: {
          id: true, amount: true, addonAmount: true, updatedAt: true, invoiceType: true, status: true,
          invoiceAddons: { select: { id: true, addonTypeId: true, amount: true } },
          _count: { select: { payments: true } },
        },
        orderBy: { id: 'asc' },
      });
      if (invoices.length !== locked.length) throw stale();
      for (const invoice of invoices) {
        const rows = invoice.invoiceAddons.filter(row => row.addonTypeId === addonTypeId);
        if (change.action === 'stop' && !rows.length) continue;
        if ((change.action === 'start' && rows.length) || rows.length > 1 ||
            invoice.invoiceAddons.some(row => row.amount < 0) ||
            invoice.invoiceAddons.reduce((sum, row) => sum + row.amount, 0) !== invoice.addonAmount) throw stale();
        if (invoice._count.payments || await hasPendingProof(tx, invoice.id) || await hasOpenGatewayPayment(tx, invoice.id)) {
          throw new AddonConflict('توجد عملية سداد معلّقة. لم تتغير الإضافة أو الفواتير.');
        }
        const delta = change.action === 'start' ? price : -rows[0].amount;
        if (invoice.amount < invoice.addonAmount || invoice.amount + delta > 2147483647) throw stale();
        if (change.action === 'start') {
          await tx.invoiceAddon.create({
            data: { invoiceId: invoice.id, addonTypeId, addonName: type.name, amount: price },
          });
        } else {
          const removed = await tx.invoiceAddon.deleteMany({
            where: { id: rows[0].id, invoiceId: invoice.id, addonTypeId, amount: rows[0].amount },
          });
          if (removed.count !== 1) throw stale();
        }
        const updated = await tx.invoice.updateMany({
          where: {
            id: invoice.id, userId, invoiceType: invoice.invoiceType, status: invoice.status, paidAt: null,
            amount: invoice.amount, addonAmount: invoice.addonAmount, updatedAt: invoice.updatedAt,
          },
          data: { addonAmount: { increment: delta }, amount: { increment: delta } },
        });
        if (updated.count !== 1) throw stale();
      }
    }
    return assignment ? { ...assignment, effective_price: price } : null;
  }, { isolationLevel: 'Serializable' }).catch((err: unknown) => {
    const e = err as { code?: string; meta?: {code?: string} } | null;
    if (e?.code === 'P2034' || (e?.code === 'P2010' && ['1020', '1205', '1213'].includes(String(e.meta?.code)))) throw stale();
    throw err;
  });
}
