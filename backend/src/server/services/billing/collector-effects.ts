import { prisma } from '@/server/db/client';
import { cancelPendingOntTasksForPaidUser } from '@/server/services/ont-removal-task.service';
import { getCurrentTimezone } from '@/lib/timezone';
import { disconnectPPPoEUser } from '@/server/services/radius/coa-handler.service';
import { managePppSecret, shouldManagePppSecretForSuspend, kickPppoeSession } from '@/server/services/mikrotik/ppp-secret.service';
import type { CollectorSettlement } from '@/server/finance/collector-settlement';

/** Run once, only after the settlement transaction commits. */
export async function afterCollection({ invoice, user, method, newExpiredAt, restoreNetwork }: CollectorSettlement) {
  // ─── Notifications (best-effort) ──────────────────────────────────────
  // Mirrors handleInvoicePayment in the payment webhook — a collector cash/
  // transfer settlement is a real payment event too, and previously left
  // both the admin notification feed and the customer WA/email/push silent.
  try {
    const { NotificationService } = await import('@/server/services/notifications/dispatcher.service');
    await NotificationService.notifyPaymentReceived({
      amount: invoice.amount,
      invoiceId: invoice.id,
      customerName: user.name,
      customerUsername: user.username,
      gateway: `collector_${method}`,
    });
  } catch (e) {
    console.error('[CollectorMarkPaid] Admin notification error:', e);
  }

  if (user.phone) {
    try {
      const { sendPaymentSuccess } = await import('@/server/services/notifications/whatsapp-templates.service');
      await sendPaymentSuccess({
        customerName: user.name,
        customerPhone: user.phone,
        customerId: user.customerId || undefined,
        username: user.username,
        password: user.password,
        profileName: user.profile?.name || '-',
        area: user.area?.name,
        address: user.address || undefined,
        invoiceNumber: invoice.invoiceNumber,
        amount: invoice.amount,
        newExpiredAt: newExpiredAt ?? undefined,
      });
    } catch (e) {
      console.error('[CollectorMarkPaid] WhatsApp notification error:', e);
    }
  }

  // First bill of a new customer: the service is on now, so they get their account info.
  try {
    await (await import('@/server/services/notifications/first-activation.service')).notifyFirstActivation(invoice.id);
  } catch (error) {
    console.error('[Collection] First activation notification failed:', error);
  }

  try {
    const { sendPushToUser } = await import('@/server/services/notifications/push-templates.service');
    await sendPushToUser(user.id, 'payment-success', {
      invoiceNumber: invoice.invoiceNumber,
      amount: invoice.amount,
      username: user.username,
      profileName: user.profile?.name,
      customerAddress: user.address || undefined,
      expiredDate: newExpiredAt ?? undefined,
    });
  } catch (e) {
    console.error('[CollectorMarkPaid] Push notification error:', e);
  }

  if (user.email) {
    try {
      const emailSettings = await prisma.emailSettings.findFirst();
      if (emailSettings?.enabled) {
        const emailTemplate = await prisma.emailTemplate.findFirst({
          where: { type: 'payment-success', isActive: true },
        });
        if (emailTemplate && newExpiredAt) {
          const company = await prisma.company.findFirst({ select: { name: true, phone: true } });
          const expiredDateStr = newExpiredAt.toLocaleDateString('ar-u-nu-latn', {
            day: '2-digit', month: 'long', year: 'numeric', timeZone: getCurrentTimezone(),
          });
          const variables: Record<string, string> = {
            customerId: user.customerId || '-',
            customerName: user.name,
            username: user.username,
            profileName: user.profile?.name || '-',
            area: user.area?.name || '-',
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
            to: user.email,
            subject,
            html: htmlBody,
          });
        }
      }
    } catch (e) {
      console.error('[CollectorMarkPaid] Email notification error:', e);
    }
  }

  if (invoice.customerUsername) {
    await cancelPendingOntTasksForPaidUser(invoice.customerUsername).catch(() => {});
  }

  // ─── Network restore (NAS local + RADIUS) — after reactivation or package change ──
  if (restoreNetwork && user.profile) {
    const nasIdentifier = user.routerId || null;
    try {
      // Remove forced reject / NAS-IP restriction from previous suspended state — scoped by nas_identifier
      await prisma.radcheck.deleteMany({
        where: {
          username: user.username,
          attribute: 'Auth-Type',
          ...(nasIdentifier ? { nas_identifier: nasIdentifier } : {}),
        },
      });
      await prisma.radcheck.deleteMany({
        where: {
          username: user.username,
          attribute: 'NAS-IP-Address',
          ...(nasIdentifier ? { nas_identifier: nasIdentifier } : {}),
        },
      });

      // Restore radcheck (password) — with nas_identifier
      await prisma.$executeRaw`
        INSERT INTO radcheck (username, attribute, op, value, nas_identifier)
        VALUES (${user.username}, 'Cleartext-Password', ':=', ${user.password}, ${nasIdentifier})
        ON DUPLICATE KEY UPDATE value = ${user.password}
      `;

      // Restore radusergroup (remove 'isolir' row, insert real group) — scoped by nas_identifier
      await prisma.$executeRaw`
        DELETE FROM radusergroup WHERE username = ${user.username} AND (${nasIdentifier} IS NULL OR nas_identifier = ${nasIdentifier})
      `;
      await prisma.$executeRaw`
        INSERT INTO radusergroup (username, groupname, priority, nas_identifier)
        VALUES (${user.username}, ${user.profile.groupName}, 1, ${nasIdentifier})
        ON DUPLICATE KEY UPDATE groupname = ${user.profile.groupName}
      `;

      // Remove isolir reply message, restore static IP — scoped by nas_identifier
      await prisma.radreply.deleteMany({
        where: {
          username: user.username,
          attribute: 'Reply-Message',
          ...(nasIdentifier ? { nas_identifier: nasIdentifier } : {}),
        },
      });
      await prisma.$executeRaw`
        DELETE FROM radreply WHERE username = ${user.username} AND attribute = 'Framed-IP-Address' AND (${nasIdentifier} IS NULL OR nas_identifier = ${nasIdentifier})
      `;
      if (user.ipAddress) {
        await prisma.$executeRaw`
          INSERT INTO radreply (username, attribute, op, value, nas_identifier)
          VALUES (${user.username}, 'Framed-IP-Address', ':=', ${user.ipAddress}, ${nasIdentifier})
          ON DUPLICATE KEY UPDATE value = ${user.ipAddress}
        `;
      }

      // NAS local mode: re-enable PPP secret / hotspot user in MikroTik
      if (user.routerId && shouldManagePppSecretForSuspend(user.router?.authMode)) {
        if (user.connectionType === 'HOTSPOT') {
          const { manageHotspotUser, kickHotspotSession } = await import('@/server/services/mikrotik/arp-hotspot.service');
          manageHotspotUser(user.routerId, 'update', {
            username: user.username,
            password: user.password,
            disabled: false,
          }).catch((e: any) => {
            console.error(`[CollectorMarkPaid] Hotspot re-enable failed for ${user.username}:`, e?.message || e);
          });
          kickHotspotSession(user.routerId, user.username).catch((e: any) => {
            console.error(`[CollectorMarkPaid] Hotspot kick failed for ${user.username}:`, e?.message || e);
          });
        } else {
          managePppSecret(user.routerId, 'enable', {
            username: user.username,
            password: user.password,
            profile: user.profile.groupName,
          }).catch((e: any) => {
            console.error(`[CollectorMarkPaid] PPP secret restore failed for ${user.username}:`, e?.message || e);
          });
          kickPppoeSession(user.routerId, user.username).catch((e: any) => {
            console.error(`[CollectorMarkPaid] Kick failed for ${user.username}:`, e?.message || e);
          });
        }
      }

      // CoA disconnect so the user immediately reconnects with the restored profile
      const coaResult = await disconnectPPPoEUser(user.username);
      console.log(`[CollectorMarkPaid] RADIUS restored + CoA for ${user.username}:`, coaResult);
    } catch (restoreError: any) {
      // Non-fatal: invoice is paid, but network restore may need manual sync
      console.error('[CollectorMarkPaid] Network restore error (non-fatal):', restoreError?.message);
    }
  }
}
