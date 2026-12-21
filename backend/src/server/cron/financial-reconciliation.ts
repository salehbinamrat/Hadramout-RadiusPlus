/**
 * Financial Reconciliation Service
 *
 * Daily reconciliation that verifies:
 * 1. Invoice-payment consistency (PAID invoices have payments, amounts match)
 * 2. Duplicate payment detection
 * 3. Orphaned payments (payments without PAID invoice)
 * 4. Negative balance detection
 * 5. Collector payments missing from Riwayat Transaksi — written in (backfill)
 *
 * Note: The transaction model does not have a userId field, so we cannot
 * directly reconcile user.balance against sum(transactions). Instead, we
 * focus on invoice-payment integrity, which is the most critical financial
 * consistency check. Balance reconciliation would require adding userId
 * to the transaction model (deferred — schema change).
 */
import 'server-only';
import { prisma } from '@/server/db/client';
import { isReconciledReversal } from '@/server/finance/invoice-reversal';
import { nowWIB } from '@/lib/timezone';
import { backfillCollectorLedger } from '@/server/services/billing/collector-ledger-backfill.service';
import { remindRegulatoryDeadline } from '@/server/services/billing/regulatory-report.service';
import { linkTransactionCustomers } from '@/server/services/billing/transaction-customer.service';

export interface ReconciliationIssue {
  type: 'paid_without_payment' | 'amount_mismatch' | 'orphan_payment' | 'duplicate_payment' | 'negative_balance' | 'ledger_backfilled';
  entityId: string;
  entityLabel: string;
  details: string;
  severity: 'critical' | 'warning';
}

export interface ReconciliationResult {
  success: boolean;
  runAt: Date;
  totalInvoices: number;
  paidInvoices: number;
  totalPayments: number;
  issues: ReconciliationIssue[];
  issueCount: number;
  ledgerBackfilled: number;
  durationMs: number;
}

export async function runFinancialReconciliation(): Promise<ReconciliationResult> {
  const startedAt = nowWIB();
  const issues: ReconciliationIssue[] = [];

  await remindRegulatoryDeadline().catch(() => console.error('[Financial Reconciliation] Regulatory reminder failed'));

  // Use one consistent view. A concurrent settlement must not look like a
  // missing payment in one query and an orphan in the next. Fail the run if
  // the snapshot cannot finish, rather than returning a partial success.
  const totals = await prisma.$transaction(async tx => {
    const totalInvoices = await tx.invoice.count()
    const totalPayments = await tx.payment.count({where:{status:'completed'}})
    let paidInvoices = 0
    const size = 500
    // Keyset pagination keeps each query bounded without large offsets.
    async function pages<T extends {id:string}>(
      fetchPage:(after?:string)=>Promise<T[]>, visit:(rows:T[])=>Promise<void>
    ) {
      let after: string | undefined
      for (;;) {
        const rows = await fetchPage(after)
        if (!rows.length) break
        await visit(rows)
        if (rows.length < size) break
        after = rows[rows.length-1].id
      }
    }
    await pages(after => tx.invoice.findMany({
      where:{status:'PAID', ...(after && {id:{gt:after}})},
      orderBy:{id:'asc'},take:size,
      select:{id:true,invoiceNumber:true,amount:true,
        payments:{where:{status:'completed'},select:{amount:true}}},
    }), async rows => {
      paidInvoices += rows.length
      for (const inv of rows) {
        const base = {entityId:inv.id,entityLabel:inv.invoiceNumber,severity:'critical' as const}
        if (!inv.payments.length) {
          issues.push({...base,type:'paid_without_payment',details:'فاتورة مدفوعة دون إيصال مكتمل'})
          continue
        }
        const paid = inv.payments.reduce((sum,p)=>sum+p.amount,0)
        if (paid !== inv.amount) issues.push({...base,type:'amount_mismatch',
          details:`Invoice ${inv.invoiceNumber}: invoice amount=${inv.amount}, total payments=${paid}, diff=${inv.amount-paid}`})
      }
    })
    await pages(after => tx.payment.findMany({
      where:{status:{in:['completed','reversed']},invoice:{status:{not:'PAID'}},...(after && {id:{gt:after}})},
      select:{id:true,invoiceId:true,status:true,amount:true,
        invoice:{select:{invoiceNumber:true,status:true,amount:true,invoiceType:true}}},
      orderBy:{id:'asc'},take:size,
    }), async rows => {
      const refs = rows.filter(p=>p.status==='reversed').flatMap(p=>
        ['INV-'+p.invoice.invoiceNumber,'REV-'+p.invoice.invoiceNumber])
      const entries = refs.length ? await tx.transaction.findMany({
        where:{reference:{in:refs}},
        select:{id:true,reference:true,categoryId:true,amount:true,type:true,notes:true,createdBy:true},
      }) : []
      for (const p of rows) {
        if (isReconciledReversal(p,entries)) continue
        issues.push({type:'orphan_payment', entityId:p.id, entityLabel:p.invoice.invoiceNumber,
          details:`Payment ${p.id} for invoice ${p.invoice.invoiceNumber} but invoice status is ${p.invoice.status}`,
          severity:'warning'})
      }
    })
    // invoiceId is unique in supported schemas. Check also for legacy drift.
    const duplicates = await tx.$queryRaw<Array<{invoiceId:string; qty:bigint}>>`
      SELECT invoiceId, COUNT(*) AS qty FROM payments WHERE status='completed'
      GROUP BY invoiceId HAVING COUNT(*) > 1`
    for (const d of duplicates) issues.push({type:'duplicate_payment',entityId:d.invoiceId,entityLabel:d.invoiceId,
      details:`Invoice ${d.invoiceId} has ${d.qty} payment records (should be 1)`,severity:'critical'})
    await pages(after => tx.pppoeUser.findMany({
      where:{balance:{lt:0},...(after && {id:{gt:after}})},
      select:{id:true,username:true,balance:true},orderBy:{id:'asc'},take:size,
    }), async rows => {
      for (const u of rows) issues.push({type:'negative_balance',entityId:u.id,entityLabel:u.username,
        details:`Negative balance: ${u.balance}`,severity:'warning'})
    })
    return {totalInvoices,paidInvoices,totalPayments}
  },{isolationLevel:'RepeatableRead',timeout:120000})

  // ── Check 6: collector payments without a Riwayat Transaksi row ────────
  const ledgerBackfilled = await backfillCollectorLedger(({ invoiceNumber, amount }) => {
    issues.push({
      type: 'ledger_backfilled',
      entityId: invoiceNumber,
      entityLabel: invoiceNumber,
      details: `الفاتورة ${invoiceNumber} (${amount} ر.ي) مدفوعة عبر المحصّل ولم تكن مسجلة في سجل المعاملات — تمت إضافتها`,
      severity: 'warning',
    });
  }).catch(() => {
    // No invoice, SQL parameters or customer names in the cron error log.
    throw new Error('COLLECTOR_LEDGER_INCOMPLETE');
  });

  // Link new Riwayat Transaksi rows to their customer (installer grouping)
  await linkTransactionCustomers();

  const completedAt = nowWIB();
  const durationMs = completedAt.getTime() - startedAt.getTime();

  const result: ReconciliationResult = {
    success: true,
    runAt: startedAt,
    ...totals,
    issues,
    issueCount: issues.length,
    ledgerBackfilled,
    durationMs,
  };

  // Log summary
  console.log(`[Financial Reconciliation] Completed in ${durationMs}ms — ${issues.length} issues found`);
  if (issues.length > 0) {
    const critical = issues.filter((i) => i.severity === 'critical').length;
    const warnings = issues.filter((i) => i.severity === 'warning').length;
    console.log(`[Financial Reconciliation] ${critical} critical, ${warnings} warnings`);
  }

  return result;
}
