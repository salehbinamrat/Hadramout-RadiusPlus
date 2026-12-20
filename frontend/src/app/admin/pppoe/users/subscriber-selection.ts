import type { NotificationForm, NotificationRecipient, NotificationRequest } from '@/lib/api/pppoe';
import type { PppoeUser } from './types';

// Store only the fields needed for preview and CSV. The query cache may drop a
// page or replace it completely while the operator changes filters.
function snapshot(user: PppoeUser) {
  const { id, username, name, phone, email, address, ipAddress, status, expiredAt } = user;
  return { id, username, name, phone, email, address, ipAddress, status, expiredAt,
    profile: user.profile?.name, router: user.router?.name };
}
export type Subscriber = ReturnType<typeof snapshot>;
export type Selection = ReadonlyMap<string, Subscriber>;

export function toggleRows(selected: Selection, rows: readonly PppoeUser[]): Selection {
  const next = new Map(selected);
  const remove = rows.every(row => selected.has(row.id));
  for (const row of rows) {
    if (remove) next.delete(row.id);
    else if (!next.has(row.id)) next.set(row.id, snapshot(row));
  }
  return next;
}

export function removeRows(selected: Selection, ids: readonly string[]): Selection {
  const next = new Map(selected);
  for (const id of ids) next.delete(id);
  return next;
}

export function notificationReview(
  rows: readonly Subscriber[], form: NotificationForm, recipients: NotificationRecipient[],
) {
  const mismatch = 'تغيّرت بيانات المشتركين أو الفواتير. حدّث القائمة وراجع التحديد.';
  if (!Array.isArray(recipients) || recipients.length !== rows.length || form.userIds.length !== rows.length ||
      rows.some((row, index) => row.id !== form.userIds[index])) throw new Error(mismatch);
  const byId = new Map(recipients.map(row => [row.userId, row]));
  if (byId.size !== rows.length) throw new Error(mismatch);
  const invoices = form.notificationType !== 'outage';
  const reviewed = rows.map(row => {
    const recipient = byId.get(row.id);
    if (!recipient || recipient.name !== row.name ||
        (recipient.invoiceId != null && typeof recipient.invoiceId !== 'string') ||
        (recipient.invoiceNumber != null && typeof recipient.invoiceNumber !== 'string') ||
        (recipient.reason !== null && !recipient.reason?.trim()) ||
        (invoices && !recipient.reason && (!recipient.invoiceId?.trim() || !recipient.invoiceNumber?.trim()))) {
      throw new Error(mismatch);
    }
    return { ...row, invoiceId: recipient.invoiceId, invoiceNumber: recipient.invoiceNumber, reason: recipient.reason };
  });
  const ready = reviewed.filter(row => !row.reason);
  const skipped = reviewed.filter(row => row.reason);
  if (invoices && new Set(ready.map(row => row.invoiceId)).size !== ready.length) throw new Error(mismatch);
  const request: NotificationRequest = {
    ...form,
    userIds: ready.map(row => row.id),
    requestId: crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)),
      byte => byte.toString(16).padStart(2, '0')).join(''),
    ...(invoices && { invoiceIds: Object.fromEntries(ready.map(row => [row.id, row.invoiceId])) }),
  };
  return { ready, skipped, request };
}

function csvCell(raw: string | null | undefined): string {
  const text = raw ?? '';
  // Do not let a spreadsheet interpret subscriber-supplied fields as formulas.
  const value = /^\s*[=+@-]/.test(text) ? "'" + text : text;
  return '"' + value.replaceAll('"', '""') + '"';
}

export function subscriberCsv(rows: readonly Subscriber[], formatDate: (value: string) => string) {
  const cells = [
    ['ID', 'Username', 'Name', 'Phone', 'Email', 'Address', 'IP', 'Profile', 'Router', 'Status', 'Expired'],
    ...rows.map(row => [row.id, row.username, row.name, row.phone, row.email, row.address,
      row.ipAddress, row.profile, row.router, row.status, row.expiredAt ? formatDate(row.expiredAt) : '']),
  ];
  return '\uFEFF' + cells.map(row => row.map(csvCell).join(',')).join('\r\n');
}
