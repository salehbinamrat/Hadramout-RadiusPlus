import type { Prisma, PrismaClient } from '@prisma/client';

// Both the paged customer view and the locked checkout checks must apply
// identical time windows, including QR receipts awaiting posting.
export function openQrWhere(now: Date): Prisma.qrisPendingWhereInput {
  return { OR: [{ status: 'received' }, { status: 'pending', expiresAt: { gt: now } }] };
}

export function openAttemptWhere(now: Date): Prisma.paymentAttemptWhereInput {
  return {
    status: { in: ['CREATED', 'PENDING', 'PROCESSING'] },
    createdAt: { gt: new Date(now.getTime() - 86400000) },
  };
}

async function hasOpenQr(tx: Prisma.TransactionClient, invoiceId: string) {
  return !!await tx.qrisPending.findFirst({
    where: { invoiceId, ...openQrWhere(new Date()) },
    select: { id: true },
  });
}

/** Call after acquiring the invoice lock. An unposted QR receipt must not
 * re-open for cash collection simply because the QR itself has expired. */
export async function hasOpenGatewayPayment(tx: Prisma.TransactionClient, invoiceId: string) {
  return !!await tx.paymentAttempt.findFirst({
    where: { invoiceId, ...openAttemptWhere(new Date()) }, select: { id: true },
  }) || await hasOpenQr(tx, invoiceId);
}

export async function hasPendingProof(tx: Prisma.TransactionClient, invoiceId: string) {
  return !!await tx.paymentProof.findFirst({ where: { invoiceId, status: 'pending' }, select: { id: true } })
    || !!await tx.manualPayment.findFirst({ where: { invoiceId, status: 'PENDING' }, select: { id: true } });
}

type Input={invoiceId:string;orderId:string;gateway:string;amount:number;paymentToken:string};

/** Serialize only the local reservation. Never hold a row lock during an HTTP call. */
export async function reserveInvoicePayment(db:PrismaClient, input:Input) {
  return db.$transaction(async tx=>{
    const invoiceId = input.invoiceId;
    const [invoice]=await tx.$queryRaw<Array<{amount:number;status:string;paymentToken:string|null}>>`
      SELECT amount,status,paymentToken FROM invoices WHERE id=${invoiceId} FOR UPDATE`;
    if (!invoice || !['PENDING','OVERDUE'].includes(invoice.status) ||
        !input.paymentToken || invoice.paymentToken!==input.paymentToken || Number(invoice.amount)!==input.amount)
      return {state:'conflict'} as const;
    if (await hasPendingProof(tx, invoiceId) || await hasOpenQr(tx, invoiceId)) {
      return {state:'conflict'} as const;
    }
    const active=await tx.paymentAttempt.findFirst({where:{invoiceId,status:{in:['CREATED','PROCESSING','PENDING']}},
      orderBy:{createdAt:'desc'},select:{gateway:true,amount:true,paymentUrl:true,orderId:true,id:true,status:true,createdAt:true}});
    if (active) {
      if (Date.now()-active.createdAt.getTime() < 86400000) {
        if (active.gateway===input.gateway && active.amount===input.amount && active.paymentUrl)
          return {state:'resume',id:active.id,orderId:active.orderId,paymentUrl:active.paymentUrl} as const;
        return {state:'conflict'} as const;
      }
      await tx.paymentAttempt.updateMany({where:{invoiceId,status:{in:['CREATED','PROCESSING','PENDING']},
        createdAt:{lte:active.createdAt}},data:{status:'EXPIRED',expiredAt:new Date()}});
    }
    const record=await tx.paymentAttempt.create({data:{invoiceId,orderId:input.orderId,
      gateway:input.gateway,amount:input.amount,status:'CREATED'},select:{id:true}});
    return {state:'reserved',id:record.id} as const;
  });
}

/** A provider may confirm payment before it returns the checkout URL.
 * Only expose that URL while the original invoice and attempt remain open. */
export async function saveGatewayLink(
  db: PrismaClient, invoiceId: string, orderId: string, gateway: string, paymentUrl: string,
) {
  return db.$transaction(async tx => {
    const [invoice] = await tx.$queryRaw<Array<{status: string}>>`
      SELECT status FROM invoices WHERE id = ${invoiceId} FOR UPDATE`;
    if (!invoice || !['PENDING', 'OVERDUE'].includes(invoice.status)) return null;
    if (gateway === 'qris_own') {
      const qr = await tx.qrisPending.findUnique({ where: { orderId } });
      if (qr?.invoiceId !== invoiceId || qr.status !== 'pending' || qr.expiresAt <= new Date()) return null;
    } else {
      const ready = await tx.paymentAttempt.updateMany({
        where: { invoiceId, gateway, orderId, status: 'CREATED' }, data: { status: 'PENDING', paymentUrl },
      });
      if (!ready.count) return null;
    }
    return tx.invoice.update({ where: { id: invoiceId }, data: { paymentLink: paymentUrl } });
  });
}
