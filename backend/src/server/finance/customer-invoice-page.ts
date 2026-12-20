import type { Prisma } from '@prisma/client';
import { customerGateways } from './customer-gateways';
import { issuedPackageName } from './invoice-profile';
import { invoicePaymentSource } from './payment-source';
import { canOpenGatewayCheckout } from './gateway-invoice';
import { openAttemptWhere, openQrWhere } from './payment-reservation';
import { classifyInvoice, SettlementConflict } from './settle-invoice';

const select = {
  id: true, invoiceNumber: true, userId: true, amount: true, status: true,
  dueDate: true, paidAt: true, paymentToken: true, paymentLink: true, createdAt: true,
  invoiceType: true, paymentMethod: true, paidById: true,
  baseAmount: true, addonAmount: true, additionalFees: true, issuedProfileName: true,
  user: { select: {
    id: true, profileId: true, status: true, balance: true,
  } },
  payments: {
    orderBy: [{ paidAt: 'desc' }, { id: 'desc' }], take: 1,
    select: { id: true, amount: true, method: true, status: true, paidAt: true },
  },
  manualPayments: {
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1,
    select: { status: true, bankName: true },
  },
} satisfies Prisma.invoiceSelect;

type Bill = Prisma.invoiceGetPayload<{ select: typeof select }>;
type Page = { userId: string; page: number; limit: number; status?: Prisma.invoiceWhereInput['status']; invoiceId?: string };
const open = (bill: Bill) => bill.amount > 0 && (bill.status === 'PENDING' || bill.status === 'OVERDUE');

// Read all holds for displayed bills in a bounded number of queries.
// These are hints for the UI. Actual writes repeat the checks under lock.
async function reservations(tx: Prisma.TransactionClient, ids: string[]) {
  const proofs = new Set<string>(), checkouts = new Map<string, string | null>();
  if (!ids.length) return { proofs, checkouts };
  const now = new Date();
  const invoiceId = { in: ids };
  const [manual, collector, qr, attempts] = await Promise.all([
    tx.manualPayment.findMany({ where: { invoiceId, status: 'PENDING' }, select: { invoiceId: true } }),
    tx.paymentProof.findMany({ where: { invoiceId, status: 'pending' }, select: { invoiceId: true } }),
    tx.qrisPending.findMany({ where: { invoiceId, ...openQrWhere(now) }, select: { invoiceId: true, status: true, orderId: true } }),
    tx.paymentAttempt.findMany({ where: { invoiceId, ...openAttemptWhere(now) },
      select: { invoiceId: true, paymentUrl: true, status: true } }),
  ]);
  for (const row of [...manual, ...collector]) proofs.add(row.invoiceId);
  for (const row of attempts) {
    checkouts.set(row.invoiceId, row.status === 'PENDING' && !checkouts.has(row.invoiceId) ? row.paymentUrl : null);
  }
  for (const row of qr) {
    if (row.invoiceId) checkouts.set(row.invoiceId, row.status === 'pending' && !checkouts.has(row.invoiceId)
      ? '/pay/qris/' + encodeURIComponent(row.orderId) : null);
  }
  return { proofs, checkouts };
}

export async function customerInvoicePage(tx: Prisma.TransactionClient, input: Page) {
  const { userId, page, limit, status, invoiceId } = input;
  const where = { userId, status, id: invoiceId };
  // Keep a stale proof as a hold against duplicate settlement, but never
  // reveal another subscriber’s transfer data after an invoice reassignment.
  const fields = { ...select, manualPayments: { ...select.manualPayments, where: { userId } } };
  // History is newest first. Its filter, page offset and size cannot hide
  // an older debt, even when several bills have exactly the same due date.
  const [rows, total, first] = await Promise.all([
    tx.invoice.findMany({ where, orderBy: [{ dueDate: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * limit, take: limit, select: fields }),
    tx.invoice.count({ where }),
    tx.invoice.findFirst({
      where: { userId, status: { in: ['PENDING', 'OVERDUE'] }, amount: { gt: 0 } },
      orderBy: [{ dueDate: 'asc' }, { id: 'asc' }], select: fields,
    }),
  ]);
  const ids = new Set(rows.filter(open).map(row => row.id));
  if (first) ids.add(first.id);
  const { proofs, checkouts } = await reservations(tx, [...ids]);
  const hasGateway = ids.size > 0 && (await customerGateways(tx)).length > 0;
  const present = (inv: Bill) => {
    const paymentSource = invoicePaymentSource(inv);
    const manual = !paymentSource || paymentSource === 'manual' ? inv.manualPayments[0] : null;
    const reviewing = open(inv) && proofs.has(inv.id);
    const reserved = checkouts.has(inv.id);
    const resume = checkouts.get(inv.id);
    const canPayOnline = open(inv) && !reviewing && (reserved ? !!resume : hasGateway) && canOpenGatewayCheckout(inv, inv.user);
    let canSubmitProof = open(inv) && !reviewing && !reserved;
    if (canSubmitProof) {
      try { classifyInvoice(inv); } catch (error) {
        if (!(error instanceof SettlementConflict)) throw error;
        canSubmitProof = false;
      }
    }
    // Older app versions locate a newly issued package invoice by its
    // internal receipt URL. Never expose a stale external checkout here.
    const packageLink = canSubmitProof && inv.invoiceType === 'ADDON' && inv.paymentToken &&
      inv.paymentLink?.endsWith('/pay/' + inv.paymentToken) ? inv.paymentLink : null;
    return {
      id: inv.id, invoiceNumber: inv.invoiceNumber, amount: inv.amount, status: inv.status,
      dueDate: inv.dueDate, paidAt: inv.paidAt, createdAt: inv.createdAt,
      paymentToken: canPayOnline ? inv.paymentToken : null,
      paymentLink: canPayOnline ? resume ?? inv.paymentLink : packageLink,
      invoiceType: inv.invoiceType, profileName: issuedPackageName(inv), paymentSource,
      manualPaymentStatus: reviewing ? 'pending' : manual?.status.toLowerCase() ?? null,
      manualPaymentBank: manual?.bankName ?? null, payments: inv.payments,
      transferPending: reviewing, canSubmitProof, canPayOnline,
    };
  };
  return {
    invoices: rows.map(present), oldestOpenInvoice: first ? present(first) : null,
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  };
}
