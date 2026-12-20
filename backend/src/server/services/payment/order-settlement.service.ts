import 'server-only'
import { prisma } from '@/server/db/client';
import { syncVoucherToRadius } from '@/server/services/radius/hotspot-sync.service';
import { sendVoucherOrderMessage } from '@/server/services/notifications/voucher-order-notify.service';
import { WhatsAppService } from '@/server/services/notifications/whatsapp.service';
import { nowWIB } from '@/lib/timezone';
import { createAgentNotificationAndPush } from '@/server/services/agent-notification.service';
import { createAdminNotification } from '@/server/services/notifications/admin-notification.service';
import { logActivity } from '@/server/services/activity-log.service';
import { handleInvoicePayment } from '@/server/services/payment/invoice-payment.service';
import crypto from 'crypto';
import { reserveFreeCodes, retryVoucherIssue } from '../voucher-issue';
import { nanoid } from 'nanoid';

/**
 * Settles any paid order by its orderId: EVC- voucher orders, TOPUP-
 * balance top-ups, INV- invoices, agent deposits (UUID), and legacy
 * invoice numbers. Shared by the gateway webhook and QRIS Mandiri so a
 * payment does the same thing whichever way it arrived.
 */
export async function settleOrder(
  orderId: string,
  status: string,
  gateway: string,
  paymentType: string,
  paidAt: Date | null,
  transactionId: string = '',
  amount?: number,
) {
  if (orderId.startsWith('EVC-')) {
    // Handle E-Voucher Order
    await handleVoucherOrder(orderId, status, gateway, paymentType, paidAt, amount);
  } else if (orderId.startsWith('TOPUP-') || orderId.startsWith('INV-')) {
    // The stored invoice type determines the effect, including wallet credit.
    await handleInvoicePayment(orderId, status, gateway, paymentType, paidAt, transactionId, amount);
  } else {
    // Check if it's an agent deposit (UUID format)
    // UUID format: xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx

    const agentDeposit = await prisma.agentDeposit.findUnique({
      where: { id: orderId }
    });


    if (agentDeposit) {
      await handleAgentDeposit(orderId, status, gateway, transactionId, paidAt, amount);
    } else {
      // Fallback to invoice payment (for legacy orders without INV- prefix)
      await handleInvoicePayment(orderId, status, gateway, paymentType, paidAt, transactionId, amount);
    }
  }
}

// ============================================
// HANDLE VOUCHER ORDER PAYMENT
// ============================================
async function handleVoucherOrder(
  orderId: string,
  status: string,
  gateway: string,
  paymentType: string,
  paidAt: Date | null,
  webhookAmount?: number
) {
  // Extract order number from orderId
  // Format bisa: EVC-20251028-0001 atau EVC-20251028-0001-timestamp
  let orderNumber = orderId;

  // Jika ada timestamp, ambil 3 bagian pertama
  const parts = orderId.split('-');
  if (parts.length > 3) {
    orderNumber = parts.slice(0, 3).join('-'); // EVC-20251028-0001
  }

  if (status !== 'settlement' && status !== 'capture') return;
  const order = await prisma.voucherOrder.findUnique({
    where: { orderNumber }, include: { profile: true },
  });
  if (!order) throw new Error('ORDER_NOT_FOUND');
  if (webhookAmount !== undefined && webhookAmount !== order.totalAmount) throw new Error('AMOUNT_MISMATCH');
  const unit = order.snapshotSellingPrice ?? order.totalAmount / order.quantity;
  if (!Number.isSafeInteger(unit) || unit < 0 || order.quantity < 1 || unit * order.quantity !== order.totalAmount) {
    throw new Error('INVALID_ORDER_PRICE');
  }

  // One commit for payment, issuance, FreeRADIUS and ledger. Any exception leaves the callback retryable.
  const vouchers = await retryVoucherIssue(() => prisma.$transaction(async tx => {
    const claimed = await tx.voucherOrder.updateMany({
      where: { id: order.id, status: 'PENDING', totalAmount: order.totalAmount, updatedAt: order.updatedAt },
      data: { status: 'PAID', paidAt: paidAt || new Date() },
    });
    if (!claimed.count) {
      const latest = await tx.voucherOrder.findUnique({ where: { id: order.id }, select: { status: true } });
      if (latest?.status === 'PAID') return null;
      throw new Error('ORDER_STATE_CHANGED');
    }
    const issued = await tx.hotspotVoucher.findMany({
      where: { orderId: order.id }, select: { id: true, code: true }, take: order.quantity + 1,
    });
    if (issued.length > order.quantity) throw new Error('ORDER_QUANTITY_CONFLICT');
    const choices = new Map<string, string>();
    const group = 'hotspot-' + order.profile.name.toLowerCase().replace(/[^a-z0-9]/g, '') + '-';
    await reserveFreeCodes(tx, choices, order.quantity - issued.length, group, () => generateVoucherCode(8));
    for (const code of choices.values()) {
      const voucher = await tx.hotspotVoucher.create({
        data: {
          id: crypto.randomUUID(), code, batchCode: order.orderNumber,
          profileId: order.profileId, orderId: order.id, status: 'WAITING',
          snapshotSellingPrice: unit, snapshotCostPrice: order.snapshotCostPrice,
          snapshotResellerFee: order.snapshotResellerFee,
        },
        select: { id: true, code: true },
      });
      issued.push(voucher);
    }
    for (const voucher of issued) await syncVoucherToRadius(voucher.id, undefined, undefined, undefined, tx);
    const existing = await tx.transaction.findFirst({ where: { reference: order.orderNumber }, select: { id: true } });
    if (!existing) await tx.transaction.create({ data: {
      id: nanoid(), categoryId: 'cat-income-hotspot', type: 'INCOME', amount: order.totalAmount,
      description: 'شراء كروت ' + order.profile.name + ' × ' + order.quantity,
      date: paidAt || new Date(), reference: order.orderNumber,
    } });
    return issued;
  }, { timeout: 30000 }));
  if (!vouchers) return;
  try {
    const { NotificationService } = await import('@/server/services/notifications/dispatcher.service');
    await NotificationService.notifyPaymentReceived({ amount: order.totalAmount, customerName: order.customerName, gateway });
  } catch { console.warn('[Payment] تعذر إرسال إشعار الإدارة'); }
  try {
    await sendVoucherOrderMessage('purchase', order, vouchers.map(v => v.code));
  } catch { console.warn('[Payment] تعذر تسليم إشعار الكروت بعد إتمام البيع'); }
}

// Generate random voucher code
function generateVoucherCode(length: number = 8): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < length; i++) {
    code += chars.charAt(crypto.randomInt(chars.length));
  }
  return code;
}

// ============================================
// HANDLE AGENT DEPOSIT PAYMENT
// ============================================
async function handleAgentDeposit(
  depositId: string,
  status: string,
  gateway: string,
  transactionId: string,
  paidAt: Date | null,
  webhookAmount?: number
) {

  const deposit = await prisma.agentDeposit.findUnique({
    where: { id: depositId },
    include: { agent: true }
  });

  if (!deposit) {
    console.error(`[Agent Deposit] Deposit not found: ${depositId}`);
    throw new Error(`Agent deposit not found: ${depositId}`);
  }


  // Only process if current status is PENDING
  if (deposit.status !== 'PENDING') {
    return;
  }

  // Map webhook status to deposit status
  let depositStatus: 'PENDING' | 'PAID' | 'FAILED' = 'PENDING';

  if (status === 'settlement' || status === 'capture') {
    depositStatus = 'PAID';
  } else if (['expire', 'cancel', 'deny', 'failed'].includes(status)) {
    depositStatus = 'FAILED';
  }

  // ─── ATOMIC: deposit status + balance increment in one transaction ─────────
  // Use updateMany with status condition for idempotency — only one concurrent
  // webhook will get count > 0 and proceed to increment the balance.
  let updatedBalance: number | null = null;
  if (depositStatus === 'PAID') {
    // ─── AMOUNT VALIDATION ────────────────────────────────────────────────────
    if (typeof webhookAmount === 'number' && Number.isFinite(webhookAmount) && webhookAmount !== deposit.amount) {
      console.error(
        `[Agent Deposit] AMOUNT_MISMATCH for ${depositId}: expected ${deposit.amount}, got ${webhookAmount}`
      );
      throw new Error('AMOUNT_MISMATCH');
    }

    const result = await prisma.$transaction(async (tx) => {
      const markPaid = await tx.agentDeposit.updateMany({
        where: { id: deposit.id, status: 'PENDING' },
        data: {
          status: 'PAID',
          transactionId: transactionId || deposit.transactionId,
          paidAt: paidAt || new Date(),
        },
      });

      if (markPaid.count === 0) {
        return null;
      }

      const updatedAgent = await tx.agent.update({
        where: { id: deposit.agentId },
        data: {
          balance: {
            increment: deposit.amount,
          },
        },
      });

      // Book the deposit in Keuangan, atomic with the balance.
      let depositCategory = await tx.transactionCategory.findFirst({ where: { name: 'Deposit Agent' } });
      if (!depositCategory) {
        depositCategory = await tx.transactionCategory.create({
          data: { id: nanoid(), name: 'Deposit Agent', type: 'INCOME', description: 'إيداع رصيد للوكيل' },
        });
      }
      await tx.transaction.create({
        data: {
          id: nanoid(),
          categoryId: depositCategory.id,
          amount: deposit.amount,
          type: 'INCOME',
          description: `Deposit agent ${deposit.agent.name}`,
          reference: `AGENT-DEPOSIT-${deposit.id}`,
          notes: `Agent: ${deposit.agent.name}, Method: ${gateway}`,
          createdAt: new Date(),
          createdBy: 'system',
        },
      });

      return updatedAgent.balance;
    });

    if (result === null) {
      return; // Already processed by a concurrent webhook
    }
    updatedBalance = result;
  } else {
    // Non-PAID status: just update deposit status
    await prisma.agentDeposit.updateMany({
      where: { id: deposit.id, status: 'PENDING' },
      data: {
        status: depositStatus,
        transactionId: transactionId || deposit.transactionId,
        paidAt: null,
      },
    });
  }

  // If payment successful, send notifications
  if (depositStatus === 'PAID' && updatedBalance !== null) {
    await createAgentNotificationAndPush(deposit.agentId, {
      type: 'deposit_success',
      title: 'تم الإيداع بنجاح',
      message: `تم إيداع مبلغ ${deposit.amount.toLocaleString('en-US')} ر.ي بنجاح. الرصيد الجديد: ${updatedBalance.toLocaleString('en-US')} ر.ي`,
    }).catch((e) => console.error('[Agent Deposit] Agent push error:', e));

    await createAdminNotification({
      data: {
        id: nanoid(),
        type: 'agent_deposit',
        title: 'Agent Deposit',
        message: `${deposit.agent.name} deposit ${deposit.amount.toLocaleString('en-US')} via ${gateway}`,
        link: '/admin/hotspot/agent',
        createdAt: nowWIB(),
      },
    }).catch((e) => console.error('[Agent Deposit] Admin notification error:', e));

    // Log activity
    try {
      await logActivity({
        username: deposit.agent.name,
        userRole: 'AGENT',
        action: 'AGENT_DEPOSIT',
        description: `Agent ${deposit.agent.name} deposited ${deposit.amount.toLocaleString('en-US')} via ${gateway}`,
        module: 'agent',
        status: 'success',
        metadata: {
          agentId: deposit.agentId,
          depositId: deposit.id,
          amount: deposit.amount,
          paymentGateway: gateway,
          transactionId,
          newBalance: updatedBalance,
        },
      });
    } catch (logError) {
      console.error('[Agent Deposit] Activity log error:');
    }

    // ============================================
    // SEND WHATSAPP NOTIFICATION TO AGENT
    // ============================================
    if (deposit.agent.phone) {
      try {
        const company = await prisma.company.findFirst();
        const message = `مرحباً ${deposit.agent.name}،\n\nتم شحن رصيد الوكيل بنجاح!\n\nالمبلغ: ${deposit.amount.toLocaleString('en-US')} ر.ي\nالرصيد الجديد: ${updatedBalance.toLocaleString('en-US')} ر.ي\nبوابة الدفع: ${gateway}\n\nشكراً لتعاملكم معنا!\n${company?.name || 'حضرموت راديوس'}`;

        await WhatsAppService.sendMessage({
          phone: deposit.agent.phone,
          message: message
        });
      } catch (waError) {
        console.error('[Agent Deposit] WhatsApp error:');
      }
    }

    // ============================================
    // SEND EMAIL NOTIFICATION TO AGENT
    // ============================================
    if (deposit.agent.email) {
      try {
        const emailSettings = await prisma.emailSettings.findFirst();
        if (emailSettings?.enabled) {
          const company = await prisma.company.findFirst();

          const nodemailer = require('nodemailer');
          const transporter = nodemailer.createTransport({
            host: emailSettings.smtpHost,
            port: emailSettings.smtpPort,
            secure: emailSettings.smtpSecure,
            auth: { user: emailSettings.smtpUser, pass: emailSettings.smtpPassword },
          });

          const htmlBody = `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
              <h2 style="color: #16a34a;">تم شحن الرصيد بنجاح!</h2>
              <p>مرحبًا <strong>${deposit.agent.name}</strong>،</p>
              <p>تمت معالجة شحن رصيد الوكيل بنجاح.</p>
              <table style="width: 100%; border-collapse: collapse; margin: 20px 0;">
                <tr>
                  <td style="padding: 10px; border: 1px solid #ddd;"><strong>مبلغ الشحن</strong></td>
                  <td style="padding: 10px; border: 1px solid #ddd;">${deposit.amount.toLocaleString('en-US')} ر.ي</td>
                </tr>
                <tr>
                  <td style="padding: 10px; border: 1px solid #ddd;"><strong>الرصيد الجديد</strong></td>
                  <td style="padding: 10px; border: 1px solid #ddd;">${updatedBalance.toLocaleString('en-US')} ر.ي</td>
                </tr>
                <tr>
                  <td style="padding: 10px; border: 1px solid #ddd;"><strong>طريقة الدفع</strong></td>
                  <td style="padding: 10px; border: 1px solid #ddd;">${gateway.toUpperCase()}</td>
                </tr>
              </table>
              <p>شكرًا لاستخدامكم خدماتنا.</p>
              <p style="color: #666; font-size: 12px;">مع التحية،<br/>${company?.name || 'ISP'}</p>
            </div>
          `;

          await transporter.sendMail({
            from: `"${emailSettings.fromName}" <${emailSettings.fromEmail}>`,
            to: deposit.agent.email,
            subject: `تم شحن رصيد الوكيل بنجاح - ${deposit.amount.toLocaleString('en-US')} ر.ي`,
            html: htmlBody,
          });

          await prisma.emailHistory.create({
            data: {
              id: nanoid(),
              toEmail: deposit.agent.email,
              toName: deposit.agent.name,
              subject: `تم شحن رصيد الوكيل بنجاح - ${deposit.amount.toLocaleString('en-US')} ر.ي`,
              body: htmlBody,
              status: 'sent',
            },
          });
        }
      } catch (emailError) {
        console.error('[Agent Deposit] Email error:');
      }
    }
  } else if (depositStatus === 'FAILED') {
  }
}
