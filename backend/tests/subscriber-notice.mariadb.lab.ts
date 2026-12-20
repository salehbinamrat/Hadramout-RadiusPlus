// V24_DISPOSABLE_DB=yes node node_modules/vitest/vitest.mjs run --config tests/subscriber-notice.lab.config.ts
// Use migrated, empty MariaDB phase5b_b07 on loopback. Both transports are mocked.
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { prisma as db } from '@/server/db/client';
import { POST } from '@/app/api/pppoe/users/send-notification/route';
import { getDueTasks } from '@/server/services/external-task.service';

const { wa, mail, resolveScope } = vi.hoisted(() => ({
  wa: vi.fn(), mail: vi.fn(), resolveScope: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/server/services/notifications/whatsapp.service', () => ({ WhatsAppService: { sendMessage: wa } }));
vi.mock('@/server/services/notifications/email.service', () => ({ EmailService: { send: mail } }));
vi.mock('@/server/auth/resolve-operator-scope', () => ({ resolveSessionOperatorScope: resolveScope }));
vi.mock('@/server/middleware/api-auth', () => ({
  requirePermission: (permission: string) => {
    expect(permission).toBe('notifications.manage');
    return { authorized: true, session: {} };
  },
}));

const id = 'notice-lab';
const base = { userIds: [id], notificationMethod: 'whatsapp', notificationType: 'invoice' };
const scope = { userId: id, isGlobal: false, isDenied: false, allowedRouterIds: [id], allowedAreaId: id };
async function post(extra = {}, status = 200) {
  const response = await POST(new NextRequest('http://localhost/api/pppoe/users/send-notification', {
    method: 'POST', body: JSON.stringify({ ...base, ...extra }),
  }));
  const result = await response.json();
  expect(response.status, JSON.stringify(result)).toBe(status);
  return result;
}

let ready = false;
beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL || 'file:/');
  expect(process.env.V24_DISPOSABLE_DB).toBe('yes');
  expect(url.href).toBe(process.env.TEST_DATABASE_URL);
  expect(url.protocol).toBe('mysql:');
  expect(url.hostname).toBe('127.0.0.1');
  expect(url.pathname).toBe('/phase5b_b07');
  expect(url.search + url.hash).toBe('');
  const counts = await Promise.all([
    db.invoice.count(), db.pppoeUser.count(), db.router.count(), db.pppoeArea.count(), db.whatsapp_templates.count(),
    db.emailTemplate.count(), db.emailSettings.count(), db.whatsapp_providers.count(), db.company.count(), db.externalTask.count(),
  ]);
  expect(counts.every(n => n === 0)).toBe(true);
  ready = true;
  await db.router.create({ data: {
    id, name: id, shortname: id, ipAddress: '192.0.2.1', nasname: '192.0.2.1', secret: 'fixture',
  } });
  await db.pppoeArea.create({ data: { id, name: id } });
  await db.company.create({ data: { id, name: id, baseUrl: 'https://example.invalid' } });
  await db.pppoeUser.createMany({ data: [id, 'none', 'other-area', 'other-router'].map(userId => ({
    id: userId, username: userId, name: 'عميل <تجربة>', password: 'DO-NOT-SEND',
    email: 'recipient@example.invalid', phone: '771234567',
    routerId: userId === 'other-router' ? null : id, areaId: userId === 'other-area' ? null : id,
  })) });
  const anchor = Date.parse('2025-02-01T00:00:00+03:00');
  await db.invoice.createMany({ data: Array.from({ length: 23 }, (_, n) => {
    const issued = new Date(anchor + 86400000 * n);
    return {
      id: 'bill-' + n, invoiceNumber: 'INV-' + n, userId: id, amount: n + 500, paymentToken: 'token-' + n,
      createdAt: issued, dueDate: issued, status: n === 0 ? 'OVERDUE' as const
        : n === 22 ? 'CANCELLED' as const : 'PAID' as const, paidAt: n && n !== 22 ? issued : null,
    };
  }) });
  await db.whatsapp_providers.create({ data: { id, name: id, type: 'mock', apiKey: 'fixture', apiUrl: 'https://example.invalid' } });
  await db.emailSettings.create({ data: { id, enabled: true, smtpUser: id, smtpPassword: 'fixture', fromEmail: 'sender@example.invalid' } });
  for (const type of ['invoice-reminder', 'payment-success', 'maintenance-outage', 'maintenance-resolved']) {
    const message = type + ' {{invoiceNumber}} {{customerName}} {{amount}} {{description}} {{password}}' +
      (type === 'invoice-reminder' ? ' {{paymentLink}}' : '');
    await db.whatsapp_templates.create({ data: { id: type, type, name: type, message } });
    await db.emailTemplate.create({ data: { id: type, type, name: type, subject: type.startsWith('maintenance-') ? type : '{{invoiceNumber}}', htmlBody: message } });
  }
});
afterAll(async () => {
  if (ready) {
    await db.externalTask.deleteMany({ where: { entityType: 'subscriber_notice' } });
    await db.invoice.deleteMany({ where: { userId: id } });
    await db.pppoeUser.deleteMany({ where: { id: { in: [id, 'none', 'other-area', 'other-router'] } } });
    const templateIds = ['invoice-reminder', 'payment-success', 'maintenance-outage', 'maintenance-resolved'];
    await db.whatsapp_templates.deleteMany({ where: { id: { in: templateIds } } });
    await db.emailTemplate.deleteMany({ where: { id: { in: templateIds } } });
    await db.router.deleteMany({ where: { id } });
    await db.pppoeArea.deleteMany({ where: { id } });
    await db.emailSettings.deleteMany({ where: { id } });
    await db.whatsapp_providers.deleteMany({ where: { id } });
    await db.company.deleteMany({ where: { id } });
  }
  await db.$disconnect();
});
beforeEach(() => {
  resolveScope.mockReturnValue(scope);
  wa.mockReset().mockResolvedValue({ success: true });
  mail.mockReset().mockResolvedValue({ success: true });
});

test('preview has no side effects and locates debt behind 21 successful invoices and a cancellation', async () => {
  const preview = await post({ notificationType: 'preview', previewType: 'invoice', preview: true });
  expect(preview.recipients).toEqual([{ userId: id, name: 'عميل <تجربة>', invoiceId: 'bill-0', invoiceNumber: 'INV-0', reason: null }]);
  const receipt = await post({ notificationType: 'payment', preview: true });
  expect(receipt.recipients[0].invoiceId).toBe('bill-21');
  expect(wa).not.toHaveBeenCalled();
  expect(await db.externalTask.count()).toBe(0);
  const result = await post({ notificationType: 'payment', invoiceIds: { [id]: 'bill-7' }, requestId: 'paid' });
  expect(result.success).toBe(true);
  expect(wa.mock.calls[0][0].message).toContain('INV-7');
  expect(wa.mock.calls[0][0].message).not.toContain('DO-NOT-SEND');
});

test('a provider exception, a negative reply, or a disabled template yield no successful message', async () => {
  wa.mockRejectedValueOnce(new Error('private upstream response'));
  mail.mockResolvedValueOnce({ success: false, error: 'private upstream response' });
  const failed = await post({ requestId: 'providers', notificationMethod: 'both' });
  expect(failed).toMatchObject({ success: false, details: { success: 0, failed: 1, partial: 0 } });
  expect(failed.details.errors).toHaveLength(2);
  expect(JSON.stringify(failed)).not.toContain('private upstream response');
  await db.whatsapp_templates.update({ where: { type: 'invoice-reminder' }, data: { isActive: false } });
  try {
    const disabled = await post({ requestId: 'disabled' });
    expect(disabled.details).toMatchObject({ success: 0, failed: 1 });
    expect(disabled.message).toContain('القالب');
    expect((await post({}, 422)).success).toBe(false);
    expect(wa).toHaveBeenCalledTimes(1);
  } finally {
    await db.whatsapp_templates.update({ where: { type: 'invoice-reminder' }, data: { isActive: true } });
  }
});

test('a lost partial reply replays the same outcome without contacting either channel twice', async () => {
  const input = { requestId: 'retry', notificationMethod: 'both', additionalMessage: '<b>literal</b>', invoiceIds: { [id]: 'bill-0' } };
  mail.mockResolvedValueOnce({ success: false });
  const first = await post(input);
  expect(first).toMatchObject({ success: false, details: { total: 1, partial: 1, success: 0, failed: 0 } });
  expect(wa.mock.calls[0][0].message).toContain('INV-0');
  expect(wa.mock.calls[0][0].message).toContain('https://example.invalid/pay/token-0');
  expect(mail.mock.calls[0][0]).toMatchObject({ subject: 'INV-0', html: expect.stringContaining('&lt;b&gt;literal&lt;/b&gt;') });
  expect(await post(input)).toEqual(first);
  await post({ ...input, additionalMessage: 'changed' }, 409);
  expect(wa).toHaveBeenCalledTimes(1);
  expect(mail).toHaveBeenCalledTimes(1);
  expect(await getDueTasks()).toHaveLength(0);
  expect(JSON.stringify(await db.externalTask.findMany())).not.toMatch(/771234567|recipient@|literal|token-0/);
});

test('concurrent submissions reserve once, then replay successful results even after the invoice changes', async () => {
  const input = { requestId: 'parallel', invoiceIds: { [id]: 'bill-0' } };
  let release!: () => void;
  const barrier = new Promise<void>(resolve => { release = resolve; });
  wa.mockImplementationOnce(async () => { await barrier; return { success: true }; });
  const first = post(input);
  try {
    await vi.waitFor(() => expect(wa).toHaveBeenCalledOnce());
    await post(input, 409);
  } finally { release(); }
  const success = await first;
  expect(success.success).toBe(true);
  await db.invoice.update({ where: { id: 'bill-0' }, data: { status: 'PAID' } });
  try {
    expect(await post(input)).toEqual(success);
    expect((await post({ ...input, requestId: 'stale' })).details.failed).toBe(1);
    expect(wa).toHaveBeenCalledOnce();
  } finally {
    await db.invoice.update({ where: { id: 'bill-0' }, data: { status: 'OVERDUE' } });
  }
});

test('reject invalid, mixed and revoked scopes before performing any delivery', async () => {
  await post({ userIds: [id, id] }, 400);
  await post({ invoiceIds: {} }, 400);
  await post({ userIds: [id, 'other-area'] }, 403);
  await post({ userIds: [id, 'other-router'] }, 403);
  await post({ userIds: ['none'] }, 422);
  await post({ invoiceIds: { [id]: 'bill-21' } }, 422);
  resolveScope.mockReturnValue({ ...scope, isDenied: true });
  await post({}, 403);
  expect(wa).not.toHaveBeenCalled();
});

test('resolved outage uses the correct template without an invoice', async () => {
  const result = await post({ userIds: ['none'], notificationType: 'outage', status: 'resolved', description: 'عاد الاتصال' });
  expect(result.success).toBe(true);
  expect(wa.mock.calls[0][0].message).toContain('maintenance-resolved');
});

test('inactive channels and missing contacts fail before transport; both still reports a partial delivery', async () => {
  await db.whatsapp_providers.update({ where: { id }, data: { isActive: false } });
  try {
    const result = await post({ notificationType: 'preview', previewType: 'invoice', preview: true });
    expect(result.recipients[0].reason).toContain('القناة');
    const mixed = await post({ notificationMethod: 'both', requestId: 'disabled-provider', userIds: [id, 'none'] });
    expect(mixed.details).toMatchObject({ total: 2, success: 0, partial: 1, failed: 1 });
    expect(wa).not.toHaveBeenCalled();
    expect(mail).toHaveBeenCalledOnce();
    await db.emailSettings.update({ where: { id }, data: { enabled: false } });
    expect((await post({ notificationMethod: 'email', requestId: 'disabled-mail' })).details.failed).toBe(1);
    await db.emailSettings.update({ where: { id }, data: { enabled: true } });
    await db.pppoeUser.update({ where: { id }, data: { email: null } });
    expect((await post({ notificationMethod: 'email', requestId: 'no-address' })).message).toContain('عنوان المستلم');
    expect(mail).toHaveBeenCalledOnce();
  } finally {
    await db.pppoeUser.update({ where: { id }, data: { email: 'recipient@example.invalid' } });
    await db.whatsapp_providers.update({ where: { id }, data: { isActive: true } });
    await db.emailSettings.update({ where: { id }, data: { enabled: true } });
  }
});

test('the request id covers the entire selection, independent of order', async () => {
  const input = {
    userIds: [id, 'none'], requestId: 'outage-group', notificationType: 'outage', description: 'الصيانة',
    issueType: 'انقطاع', affectedArea: 'تجربة', estimatedTime: 'ساعة', notificationMethod: 'both',
  };
  const full = await post(input);
  expect(full.details).toMatchObject({ total: 2, success: 2, partial: 0, failed: 0 });
  expect(await post({ ...input, userIds: ['none', id] })).toEqual(full);
  await post({ ...input, userIds: [id] }, 409);
  expect(wa).toHaveBeenCalledTimes(2);
  expect(mail).toHaveBeenCalledTimes(2);
});
