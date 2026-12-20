import type { Prisma } from '@prisma/client';
import { buildPppoeScopeWhere, canAccessPppoeRecord, type OperatorScope } from '@/server/auth/tenant-scope';
import { approvalPrefix, legacyRequestCategory } from './posted-ledger';
import { settleInvoice, SettlementConflict } from './settle-invoice';
import { isCash, legacyTopup, serializeTopup } from './topup-request';

type Tx = Prisma.TransactionClient;
const category = { select: { name: true, type: true } };
const subscriber = { id: true, routerId: true, areaId: true };

export async function listTopups(db: Tx, scope: OperatorScope) {
  const filter = buildPppoeScopeWhere(scope);
  if (!filter.allowed) return [];
  const [current, historical] = await Promise.all([
    db.topupRequest.findMany({ where: scope.isGlobal ? {} : { pppoeUser: { is: filter.where } } }),
    db.transaction.findMany({
      where: { category: { name: legacyRequestCategory, type: 'INCOME' }, type: 'INCOME',
        id: { startsWith: 'txn-' }, reference: { startsWith: 'TOPUP-' } },
      include: { category },
    }),
  ]);
  let previous = historical.map(legacyTopup).filter(row => row !== null);
  if (!scope.isGlobal && previous.length) {
    // Older records have no reliable FK. Resolve subscribers in one scoped
    // lookup, without exposing orphan requests to a branch operator.
    const ids = [...new Set(previous.map(row => row.pppoeUserId))];
    const users = await db.pppoeUser.findMany({ where: { ...filter.where, id: { in: ids } }, select: subscriber });
    const allowed = new Set(users.filter(u => canAccessPppoeRecord(scope, u)).map(u => u.id));
    previous = previous.filter(row => allowed.has(row.pppoeUserId));
  }
  return [...current, ...previous].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() ||
    a.id.localeCompare(b.id)).map(serializeTopup);
}

/** Called in a READ COMMITTED transaction. Lock the request before resolving
 * its owner, then lock the subscriber before any decision or wallet change. */
export async function decideTopup(tx: Tx, id: string, scope: OperatorScope, status: 'SUCCESS' | 'FAILED') {
  const historical = id.startsWith('txn-');
  if (historical) await tx.$queryRaw`SELECT id FROM transactions WHERE id = ${id} FOR UPDATE`;
  else await tx.$queryRaw`SELECT id FROM topup_requests WHERE id = ${id} FOR UPDATE`;
  const old = historical ? await tx.transaction.findUnique({ where: { id }, include: { category } }) : null;
  const row = historical ? old && legacyTopup(old) : await tx.topupRequest.findUnique({ where: { id } });
  if (!row || row.id !== id) throw new SettlementConflict('طلب الشحن غير موجود.', 404);
  const userId = row.pppoeUserId;
  if (!userId) throw new SettlementConflict('طلب الشحن غير مرتبط بمشترك.');
  await tx.$queryRaw`SELECT id FROM pppoe_users WHERE id = ${userId} FOR UPDATE`;
  const user = await tx.pppoeUser.findUnique({
    where: { id: userId }, select: { ...subscriber, username: true, name: true, phone: true, email: true },
  });
  if (!user || user.id !== userId || !canAccessPppoeRecord(scope, user)) {
    throw new SettlementConflict('هذا المشترك خارج النطاق المتاح.', 403);
  }
  if (row.status !== 'PENDING' || row.decidedAt || row.decidedBy) {
    throw new SettlementConflict('سبق اتخاذ قرار بشأن هذا الطلب.');
  }
  const invoiceNumber = approvalPrefix + id;
  const ledgerId = 'fin-' + id;
  const posted = await tx.transaction.findFirst({ where: { OR: [
    { id: ledgerId }, { reference: { in: [invoiceNumber, 'INV-' + invoiceNumber, 'TOPUP-' + invoiceNumber] } },
  ] }, select: { id: true } });
  if (posted || await tx.invoice.findUnique({ where: { invoiceNumber }, select: { id: true } })) {
    throw new SettlementConflict('يوجد قيد أو فاتورة لهذا الطلب. راجع المطابقة قبل أي قرار.');
  }
  const decidedAt = new Date();
  const decidedBy = scope.userId;
  const approved = status === 'SUCCESS';
  if (old) {
    const notes = JSON.stringify({ ...JSON.parse(old.notes!), status,
      ...(approved ? { approvedBy: decidedBy, approvedAt: decidedAt } : { rejectedBy: decidedBy, rejectedAt: decidedAt }) });
    await tx.transaction.update({ where: { id }, data: { notes } });
  } else {
    await tx.topupRequest.update({ where: { id }, data: { status, decidedAt, decidedBy } });
  }

  const { amount } = row;
  if (!approved) return { id, amount, status, userId };
  const method = isCash(row.paymentMethod) ? 'cash' : 'manual_transfer';
  if (amount < 10000 || !row.paymentMethod.trim() || (method !== 'cash' && !row.proofPath)) {
    throw new SettlementConflict('راجع المبلغ وطريقة الدفع وإثبات التحويل قبل الاعتماد.');
  }

  // A new invoice only exists when settlement commits. The shared settlement
  // books exactly one payment, receipt, wallet credit and notification task.
  const invoice = await tx.invoice.create({ data: {
    id: crypto.randomUUID(), invoiceNumber, userId, invoiceType: 'TOPUP', amount, baseAmount: amount,
    dueDate: decidedAt, customerName: user.name, customerUsername: user.username, customerPhone: user.phone,
    customerEmail: user.email,
  } });
  const result = await settleInvoice(tx, {
    invoiceId: invoice.id, expectedUserId: userId, expectedAmount: amount, paidAt: decidedAt,
    actorId: decidedBy, method, paymentMethod: method, ledgerId,
    notes: JSON.stringify({ source: 'topup_request_approval', originalTransactionId: id, pppoeUserId: userId,
      approvedAt: decidedAt, approvedBy: decidedBy, paymentMethod: row.paymentMethod }),
    canAccess: customer => canAccessPppoeRecord(scope, customer),
  });
  if (result.state !== 'settled') throw new SettlementConflict('تعذرت مطابقة قيد الشحن.');
  return { id, amount, status, userId, user: { id: userId, username: user.username, newBalance: result.user.balance } };
}
