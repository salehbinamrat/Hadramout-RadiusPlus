import type { Prisma } from '@prisma/client';

/** The caller must win the conditional invoice transition first. A missing
 * ledger category is a setup error. All writes roll back together. */
export async function bookInvoiceReceipt(tx: Prisma.TransactionClient,
    invoice:{id:string; invoiceNumber:string; amount:number},method:string,paidAt:Date,createdBy?:string) {
  const data={amount:invoice.amount,method,paidAt,status:'completed'};
  const reference='INV-'+invoice.invoiceNumber;
  if(!Number.isSafeInteger(invoice.amount)||invoice.amount<0||invoice.amount>2147483647)
    throw Error('INVALID_RECEIPT_AMOUNT');
  // A replay may verify the original receipt but cannot change its method, date or amount.
  const payment=await tx.payment.findUnique({where:{invoiceId:invoice.id}});
  if(payment){
    if(payment.amount!==invoice.amount)throw Error('INVOICE_PAYMENT_CONFLICT');
    if(payment.status==='pending'){
      const result=await tx.payment.updateMany({where:{id:payment.id,status:'pending',amount:invoice.amount},data});
      if(result.count!==1)throw Error('INVOICE_PAYMENT_CONFLICT');
    } else if(payment.status!=='completed'||payment.method!==method)throw Error('INVOICE_PAYMENT_CONFLICT');
  } else {
    await tx.payment.create({data:{...data,id:crypto.randomUUID(),invoiceId:invoice.id}});
  }
  const entries=await tx.transaction.findMany({where:{reference:{in:[reference,invoice.invoiceNumber]}},select:{amount:true,type:true},take:2});
  if(entries.length>1)throw Error('INVOICE_LEDGER_CONFLICT');
  const previous=entries[0];
  if (previous) {
    if (Number(previous.amount)!==invoice.amount || previous.type!=='INCOME') throw Error('INVOICE_LEDGER_CONFLICT');
    return;
  }
  if(payment?.status==='completed')throw Error('INVOICE_LEDGER_MISSING');
  await tx.transaction.create({data:{
    id:crypto.randomUUID(),categoryId:'cat-income-pppoe',type:'INCOME',amount:invoice.amount,
    description:'سداد فاتورة '+invoice.invoiceNumber,date:paidAt,reference,createdBy,
  }});
}
