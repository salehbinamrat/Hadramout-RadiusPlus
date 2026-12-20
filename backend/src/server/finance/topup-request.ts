import type { topupRequest, transaction } from '@prisma/client';

export const maxProofSize = 5 * 1024 * 1024;

// Older clients do not send a key. An invalid or ambiguous key must never
// silently fall back to a new, unkeyed operation.
export function topupRequestId(form: FormData, header: string | null): { id: string | null } | { error: string } {
  const values = form.getAll('requestId');
  const id = values.length ? values[0] : header;
  if (values.length > 1 || (header !== null && header !== id) ||
      (id !== null && (typeof id !== 'string' || !/^[A-Za-z0-9_-]{16,96}$/.test(id)))) {
    return { error: 'معرّف طلب الشحن غير صالح أو متعارض.' } as const;
  }
  return { id } as const;
}

export function parseTopupForm(form: FormData) {
  if (['amount', 'paymentMethod', 'note', 'proof'].some(key => form.getAll(key).length > 1)) {
    return { error: 'تكررت بيانات طلب الشحن.' } as const;
  }
  const amount = form.get('amount');
  const method = form.get('paymentMethod');
  const note = form.get('note') ?? '';
  const proof = form.get('proof');
  if (typeof amount !== 'string' || !/^[0-9]{5,10}$/.test(amount) ||
      Number(amount) < 10000 || Number(amount) > 2147483647) {
    return { error: 'أدخل مبلغًا صحيحًا من 10,000 إلى 2,147,483,647 ر.ي.' } as const;
  }
  // The mobile client supplies a free-text method, e.g. "تحويل بنكي".
  if (typeof method !== 'string' || !method.trim() || method.length > 191 ||
      typeof note !== 'string' || note.length > 4000) {
    return { error: 'راجع طريقة الدفع والملاحظة.' } as const;
  }
  const paymentMethod = isCash(method) ? 'CASH' : method.trim();
  if (typeof proof === 'string' || (paymentMethod !== 'CASH' && !proof?.size) ||
      (proof && (!proof.size || proof.size > maxProofSize))) {
    return { error: 'أرفق صورة لإثبات التحويل بحد أقصى 5 ميجابايت.' } as const;
  }
  return { amount: Number(amount), paymentMethod, note: note.trim() || null, proof } as const;
}

export function isCash(method: string) {
  return ['CASH', 'نقدي', 'نقدًا', 'نقدا'].includes(method.trim().toUpperCase());
}

type LegacyRow = Pick<transaction, 'id' | 'type' | 'createdBy' | 'reference' | 'notes' | 'amount' | 'createdAt' | 'pppoeUserId'>
  & { category: { name: string; type: string } };

function text(value: unknown) {
  return typeof value === 'string' ? value : null;
}

/** Read only requests written by the old customer route. Category alone
 * also includes posted receipts, and unparseable notes are never pending. */
export function legacyTopup(row: LegacyRow) {
  if (row.category.name !== 'DEPOSIT_REQUEST' || row.category.type !== 'INCOME' ||
      row.type !== 'INCOME' || !row.notes || !row.reference || !row.id.startsWith('txn-')) return null;
  let data: Record<string, unknown>;
  try { data = JSON.parse(row.notes); } catch { return null; }
  if (!data || typeof data !== 'object' || data.source) return null;
  const userId = text(data.pppoeUserId);
  const prefix = 'TOPUP-' + userId + '-';
  const status = data.status;
  if (!userId || row.createdBy !== userId || (row.pppoeUserId && row.pppoeUserId !== userId) ||
      !row.reference.startsWith(prefix) || !/^\d+$/.test(row.reference.slice(prefix.length)) ||
      (status !== 'PENDING' && status !== 'FAILED' && status !== 'SUCCESS')) return null;
  if (status === 'PENDING' && (data.approvedBy || data.approvedAt || data.rejectedBy || data.rejectedAt)) return null;
  const approved = status === 'SUCCESS';
  const timestamp = text(approved ? data.approvedAt : data.rejectedAt);
  return {
    id: row.id, pppoeUserId: userId, amount: row.amount, status, requestKey: null, requestHash: null,
    pppoeUsername: text(data.pppoeUsername) ?? '', requestedBy: text(data.requestedBy) ?? '',
    paymentMethod: text(data.paymentMethod) ?? '', note: text(data.note), proofPath: text(data.proofPath),
    createdAt: row.createdAt, reference: row.reference,
    decidedBy: text(approved ? data.approvedBy : data.rejectedBy),
    decidedAt: timestamp && Number.isFinite(Date.parse(timestamp)) ? new Date(timestamp) : null,
  } satisfies topupRequest & { reference: string };
}

export function serializeTopup(row: topupRequest & { reference?: string }) {
  const { id, amount, status, requestedBy, pppoeUsername, paymentMethod } = row;
  const createdAt = row.createdAt.toISOString();
  const decidedAt = row.decidedAt?.toISOString() ?? null;
  return {
    id, amount, status, paymentMethod: paymentMethod || '-', createdAt, reference: row.reference ?? 'TOPUP-' + id,
    description: `طلب شحن رصيد من ${requestedBy} (@${pppoeUsername})`,
    user: { id: row.pppoeUserId ?? '', username: pppoeUsername, name: requestedBy, phone: '-' },
    metadata: {
      note: row.note || '', proofPath: row.proofPath, requestedBy, requestedAt: createdAt,
      approvedAt: status === 'SUCCESS' ? decidedAt : null, approvedBy: status === 'SUCCESS' ? row.decidedBy : null,
      rejectedAt: status === 'FAILED' ? decidedAt : null, rejectedBy: status === 'FAILED' ? row.decidedBy : null,
    },
  };
}
