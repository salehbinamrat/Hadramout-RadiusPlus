import 'server-only';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '@/server/db/client';
import { isInitialInvoice } from '@/server/services/billing/first-period';
import { escapeHtml } from '@/lib/utils/validation';
import { isExplicitLocalAuthMode } from '@/lib/mikrotik-voucher-guard';

// Only references and facts at settlement travel through the outbox.
// Resolve the current owner, contact channels and service state at delivery.
const paymentSnapshot = z.object({
  userId: z.string().min(1),
  username: z.string().min(1),
  routerId: z.string().nullable(),
  profileId: z.string().nullable(),
  kind: z.enum(['RENEWAL', 'INSTALLATION', 'PACKAGE', 'TOPUP']),
  newExpiredAt: z.string().nullable(),
  wasDisabled: z.boolean(),
  profileChanged: z.boolean().optional(),
});
type Snapshot = z.infer<typeof paymentSnapshot>;
type Task = { entityType: string; entityId: string; operation: string; payload: unknown; createdAt: Date };

async function readPayment(db: Prisma.TransactionClient, invoiceId: string, snapshot: Snapshot) {
  const invoice = await db.invoice.findUnique({
    where: { id: invoiceId },
    select: {
      id: true, status: true, invoiceType: true, invoiceNumber: true, amount: true,
      createdAt: true, paidAt: true, paymentMethod: true,
      payments: { select: { status: true, amount: true } },
      user: {
        select: {
          id: true, username: true, name: true, password: true, status: true,
          customerId: true, phone: true, email: true, address: true, createdAt: true,
          expiredAt: true, ipAddress: true, syncedToRadius: true, connectionType: true,
          profileId: true, routerId: true, area: { select: { name: true } },
          profile: { select: { groupName: true, name: true, mikrotikProfileName: true } },
          router: { select: { id: true, authMode: true, nasname: true, ipAddress: true, isActive: true } },
        },
      },
    },
  });
  if (!invoice || invoice.status === 'CANCELLED') return null;
  const { user, payments } = invoice;
  if (invoice.status !== 'PAID' || !invoice.paidAt || payments.length !== 1 ||
      payments[0].status !== 'completed' || payments[0].amount !== invoice.amount ||
      (invoice.invoiceType === 'TOPUP') !== (snapshot.kind === 'TOPUP')) {
    throw Error('PAYMENT_RECEIPT_CONFLICT');
  }
  if (!user || user.id !== snapshot.userId || user.username !== snapshot.username ||
      user.routerId !== snapshot.routerId) throw Error('PAYMENT_OWNER_CHANGED');
  if (snapshot.kind !== 'TOPUP' && (user.status.toLowerCase() !== 'active' ||
      user.profileId !== snapshot.profileId ||
      (user.expiredAt && user.expiredAt.getTime() <= Date.now()))) {
    // A newer suspension, plan switch or expiry takes precedence over this task.
    return null;
  }
  return { invoice, user };
}

function needsActivation(snapshot: Snapshot): boolean {
  return snapshot.kind !== 'TOPUP' &&
    (snapshot.wasDisabled || snapshot.kind === 'PACKAGE' || snapshot.profileChanged === true);
}

async function activate(invoiceId: string, snapshot: Snapshot, queuedAt: Date): Promise<string> {
  if (!needsActivation(snapshot)) {
    throw Error('PAYMENT_UNEXPECTED_ACTIVATION');
  }

  // The same lock order as settlement. Scope every write even for NULL NAS.
  // Replace individual attributes rather than deleting all subscriber policies.
  const target = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM invoices WHERE id = ${invoiceId} FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM pppoe_users WHERE id = ${snapshot.userId} FOR UPDATE`;
    const current = await readPayment(tx, invoiceId, snapshot);
    if (!current) return null;
    const { user } = current;
    if (!user.profile?.groupName) throw Error('PAYMENT_PROFILE_MISSING');
    if (user.router && !user.router.isActive) throw Error('PAYMENT_ROUTER_INACTIVE');

    const nasIdentifier = user.routerId;
    const groupName = user.profile.groupName;
    if (isExplicitLocalAuthMode(user.router?.authMode)) {
      if (user.syncedToRadius) throw Error('PAYMENT_OWNERSHIP_MISMATCH');
      return { ...current, groupName, local: true };
    }
    if (user.router && user.router.authMode !== 'radius') throw Error('PAYMENT_AUTH_MODE_UNKNOWN');
    if (snapshot.wasDisabled) {
      await tx.radcheck.deleteMany({
        where: { username: user.username, nas_identifier: nasIdentifier, attribute: 'Auth-Type', value: 'Reject' },
      });
      await tx.radreply.deleteMany({
        where: { username: user.username, nas_identifier: nasIdentifier, attribute: 'Reply-Message' },
      });
    }
    // MySQL unique indexes allow multiple NULLs. Replacing under the subscriber
    // lock also makes retries deterministic for unassigned subscribers.
    await tx.radcheck.deleteMany({
      where: { username: user.username, nas_identifier: nasIdentifier, attribute: 'Cleartext-Password' },
    });
    await tx.radcheck.create({ data: {
      username: user.username, nas_identifier: nasIdentifier,
      attribute: 'Cleartext-Password', op: ':=', value: user.password,
    } });
    await tx.radusergroup.deleteMany({
      where: { username: user.username, nas_identifier: nasIdentifier },
    });
    await tx.radusergroup.create({ data: {
      username: user.username, nas_identifier: nasIdentifier, groupname: groupName, priority: 1,
    } });
    await tx.radreply.deleteMany({
      where: { username: user.username, nas_identifier: nasIdentifier, attribute: 'Framed-IP-Address' },
    });
    if (user.ipAddress) await tx.radreply.create({ data: {
      username: user.username, nas_identifier: nasIdentifier,
      attribute: 'Framed-IP-Address', op: ':=', value: user.ipAddress,
    } });
    return { ...current, groupName, local: false };
  });

  if (!target) return 'superseded';
  const { user, groupName } = target;
  if (target.local) {
    if (!user.routerId || !['PPPOE', 'HOTSPOT'].includes(user.connectionType)) {
      throw Error('PAYMENT_UNSUPPORTED_LOCAL_TARGET');
    }
    // The existing device services also enforce local ownership immediately
    // before the write. A returned failure must be retried, not acknowledged.
    const params = { username: user.username, disabled: false, profile: user.profile?.mikrotikProfileName || groupName };
    const result = user.connectionType === 'HOTSPOT'
      ? await (await import('@/server/services/mikrotik/arp-hotspot.service'))
          .manageHotspotUser(user.routerId, 'update', { ...params, existingOnly: true })
      : await (await import('@/server/services/mikrotik/ppp-secret.service'))
          .managePppSecret(user.routerId, 'update', params);
    if (!result.success) throw Error('PAYMENT_ROUTER_UNCONFIRMED');
  }
  // Existing sessions can retain the old profile. Never fabricate a Stop
  // record. Wait for re-authentication before announcing renewed access.
  if (user.router && await prisma.radacct.findFirst({
    where: {
      username: user.username, nasipaddress: { in: [user.router.nasname, user.router.ipAddress] },
      acctstoptime: null, OR: [{ acctstarttime: null }, { acctstarttime: { lte: queuedAt } }],
    },
    select: { radacctid: true },
  })) throw Error('PAYMENT_REAUTH_PENDING');
  return target.local ? 'router confirmed' : 'radius profile applied';
}

/** null means wait for another task, without charging a delivery attempt. */
export async function executePaymentTask(task: Task): Promise<string | null> {
  if (task.entityType !== 'invoice') throw Error('PAYMENT_TARGET_INVALID');
  const parsed = paymentSnapshot.safeParse(task.payload);
  if (!parsed.success) throw Error('PAYMENT_SNAPSHOT_INVALID');
  const snapshot = parsed.data;
  const { entityId, operation } = task;
  if (operation === 'payment_activate') return activate(entityId, snapshot, task.createdAt);

  const current = await readPayment(prisma, entityId, snapshot);
  if (!current) return 'superseded';
  const { invoice, user } = current;
  if ((snapshot.kind === 'TOPUP') !== ['payment_topup', 'payment_topup_email'].includes(operation)) {
    throw Error('PAYMENT_NOTICE_MISMATCH');
  }
  if (needsActivation(snapshot)) {
    const activation = await prisma.externalTask.findUnique({
      where: { entityType_entityId_operation: { entityType: 'invoice', entityId, operation: 'payment_activate' } },
      select: { status: true, result: true },
    });
    if (!activation) throw Error('PAYMENT_ACTIVATION_MISSING');
    if (activation.status !== 'SUCCESS') return null;
    if (activation.result === 'superseded') return 'superseded';
  }

  if (operation === 'payment_first') {
    if (!isInitialInvoice(invoice, user)) return 'not initial';
    const first = await prisma.invoice.findFirst({
      where: { userId: user.id, status: 'PAID', invoiceType: { in: ['MONTHLY', 'INSTALLATION', 'RENEWAL'] } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true },
    });
    if (first?.id !== entityId) return 'not initial';
    // Independent retries. Restarts never reset a successful channel.
    await prisma.externalTask.createMany({
      data: ['payment_first_wa', 'payment_first_email'].map(op => ({
        entityType: 'invoice', entityId, operation: op, payload: snapshot, nextRetryAt: new Date(),
      })),
      skipDuplicates: true,
    });
    return 'initial notices queued';
  }

  const base = {
    customerName: user.name || user.username, username: user.username,
    profileName: user.profile?.name || '-', area: user.area?.name, address: user.address || undefined,
  };
  const receipt = { invoiceNumber: invoice.invoiceNumber, amount: invoice.amount };
  if (operation === 'payment_topup' && user.email) {
    // Retain gateway e-mail delivery independently from WhatsApp. A worker
    // restart cannot replace or reset the existing child task.
    await prisma.externalTask.createMany({
      data: [{ entityType: 'invoice', entityId, operation: 'payment_topup_email', payload: snapshot, nextRetryAt: new Date() }],
      skipDuplicates: true,
    });
  }
  if (['payment_wa', 'payment_first_wa', 'payment_topup'].includes(operation)) {
    if (!user.phone || user.phone === '-' || !await prisma.whatsapp_providers.findFirst({
      where: { isActive: true }, select: { id: true },
    })) return 'whatsapp disabled or no recipient';
    if (operation === 'payment_topup') {
      const { WhatsAppService } = await import('@/server/services/notifications/whatsapp.service');
      await WhatsAppService.sendMessage({
        phone: user.phone, message: `تم شحن رصيدك بمبلغ ${invoice.amount.toLocaleString('en-US')} ر.ي. رقم الفاتورة ${invoice.invoiceNumber}.`,
      });
      return 'top-up notice sent';
    }
    const templates = await import('@/server/services/notifications/whatsapp-templates.service');
    const recipient = { ...base, customerId: user.customerId || undefined, customerPhone: user.phone };
    const result = operation === 'payment_first_wa'
      ? await templates.sendAdminCreateUser({ ...recipient, password: user.password, expiredAt: user.expiredAt ?? undefined })
      : await templates.sendPaymentSuccess({ ...recipient, ...receipt, password: '', newExpiredAt: user.expiredAt });
    if (result === 'failed') throw Error('PAYMENT_WHATSAPP_FAILED');
    return result;
  }

  const company = await prisma.company.findFirst({ select: { name: true, phone: true } });
  const business = { companyName: company?.name || '', companyPhone: company?.phone || '' };
  if (operation === 'payment_push') {
    const { sendPushToUser } = await import('@/server/services/notifications/push-templates.service');
    const result = await sendPushToUser(user.id, 'payment-success', {
      ...base, ...receipt, ...business, expiredDate: user.expiredAt ?? undefined,
    });
    if (!result.sent && result.failed) throw Error('PAYMENT_PUSH_FAILED');
    return result.sent ? 'push delivered' : 'no push subscription';
  }
  if (['payment_email', 'payment_first_email', 'payment_topup_email'].includes(operation)) {
    if (!user.email) return 'no email recipient';
    if (!z.string().email().safeParse(user.email).success) throw Error('PAYMENT_EMAIL_INVALID');
    if (!(await prisma.emailSettings.findFirst({ select: { enabled: true } }))?.enabled) return 'email disabled';
    const { EmailService } = await import('@/server/services/notifications/email.service');
    if (operation === 'payment_topup_email') {
      const amount = invoice.amount.toLocaleString('en-US');
      const result = await EmailService.send({
        to: user.email, subject: 'تم شحن رصيدك بنجاح',
        html: `<div dir="rtl" lang="ar">تم شحن رصيدك بمبلغ ${amount} ر.ي. رقم الفاتورة <bdi>${escapeHtml(invoice.invoiceNumber)}</bdi>.</div>`,
      });
      if (!result.success) throw Error('PAYMENT_EMAIL_FAILED');
      return 'top-up email delivered';
    }
    if (operation === 'payment_email' && !user.expiredAt) return 'no expiry for email template';
    const result = operation === 'payment_first_email'
      ? await EmailService.sendAdminCreateUser({ ...base, ...business, email: user.email, password: user.password })
      : await EmailService.sendPaymentConfirmation({
          ...base, ...receipt, ...business, email: user.email, customerUsername: user.username,
          paymentMethod: invoice.paymentMethod ?? '-', newExpiredAt: user.expiredAt!.toISOString(),
        });
    if (result.success) return 'email delivered';
    if ('error' in result && result.error === 'Email service disabled') return 'email disabled';
    if ('error' in result && result.error === 'Template not found') return 'template inactive';
    throw Error('PAYMENT_EMAIL_FAILED');
  }
  throw Error('PAYMENT_OPERATION_UNKNOWN');
}
