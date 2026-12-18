import { bookInvoiceReceipt } from '@/server/finance/invoice-receipt';
import 'server-only'
import { prisma } from '@/server/db/client';
import { sendPaymentSuccess } from '@/server/services/notifications/whatsapp-templates.service';
import { nowWIB, getCurrentTimezone } from '@/lib/timezone';
import { logActivity } from '@/server/services/activity-log.service';
import { disconnectPPPoEUser } from '@/server/services/radius/coa-handler.service';
import { managePppSecret, shouldManagePppSecretForSuspend, kickPppoeSession } from '@/server/services/mikrotik/ppp-secret.service';
import { settlePaymentAttempt } from '@/server/services/payment/payment-attempt.service';
import crypto from 'crypto';
import { nanoid } from 'nanoid';
import { expiryForInvoicePayment } from '@/server/services/billing/first-period';

/**
 * Settles a PPPoE invoice paid through any channel: marks it PAID, records
 * the payment, extends the subscription, books the income in Keuangan,
 * lifts isolation in RADIUS/MikroTik with a CoA kick, credits referral
 * bonuses and notifies admin and customer. Shared by the gateway webhook
 * and QRIS Mandiri so both settle an invoice the same way.
 */
// ============================================
// HANDLE INVOICE PAYMENT (PPPOE)
// ============================================
export async function handleInvoicePayment(
  orderId: string,
  status: string,
  gateway: string,
  paymentType: string,
  paidAt: Date | null,
  transactionId: string = '',
  webhookAmount?: number
) {
  // Order ID formats:
  // 1. From /api/payment/create:        INV-${invoiceNumber}-${timestamp}-${hex}
  // 2. From /api/.../regenerate-payment: ${invoiceNumber}-${timestamp}
  // Strategy: strip trailing timestamp and hex segments, keep the invoice number.
  let invoiceNumber = orderId;

  // Strip trailing hex segment (8-char hex from randomBytes)
  const hexMatch = orderId.match(/-([a-f0-9]{8})$/);
  if (hexMatch) {
    invoiceNumber = orderId.substring(0, orderId.length - hexMatch[0].length);
  }

  // Strip trailing timestamp (≥10 digit number)
  const lastHyphenIdx = invoiceNumber.lastIndexOf('-');
  const potentialTs = lastHyphenIdx >= 0 ? invoiceNumber.substring(lastHyphenIdx + 1) : '';
  if (potentialTs && /^\d{10,}$/.test(potentialTs)) {
    invoiceNumber = invoiceNumber.substring(0, lastHyphenIdx);
  }

  let invoice = await prisma.invoice.findFirst({
    where: { invoiceNumber },
    include: {
      user: {
        include: {
          profile: true,
          area: { select: { name: true } },
          router: { select: { id: true, authMode: true } }
        }
      }
    }
  });

  // Fallback: legacy format INV-INV-{number}-{ts} → extracted as INV-{number}, try without leading INV-
  if (!invoice && invoiceNumber.startsWith('INV-INV-')) {
    const trimmed = invoiceNumber.substring(4); // Remove leading 'INV-'
    invoice = await prisma.invoice.findFirst({
      where: { invoiceNumber: trimmed },
      include: { user: { include: { profile: true, area: { select: { name: true } }, router: { select: { id: true, authMode: true } } } } }
    });
  }

  if (!invoice) {
    console.error('Invoice not found for order:');
    // Gracefully ignore unknown payments (e.g., fixed-payment-code) to avoid retries
    return;
  }


  if (status === 'settlement' || status === 'capture') {
    if (typeof webhookAmount === 'number' && Number.isFinite(webhookAmount) && webhookAmount !== invoice.amount) {
      console.error(
        `[Webhook] AMOUNT_MISMATCH for ${invoice.invoiceNumber}: expected ${invoice.amount}, got ${webhookAmount}`
      );
      // Flag mismatch in payment attempt if exists
      try {
        const attempt = await prisma.paymentAttempt.findFirst({ where: { orderId } });
        if (attempt) {
          await prisma.paymentAttempt.updateMany({
            where: { id: attempt.id, status: {in:['PENDING','PROCESSING','CREATED']} },
            data: { mismatchFlagged: true, gatewayAmount: webhookAmount, status: 'FAILED', errorMessage: `Amount mismatch: expected ${invoice.amount}, got ${webhookAmount}` },
          });
        }
      } catch { /* best-effort */ }
      throw new Error('AMOUNT_MISMATCH');
    }

    // ─── ATOMIC TRANSACTION: invoice mark-paid + payment record + user update ─
    // All critical state transitions are wrapped in a single Prisma transaction
    // so they either all succeed or all roll back. Notifications and external
    // service calls remain outside the transaction (best-effort).
    const txResult = await prisma.$transaction(async (tx) => {
      // Claim the payment attempt and its invoice in the same transaction.
      const attemptResult = await settlePaymentAttempt({
        orderId,
        gatewayAmount: webhookAmount,
        transactionId,
        paidAt: paidAt || undefined,
      }, tx);
  
      if (!attemptResult.settled) {
        if (attemptResult.reason === 'amount_mismatch') {
          throw new Error('AMOUNT_MISMATCH');
        }
        if (attemptResult.reason === 'already_paid') {
          return null; // Already processed by concurrent webhook
        }
        if (attemptResult.reason !== 'not_found') throw Error('PAYMENT_ATTEMPT_CONFLICT');
      } else if (attemptResult.attempt.invoiceId!==invoice.id || attemptResult.attempt.gateway!==gateway) {
        throw Error('PAYMENT_ATTEMPT_CONFLICT');
      }
  
      // Idempotency guard: only one concurrent webhook will get count > 0
      const markPaid = await tx.invoice.updateMany({
        where: { id: invoice.id, amount: invoice.amount, userId: invoice.userId, status: { in: ['PENDING', 'OVERDUE'] } },
        data: { status: 'PAID', paidAt: paidAt || new Date() },
      });

      if (markPaid.count === 0) {
        const current = await tx.invoice.findUnique({ where: { id: invoice.id }, select: { status: true } });
        if (current?.status === 'PAID') return null;
        throw new Error('INVOICE_STATE_CHANGED');
      }

      await bookInvoiceReceipt(tx,invoice,gateway+'_'+paymentType,paidAt||new Date());

      // ─── ACTIVATE USER & EXTEND EXPIRY ──────────────────────────────────────
      const user = invoice.user;
      let userUpdateData: { expiredAt: Date | null; status: string; profileId: string } | null = null;
      let isPackageChange = false;
      let wasDisabled = false;

      if (user && user.profile) {
        const profile = user.profile;
        const now = nowWIB();
        const normalizedStatus = (user.status || '').toLowerCase();

        const newExpiredAt = await expiryForInvoicePayment(tx, user, invoice.id, invoice.dueDate, profile, now);

        // Determine if user should be activated (include blocked/stop status)
        wasDisabled = ['isolated', 'suspended', 'blocked', 'stop'].includes(normalizedStatus);
        const newStatus = wasDisabled ? 'active' : normalizedStatus || 'active';

        let newProfileId = user.profileId;
        if (invoice.additionalFees && typeof invoice.additionalFees === 'object') {
          const additionalFeesObj = invoice.additionalFees as Record<string, unknown>;
          if (additionalFeesObj.items && Array.isArray(additionalFeesObj.items)) {
            const upgradeItem = (additionalFeesObj.items as Array<Record<string, unknown>>).find((item) => {
              const metadata = item.metadata as Record<string, unknown> | undefined;
              return (metadata?.type === 'package_upgrade' || metadata?.type === 'package_change') && metadata?.newPackageId;
            });
            if (upgradeItem) {
              const metadata = upgradeItem.metadata as Record<string, unknown>;
              newProfileId = metadata.newPackageId as string;
              isPackageChange = true;
            }
          }
        }

        // For package change: keep existing expiredAt, do NOT extend
        const finalExpiredAt = isPackageChange ? user.expiredAt : newExpiredAt;

        await tx.pppoeUser.update({
          where: { id: user.id },
          data: {
            expiredAt: finalExpiredAt,
            status: newStatus,
            profileId: newProfileId,
            ...(isPackageChange && { snapshotMonthlyPrice: invoice.baseAmount }),
          }
        });

        if (newProfileId !== user.profileId) {
        }

        userUpdateData = { expiredAt: finalExpiredAt, status: newStatus, profileId: newProfileId ?? '' };
      }

      return { userUpdateData, isPackageChange, wasDisabled };
    });

    if (txResult === null) {
      return; // Already processed by a concurrent webhook
    }

    const { userUpdateData, isPackageChange: _isPackageChange, wasDisabled } = txResult;

    const invoiceUsername = invoice.customerUsername || invoice.user?.username;
    if (invoiceUsername) {
      const { cancelPendingOntTasksForPaidUser } = await import('@/server/services/ont-removal-task.service');
      await cancelPendingOntTasksForPaidUser(invoiceUsername).catch(() => {});
    }

    // ─── NOTIFICATIONS & SIDE EFFECTS (best-effort, outside transaction) ──────

    try {
      const customerName = invoice.customerName || invoice.user?.name || 'Unknown';
      const { NotificationService } = await import('@/server/services/notifications/dispatcher.service');
      await NotificationService.notifyPaymentReceived({
        amount: invoice.amount,
        invoiceId: invoice.id,
        customerName: customerName,
        customerUsername: invoice.user?.username,
        gateway: gateway
      });
    } catch (notifError) {
      console.error('[Invoice Payment] Notification error:');
    }

    // Log activity
    try {
      await logActivity({
        username: invoice.user?.username || invoice.customerUsername || 'Customer',
        action: 'PAYMENT_RECEIVED',
        description: `Payment received for invoice ${invoice.invoiceNumber} - ${invoice.amount.toLocaleString('en-US')}`,
        module: 'payment',
        status: 'success',
        metadata: {
          invoiceId: invoice.id,
          invoiceNumber: invoice.invoiceNumber,
          amount: invoice.amount,
          paymentGateway: gateway,
          paymentType,
          transactionId,
        },
      });
    } catch (logError) {
      console.error('Activity log error:');
    }

    // ============================================
    // ─── SEND NOTIFICATIONS TO USER ───────────────────────────────────────────
    const user = invoice.user;

    if (user && user.profile && userUpdateData) {
      const profile = user.profile;
      const finalExpiredAt = userUpdateData.expiredAt;
        try {
          await sendPaymentSuccess({
            customerName: user.name,
            customerPhone: user.phone,
            customerId: (user as any).customerId || undefined,
            username: user.username,
            password: user.password,
            profileName: profile.name,
            area: (user as any).area?.name,
            address: user.address || undefined,
            invoiceNumber: invoice.invoiceNumber,
            amount: invoice.amount,
            newExpiredAt: finalExpiredAt ?? undefined,
          });
        } catch (waError) {
          console.error('WhatsApp notification error:');
        }

        // ============================================
        // SEND WEB PUSH / FCM TO CUSTOMER
        // ============================================
        try {
          const { sendPushToUser } = await import('@/server/services/notifications/push-templates.service');
          await sendPushToUser(user.id, 'payment-success', {
            invoiceNumber: invoice.invoiceNumber,
            amount: invoice.amount,
            username: user.username,
            expiredDate: finalExpiredAt ?? undefined,
          });
        } catch (pushError) {
          console.error('Push notification error:');
        }

        // Collectors of this customer's area/router: no need to collect it now.
        const { notifyCollectorsCustomerPaid } = await import('@/server/services/collector-notification.service');
        await notifyCollectorsCustomerPaid({ userId: user.id, invoiceNumber: invoice.invoiceNumber, amount: invoice.amount });

        // First bill of a new customer: the service is on now, so they get their account info.
        await (await import('@/server/services/notifications/first-activation.service')).notifyFirstActivation(invoice.id);

        // ============================================
        // SEND EMAIL NOTIFICATION FOR PAYMENT SUCCESS
        // ============================================
        const customerEmail = invoice.customerEmail || user.email;
        if (customerEmail) {
          try {
            const emailSettings = await prisma.emailSettings.findFirst();
            if (emailSettings?.enabled) {
              const emailTemplate = await prisma.emailTemplate.findFirst({
                where: { type: 'payment-success', isActive: true }
              });

              if (emailTemplate) {
                const company = await prisma.company.findFirst();
                const expiredDateStr = finalExpiredAt
                  ? new Date(finalExpiredAt).toLocaleDateString('ar-u-nu-latn', {
                      day: '2-digit',
                      month: 'long',
                      year: 'numeric',
                      timeZone: getCurrentTimezone(),
                    })
                  : '-';
                const variables: Record<string, string> = {
                  customerId: user.customerId || '-',
                  customerName: user.name || invoice.customerName || 'المشترك',
                  username: user.username,
                  profileName: profile.name,
                  area: (user as any).area?.name || '-',
                  address: user.address || '-',
                  invoiceNumber: invoice.invoiceNumber,
                  amount: `${invoice.amount.toLocaleString('en-US')}`,
                  expiredDate: expiredDateStr,
                  companyName: company?.name || 'ISP',
                  companyPhone: company?.phone || '-',
                };

                let subject = emailTemplate.subject;
                let htmlBody = emailTemplate.htmlBody;
                Object.entries(variables).forEach(([key, value]) => {
                  const regex = new RegExp(`\\{\\{${key}\\}\\}`, 'g');
                  subject = subject.replace(regex, value);
                  htmlBody = htmlBody.replace(regex, value);
                });

                const nodemailer = require('nodemailer');
                const transporter = nodemailer.createTransport({
                  host: emailSettings.smtpHost,
                  port: emailSettings.smtpPort,
                  secure: emailSettings.smtpSecure,
                  auth: { user: emailSettings.smtpUser, pass: emailSettings.smtpPassword },
                });

                await transporter.sendMail({
                  from: `"${emailSettings.fromName}" <${emailSettings.fromEmail}>`,
                  to: customerEmail,
                  subject: subject,
                  html: htmlBody,
                });

                await prisma.emailHistory.create({
                  data: {
                    id: nanoid(),
                    toEmail: customerEmail,
                    toName: user.name || invoice.customerName,
                    subject: subject,
                    body: htmlBody,
                    status: 'sent',
                  },
                });
              }
            }
          } catch (emailError) {
            console.error('Email payment notification error:');
          }
        }

        // ============================================
        // PROCESS REFERRAL BONUS (FIRST PAYMENT)
        // ============================================
        try {
          const fullUser = await prisma.pppoeUser.findUnique({
            where: { id: user.id },
            select: { id: true, referredById: true, name: true },
          });

          if (fullUser?.referredById) {
            const companyRef = await prisma.company.findFirst({
              select: {
                referralEnabled: true,
                referralRewardAmount: true,
                referralRewardType: true,
              },
            });

            if (companyRef?.referralEnabled && companyRef.referralRewardType === 'FIRST_PAYMENT') {
              // Check if reward already exists (idempotency)
              const existingReward = await prisma.referralReward.findFirst({
                where: { referrerId: fullUser.referredById, referredId: user.id },
              });

              if (!existingReward) {
                const paidInvoiceCount = await prisma.invoice.count({
                  where: { userId: user.id, status: 'PAID' },
                });

                if (paidInvoiceCount <= 1) {
                  const rewardAmount = companyRef.referralRewardAmount ?? 10000;

                  await prisma.referralReward.create({
                    data: {
                      referrerId: fullUser.referredById,
                      referredId: user.id,
                      amount: rewardAmount,
                      status: 'CREDITED',
                      type: 'FIRST_PAYMENT',
                      creditedAt: new Date(),
                    },
                  });
                }
              }
            }
          }
        } catch (referralError) {
          console.error('Referral bonus error:');
        }

        if (wasDisabled) {

          // ============================================
          // RADIUS SYNC FOR REACTIVATION
          // ============================================

          const nasIdentifier = user.routerId || null;
          try {
            // Keep all RADIUS restoration writes atomic and confined to this NAS (including NULL).
            await prisma.$transaction(async (tx) => {
              // Remove forced reject (if any) from previous SUSPENDED state — scoped by nas_identifier
              await tx.radcheck.deleteMany({
                where: {
                  username: user.username,
                  attribute: 'Auth-Type',
                  nas_identifier: nasIdentifier,
                },
              });

              // Remove NAS-IP-Address restriction (can prevent login if NAS-IP differs) — scoped by nas_identifier
              await tx.radcheck.deleteMany({
                where: {
                  username: user.username,
                  attribute: 'NAS-IP-Address',
                  nas_identifier: nasIdentifier,
                },
              });

              // 1. Restore radcheck (username + password) — with nas_identifier
              await tx.$executeRaw`
                  INSERT INTO radcheck (username, attribute, op, value, nas_identifier)
                  VALUES (${user.username}, 'Cleartext-Password', ':=', ${user.password}, ${nasIdentifier})
                  ON DUPLICATE KEY UPDATE value = ${user.password}
                `;

              // 2. Restore radusergroup — DELETE first to remove 'isolir' row, then insert real group — scoped by nas_identifier
              await tx.$executeRaw`
                  DELETE FROM radusergroup WHERE username = ${user.username} AND nas_identifier <=> ${nasIdentifier}
                `;
              await tx.$executeRaw`
                  INSERT INTO radusergroup (username, groupname, priority, nas_identifier)
                  VALUES (${user.username}, ${profile.groupName}, 1, ${nasIdentifier})
                  ON DUPLICATE KEY UPDATE groupname = ${profile.groupName}
                `;

              // 3. Remove isolated message from radreply — scoped by nas_identifier
              await tx.radreply.deleteMany({
                where: {
                  username: user.username,
                  attribute: 'Reply-Message',
                  nas_identifier: nasIdentifier,
                }
              });

              // 4. Restore radreply (if static IP) — with nas_identifier — scoped by nas_identifier
              await tx.$executeRaw`
                  DELETE FROM radreply WHERE username = ${user.username} AND attribute = 'Framed-IP-Address' AND nas_identifier <=> ${nasIdentifier}
                `;
              if (user.ipAddress) {
                await tx.$executeRaw`
                    INSERT INTO radreply (username, attribute, op, value, nas_identifier)
                    VALUES (${user.username}, 'Framed-IP-Address', ':=', ${user.ipAddress}, ${nasIdentifier})
                    ON DUPLICATE KEY UPDATE value = ${user.ipAddress}
                  `;
              }

            });


            // 4b. Restore PPP secret / hotspot user in MikroTik (critical for local mode)
            //     Based on connectionType: PPPoE → restore secret profile, Hotspot → re-enable user
            if (user.routerId && shouldManagePppSecretForSuspend((user as any).router?.authMode)) {
              const connType = (user as any).connectionType || 'PPPOE';
              if (connType === 'HOTSPOT') {
                // Hotspot: re-enable hotspot user + kick active session
                try {
                  const { manageHotspotUser, kickHotspotSession: _kickHotspotSession } = await import('@/server/services/mikrotik/arp-hotspot.service');
                  const r = await manageHotspotUser(user.routerId, 'update', {
                    username: user.username,
                    password: user.password,
                    disabled: false,
                  });
                } catch (e: any) {
                  console.error(`[Webhook] Hotspot re-enable failed for ${user.username}:`, e?.message || e);
                }
                try {
                  const { kickHotspotSession } = await import('@/server/services/mikrotik/arp-hotspot.service');
                  const kicked = await kickHotspotSession(user.routerId, user.username);
                } catch (e: any) {
                  console.error(`[Webhook] Hotspot kick failed for ${user.username}:`, e?.message || e);
                }
              } else {
                // PPPoE / STATIC_IP: restore PPP secret profile + kick active session
                try {
                  const r = await managePppSecret(user.routerId, 'enable', {
                    username: user.username,
                    password: user.password,
                    profile: profile.groupName,
                  });
                } catch (e: any) {
                  console.error(`[Webhook] PPP secret restore failed for ${user.username}:`, e?.message || e);
                }

                try {
                  const kicked = await kickPppoeSession(user.routerId, user.username);
                } catch (e: any) {
                  console.error(`[Webhook] Kick failed for ${user.username}:`, e?.message || e);
                }
              }
            }

            // Update registration status to ACTIVE if this is installation invoice
            const registration = await prisma.registrationRequest.findFirst({
              where: {
                pppoeUserId: user.id,
                status: 'INSTALLED'
              }
            });

            if (registration) {
              await prisma.registrationRequest.update({
                where: { id: registration.id },
                data: { status: 'ACTIVE' }
              });
            }

            // 5. Send CoA Disconnect to force re-authentication
            try {
              const coaResult = await disconnectPPPoEUser(user.username);
              if (coaResult.success) {
              } else {
              }
            } catch (coaError) {
              console.error('CoA disconnect failed:');
            }
          } catch (radiusError) {
            console.error('RADIUS sync error:');
          }
        }
      }
  } else if (['expire', 'cancel', 'deny', 'failed'].includes(status)) {
    if (invoice.status !== 'PAID' && invoice.status !== 'CANCELLED') {
      await prisma.invoice.update({
        where: { id: invoice.id },
        data: { status: 'CANCELLED' }
      });
    }
  }
}
