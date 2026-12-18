import type { PrismaClient } from '@prisma/client';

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
