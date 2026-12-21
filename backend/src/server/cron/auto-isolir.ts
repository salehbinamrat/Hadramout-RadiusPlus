import type { Prisma } from '@prisma/client';
import { prisma } from '@/server/db/client';
import { nowWIBAsync } from '@/lib/timezone';
import { sendIsolationNotice } from '@/server/services/notifications/isolation-notice.service';
import { logActivity } from '@/server/services/activity-log.service';
import { postpaidShouldIsolate } from '@/server/services/billing/invoice-schedule';
import { hasServicePromise, serviceInvoiceTypes } from '@/server/services/radius/access-policy';
import { recordAccessTransition, deliverAccessTransition } from '@/server/services/subscriber-access-transition';

const day = 86_400_000;
const candidate = { id: true, updatedAt: true } as const;
type Candidate = { id: string; updatedAt: Date };
type Hold = { kind: 'isolate' | 'stop' } | { kind: 'suspend'; requestId: string };
const billBefore = (cutoff: Date): Prisma.invoiceWhereInput => ({
  status: 'OVERDUE', paidAt: null, dueDate: { lt: cutoff }, invoiceType: { in: [...serviceInvoiceTypes] },
});

function scheduledWhere(stopping: boolean, now: Date, graceDays: number): Prisma.pppoeUserWhereInput {
  const cutoff = new Date(+now - Math.max(stopping ? 30 : 0, graceDays) * day);
  return {
    ...(stopping ? { status: 'isolated' } : { status: 'active' }),
    autoIsolationEnabled: true,
    ...(stopping && {
      // updatedAt bounds the minimum time since isolation even if expiry is stale.
      updatedAt: { lt: new Date(+now - 30 * day) },
      suspendRequests: { none: { status: 'APPROVED' } },
    }),
    OR: [
      { subscriptionType: 'PREPAID', expiredAt: { lt: cutoff } },
      { subscriptionType: 'POSTPAID', invoices: { some: billBefore(cutoff) } },
    ],
  };
}

// Discovery is deliberately cheap and never grants authority to disconnect.
// Repeat the full policy under the same subscriber lock as renewal and promises.
async function* candidates(stopping: boolean, now: Date) {
  const company = await prisma.company.findFirst({ select: { isolationEnabled: true, gracePeriodDays: true } });
  if (company?.isolationEnabled === false) return;
  const eligible = scheduledWhere(stopping, now, company?.gracePeriodDays ?? 0);
  let after: string | undefined;
  while (true) {
    const page: Candidate[] = await prisma.pppoeUser.findMany({
      where: { ...eligible, ...(after && { id: { gt: after } }) },
      orderBy: { id: 'asc' }, select: candidate, take: 200,
    });
    yield* page;
    if (page.length < 200) return;
    after = page[page.length - 1].id;
  }
}

export async function applySubscriberHold(snapshot: Candidate, hold: Hold) {
  const stopping = hold.kind === 'stop';
  const status = stopping ? 'stop' : 'isolated';
  const committed = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM pppoe_users WHERE id = ${snapshot.id} FOR UPDATE`;
    const now = new Date();
    const user = await tx.pppoeUser.findFirst({
      where: snapshot,
      select: {
        id: true, updatedAt: true, status: true, routerId: true,
        autoIsolationEnabled: true, expiredAt: true, postpaidIsolirMode: true, subscriptionType: true,
      },
    });
    if (!user) return null;
    if (hold.kind === 'suspend') {
      if (user.status !== 'active' || !await tx.suspendRequest.findFirst({
        where: { id: hold.requestId, userId: user.id, status: 'APPROVED', startDate: { lte: now }, endDate: { gt: now } },
        select: { id: true },
      })) return null;
    } else {
      if (user.status !== (stopping ? 'isolated' : 'active') || !user.autoIsolationEnabled) return null;
      const company = await tx.company.findFirst({ select: { isolationEnabled: true, gracePeriodDays: true } });
      if (company?.isolationEnabled === false || await hasServicePromise(tx, user.id, now)) return null;
      if (stopping && (+user.updatedAt >= +now - 30 * day ||
          await tx.suspendRequest.findFirst({ where: { userId: user.id, status: 'APPROVED' }, select: { id: true } }))) return null;
      const cutoff = new Date(+now - Math.max(stopping ? 30 : 0, company?.gracePeriodDays ?? 0) * day);
      if (user.subscriptionType === 'PREPAID') {
        if (!user.expiredAt || user.expiredAt >= cutoff) return null;
      } else {
        const count = await tx.invoice.count({ where: { ...billBefore(cutoff), userId: user.id } });
        if (!postpaidShouldIsolate(user, count, cutoff)) return null;
      }
    }

    const updateResult = await tx.pppoeUser.updateMany({
      where: { ...snapshot, status: user.status, routerId: user.routerId, expiredAt: user.expiredAt,
        autoIsolationEnabled: user.autoIsolationEnabled },
      data: { status },
    });
    if (updateResult.count === 0) return null;
    return recordAccessTransition(tx, user.id, status);
  }, { isolationLevel: 'ReadCommitted' });
  if (!committed) return null;
  await deliverAccessTransition(committed);
  return { id: committed.id, status, updatedAt: committed.updatedAt };
}

export async function runAutoIsolir() {
  const errors: string[] = [];
  let total = 0, isolated = 0;
  for await (const row of candidates(false, await nowWIBAsync())) {
    total++;
    try {
      const revision = await applySubscriberHold(row, { kind: 'isolate' });
      if (!revision) continue;
      isolated++;
      if (await prisma.pppoeUser.findFirst({ where: revision, select: { id: true } })) {
        await sendIsolationNotice(row.id);
      }
    } catch {
      errors.push(`${row.id}: تعذر تطبيق العزل التلقائي أو إرسال الإشعار.`);
    }
  }
  return { isolated, total, errors };
}

export async function runAutoStop() {
  const errors: string[] = [];
  const stopCompany = await prisma.company.findFirst({ select: { name: true, phone: true } });
  let total = 0, stopped = 0;
  for await (const row of candidates(true, await nowWIBAsync())) {
    total++;
    try {
      const revision = await applySubscriberHold(row, { kind: 'stop' });
      if (!revision) continue;
      stopped++;
      await logActivity({
        username: 'system', userRole: 'cron', action: 'auto_stop',
        description: 'Auto-stop after prolonged isolation', module: 'pppoe',
        status: 'success', metadata: { userId: row.id },
      });
      const user = await prisma.pppoeUser.findFirst({
        where: revision, select: {
          username: true, name: true, phone: true, email: true, address: true, customerId: true,
          profile: { select: { name: true } }, area: { select: { name: true } },
        },
      });
      if (!user) continue;
      // Customer notice — service fully stopped after 30 days isolated with
      // no payment. Previously silent: no WA, no email, no push at all.
      try {
        const waTemplate = await prisma.whatsapp_templates.findFirst({ where: { type: 'account-stopped', isActive: true } });
        if (waTemplate && waTemplate.isActive && user.phone) {
          const message = waTemplate.message
            .replace(/{{customerName}}/g, user.name || user.username)
            .replace(/{{customerId}}/g, user.customerId || '-')
            .replace(/{{username}}/g, user.username)
            .replace(/{{profileName}}/g, user.profile?.name || '-')
            .replace(/{{area}}/g, user.area?.name || '-')
            .replace(/{{address}}/g, user.address || '-')
            .replace(/{{companyName}}/g, stopCompany?.name || '')
            .replace(/{{companyPhone}}/g, stopCompany?.phone || '');
          const { WhatsAppService } = await import('@/server/services/notifications/whatsapp.service');
          await WhatsAppService.sendMessage({ phone: user.phone, message });
        }

        if (user.email) {
          const emailTemplate = await prisma.emailTemplate.findFirst({ where: { type: 'account-stopped', isActive: true } });
          if (emailTemplate) {
            const { EmailService } = await import('@/server/services/notifications/email.service');
            const emailSettings = await EmailService.getSettings();
            if (emailSettings?.enabled) {
              let subject = emailTemplate.subject;
              let html = emailTemplate.htmlBody;
              const vars: Record<string, string> = {
                customerName: user.name || user.username,
                customerId: user.customerId || '-',
                username: user.username,
                profileName: user.profile?.name || '-',
                area: user.area?.name || '-',
                address: user.address || '-',
                companyName: stopCompany?.name || '',
                companyPhone: stopCompany?.phone || '',
              };
              Object.entries(vars).forEach(([k, v]) => {
                const re = new RegExp(`{{${k}}}`, 'g');
                subject = subject.replace(re, v);
                html = html.replace(re, v);
              });
              await EmailService.send({ to: user.email, toName: user.name || user.username, subject, html });
            }
          }
        }
      } catch (e: any) {
        console.error(`[AUTO_STOP] Notice (WA/email) failed for ${user.username}:`, e?.message || e);
      }

    } catch {
      errors.push(`${row.id}: تعذّر الإيقاف التلقائي أو تسجيل العملية.`);
    }
  }
  return { stopped, total, errors };
}
