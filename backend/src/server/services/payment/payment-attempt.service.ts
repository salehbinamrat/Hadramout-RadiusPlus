import type { Prisma } from '@prisma/client'
import 'server-only'
import { prisma } from '@/server/db/client'

// The create route uses reserveInvoicePayment before contacting the gateway.
export async function settlePaymentAttempt(params: {
  orderId: string
  gatewayAmount?: number
  transactionId?: string
  paidAt?: Date
}, db: Pick<Prisma.TransactionClient, "paymentAttempt"> = prisma): Promise<{ settled: boolean; reason: string; attempt?: any }> {
  const { orderId, gatewayAmount, transactionId, paidAt } = params

  // First, find the attempt to validate amount
  const attempt = await db.paymentAttempt.findUnique({
    where: { orderId },
  })

  if (!attempt) {
    return { settled: false, reason: 'not_found' }
  }

  // Amount validation — if gateway provides amount, it must match
  if (gatewayAmount !== undefined && Number.isFinite(gatewayAmount) && gatewayAmount !== attempt.amount) {
    // Flag mismatch but don't settle
    await db.paymentAttempt.updateMany({
      where: { id: attempt.id, status:{in:['PENDING','PROCESSING','CREATED']} },
      data: {
        gatewayAmount,
        mismatchFlagged: true,
        status: 'FAILED',
        errorMessage: `Amount mismatch: expected ${attempt.amount}, got ${gatewayAmount}`,
      },
    })
    console.error(
      `[PaymentAttempt] AMOUNT_MISMATCH for ${orderId}: expected ${attempt.amount}, got ${gatewayAmount}`
    )
    return { settled: false, reason: 'amount_mismatch', attempt }
  }

  // Atomic idempotency guard — only one webhook will get count > 0
  const result = await db.paymentAttempt.updateMany({
    where: {
      orderId,
      status: { in: ['CREATED', 'PROCESSING', 'PENDING'] }, // Not yet settled
    },
    data: {
      status: 'PAID',
      gatewayAmount: gatewayAmount ?? attempt.amount,
      transactionId: transactionId || attempt.transactionId,
      paidAt: paidAt || new Date(),
    },
  })

  if (result.count === 0) {
    // Already PAID/FAILED/EXPIRED/CANCELLED — duplicate webhook
    const current=await db.paymentAttempt.findUnique({where:{orderId},select:{status:true}});
    return { settled: false, reason: current?.status==='PAID' ? 'already_paid' : 'closed' }
  }

  const updated = await db.paymentAttempt.findUnique({ where: { orderId } })
  return { settled: true, reason: 'settled', attempt: updated }
}

/**
 * Mark a payment attempt as FAILED.
 */
export async function failPaymentAttempt(orderId: string, errorMessage: string): Promise<void> {
  await prisma.paymentAttempt.updateMany({
    where: { orderId, status: { in: ['CREATED', 'PROCESSING', 'PENDING'] } },
    data: { status: 'FAILED', errorMessage },
  })
}

/**
 * Mark expired payment attempts (older than 24 hours) as EXPIRED.
 * Called periodically to clean up stale attempts.
 */
export async function expireStalePaymentAttempts(): Promise<number> {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000) // 24 hours ago
  const result = await prisma.paymentAttempt.updateMany({
    where: {
      status: { in: ['CREATED', 'PROCESSING', 'PENDING'] },
      createdAt: { lt: cutoff },
    },
    data: { status: 'EXPIRED' },
  })
  return result.count
}

/**
 * Find the active payment attempt for an invoice, if any.
 */
export async function getActiveAttemptForInvoice(invoiceId: string) {
  return prisma.paymentAttempt.findFirst({
    where: {
      invoiceId,
      status: { in: ['CREATED', 'PROCESSING', 'PENDING'] },
    },
    orderBy: { createdAt: 'desc' },
  })
}
