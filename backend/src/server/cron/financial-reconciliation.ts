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
import { recordInvoiceIncome, invoiceReference } from '@/server/services/billing/invoice-income.service';
import { remindRegulatoryDeadline } from '@/server/services/billing/regulatory-report.service';
import { linkTransactionCustomers } from '@/server/services/billing/transaction-customer.service';
import { hasFlag, setFlag } from '@/server/services/app-flag.service';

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

  await remindRegulatoryDeadline().catch((e) => console.error('[Financial Reconciliation] Regulatory reminder failed:', e));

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
  const ledgerBackfilled = await backfillCollectorLedger(issues);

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
    for (const issue of issues.slice(0, 10)) {
      console.log(`  [${issue.severity.toUpperCase()}] ${issue.type}: ${issue.details}`);
    }
    if (issues.length > 10) {
      console.log(`  ... and ${issues.length - 10} more issues`);
    }
  }

  return result;
}

/**
 * Collector mark-paid did not write the ledger before; add the missing rows,
 * dated when the collector took the money. Only invoices settled by a
 * collector (paidById set) — balance auto-renewals have their own row under a
 * different reference and must not be counted twice.
 *
 * This is a one-time catch-up. Since then mark-paid writes the row itself, so
 * running it every day would only put back a row an admin deleted on purpose.
 * It goes through every collector-paid invoice in pages (oldest first, so no
 * gap is skipped), and records a marker once it has seen them all.
 */
const LEDGER_BACKFILL_FLAG = 'collector_ledger_backfill_done';
const LEDGER_BACKFILL_PAGE = 1000;

async function backfillCollectorLedger(issues: ReconciliationIssue[]): Promise<number> {
  if (await hasFlag(LEDGER_BACKFILL_FLAG)) return 0;

  let ledgerBackfilled = 0;
  for (let skip = 0; ; skip += LEDGER_BACKFILL_PAGE) {
    const collectorPaid = await prisma.invoice.findMany({
      where: {
        status: 'PAID',
        paidById: { not: null },
        paymentMethod: { not: 'discount' },
      },
      select: {
        invoiceNumber: true,
        userId: true,
        amount: true,
        paidAt: true,
        paidById: true,
        paymentMethod: true,
        customerName: true,
        customerUsername: true,
        user: { select: { name: true, profile: { select: { name: true } } } },
      },
      orderBy: [{ paidAt: 'asc' }, { id: 'asc' }],
      skip,
      take: LEDGER_BACKFILL_PAGE,
    });
    if (collectorPaid.length === 0) break;

    const refs = collectorPaid.flatMap((i) => [invoiceReference(i.invoiceNumber), i.invoiceNumber]);
    const existing = await prisma.transaction.findMany({
      where: { reference: { in: refs } },
      select: { reference: true },
    });
    const have = new Set(existing.map((t) => t.reference));
    const collectorIds = [...new Set(collectorPaid.map((i) => i.paidById!))];
    const collectors = await prisma.adminUser.findMany({ where: { id: { in: collectorIds } }, select: { id: true, name: true } });
    const nameOf = new Map(collectors.map((c) => [c.id, c.name]));

    for (const inv of collectorPaid) {
      if (have.has(invoiceReference(inv.invoiceNumber)) || have.has(inv.invoiceNumber)) continue;
      try {
        const method = !inv.paymentMethod || inv.paymentMethod === 'cash' ? 'نقدًا' : inv.paymentMethod;
        const added = await recordInvoiceIncome(prisma, {
          invoiceNumber: inv.invoiceNumber,
          userId: inv.userId,
          amount: inv.amount,
          customerName: inv.user?.name || inv.customerName || inv.customerUsername || 'مشترك',
          profileName: inv.user?.profile?.name,
          notes: `تم السداد (${method}) عبر المحصّل ${nameOf.get(inv.paidById!) || inv.paidById} (أُعيد تسجيله بواسطة المطابقة المالية)`,
          date: inv.paidAt ?? undefined,
          createdBy: inv.paidById,
        });
        if (added) {
          ledgerBackfilled++;
          issues.push({
            type: 'ledger_backfilled',
            entityId: inv.invoiceNumber,
            entityLabel: inv.invoiceNumber,
            details: `الفاتورة ${inv.invoiceNumber} (${inv.amount} ر.ي) مدفوعة عبر المحصّل ولم تكن مسجلة في سجل المعاملات — تمت إضافتها`,
            severity: 'warning',
          });
        }
      } catch (e) {
        console.error(`[Financial Reconciliation] Ledger backfill failed for ${inv.invoiceNumber}:`, e);
      }
    }
    if (collectorPaid.length < LEDGER_BACKFILL_PAGE) break;
  }

  await setFlag(LEDGER_BACKFILL_FLAG, new Date().toISOString());
  return ledgerBackfilled;
}
