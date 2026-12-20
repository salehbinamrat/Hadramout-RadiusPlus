import { createHash, randomUUID } from 'node:crypto';
import { prisma } from '@/server/db/client';
import { WhatsAppService } from './whatsapp.service';
import { EmailService } from './email.service';
import { NoticeError, type Delivery, type Notice, type Recipient } from './subscriber-notice';

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const entityType = 'subscriber_notice';
const channelName = { whatsapp: 'واتساب', email: 'البريد الإلكتروني' };

async function send(delivery: Delivery): Promise<string | null> {
  if (delivery.reason) return delivery.reason;
  try {
    const { channel, to, body, subject } = delivery;
    const result = channel === 'whatsapp'
      ? await WhatsAppService.sendMessage({ phone: to, message: body, international: true })
      : await EmailService.send({ to, subject, html: body });
    return result?.success === true ? null : 'لم يؤكد المزوّد قبول الرسالة.';
  } catch {
    return 'تعذّر تأكيد الإرسال لدى المزوّد.';
  }
}

/** Reserve the entire selection atomically before touching any provider.
 * The normal external-task worker does not claim these states. When a process
 * dies after calling a provider, a RESERVED row requires reconciliation,
 * never an automatic second delivery. No contact data or message is stored. */
export async function deliverNotices(actor: string, input: Notice, recipients: Recipient[]) {
  const { requestId, userIds, invoiceIds, ...content } = input;
  const entityId = digest([actor, requestId ?? randomUUID()]);
  const fingerprint = digest([content, [...userIds].sort().map(uid => [uid, invoiceIds?.[uid]]), !!invoiceIds]);
  const tasks = recipients.flatMap(recipient => recipient.deliveries.map(delivery => ({
    recipient, delivery,
    operation: delivery.channel + ':' + digest(recipient.userId).slice(0, 22),
  })));
  const common = { entityType, entityId, maxRetries: 0 };
  const outcomes = new Map<string, string | null>();
  let owner = false;
  try {
    await prisma.externalTask.createMany({ data: [
      { ...common, operation: 'request', status: 'REGISTERED', payload: {}, result: fingerprint },
      ...tasks.map(({ operation }) => ({ ...common, operation, status: 'RESERVED', payload: {} })),
    ] });
    owner = true;
  } catch (error) {
    if ((error as { code?: string }).code !== 'P2002') throw error;
    const existing = await prisma.externalTask.findMany({
      where: { entityType, entityId }, select: { operation: true, status: true, result: true },
    });
    if (existing.find(row => row.operation === 'request')?.result !== fingerprint) {
      throw new NoticeError(409, 'استُخدم معرّف الطلب لإشعار مختلف. أعد المعاينة.');
    }
    for (const row of existing) {
      if (row.status === 'ACCEPTED') outcomes.set(row.operation, null);
      if (row.status === 'REJECTED' && row.result) outcomes.set(row.operation, row.result);
    }
    if (tasks.some(task => !outcomes.has(task.operation))) {
      throw new NoticeError(409, 'طلب الإرسال قيد المعالجة أو يحتاج إلى مراجعة. تحقّق من نتيجته بنفس المعرّف.');
    }
  }

  if (owner) {
    for (const { operation, delivery } of tasks) {
      const reason = await send(delivery);
      await prisma.externalTask.update({
        where: { entityType_entityId_operation: { entityType, entityId, operation } },
        data: { status: reason ? 'REJECTED' : 'ACCEPTED', result: reason, completedAt: new Date() },
      });
      outcomes.set(operation, reason);
    }
  }

  const errors: string[] = [];
  const accepted = new Map<string, number>();
  for (const { operation, recipient, delivery } of tasks) {
    const reason = outcomes.get(operation);
    if (reason) errors.push(recipient.name + ' · ' + channelName[delivery.channel] + ' · ' + reason);
    else accepted.set(recipient.userId, (accepted.get(recipient.userId) || 0) + 1);
  }
  const total = recipients.length;
  const success = recipients.filter(r => accepted.get(r.userId) === r.deliveries.length).length;
  const failed = total - accepted.size;
  const partial = total - success - failed;
  const message = success === total ? 'تم قبول الإشعار في جميع القنوات المطلوبة لعدد ' + total + ' مشترك.'
    : 'إرسال كامل ' + success + '، جزئي ' + partial + '، تعذّر الإرسال ' + failed + '. ' + errors[0];
  return { success: success === total, message, details: { total, success, failed, partial, errors } };
}
