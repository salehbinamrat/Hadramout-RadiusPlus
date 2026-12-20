import type { CustomerTopupRequestPayload, CustomerTopupRequestResponse } from '@/types/api';

type Draft = Omit<CustomerTopupRequestPayload, 'requestId'>;
type Post = (payload: CustomerTopupRequestPayload) => Promise<CustomerTopupRequestResponse>;
const hex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');

function customerId(): string | null {
  try {
    const id = JSON.parse(localStorage.getItem('customer_user') ?? 'null')?.id;
    return typeof id === 'string' && id ? id : null;
  } catch { return null; }
}

async function sameFile(a: File | null, b: File | null) {
  if (a === b) return true;
  if (!a || !b || a.size !== b.size) return false;
  const bytes = new Uint8Array(await b.arrayBuffer());
  return new Uint8Array(await a.arrayBuffer()).every((v, i) => v === bytes[i]);
}

// Only an opaque ID and a per-customer digest enter tab storage. On local HTTP
// Web Crypto may not expose subtle, so the open form also keeps its own retry ID.
async function checkpoint(fields: string, proof: File | null) {
  if (!crypto.subtle) return null;
  const fileHash = proof ? hex(new Uint8Array(await crypto.subtle.digest('SHA-256', await proof.arrayBuffer()))) : null;
  const bytes = new TextEncoder().encode(JSON.stringify([fields, fileHash]));
  return 'manual-topup:' + hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
}

export class ManualTopupAttempt {
  private readonly owner = customerId();
  private pending?: { fields: string; proof: File | null; id: string };
  busy = false;

  async submit(draft: Draft, post: Post) {
    if (this.busy) throw new Error('طلب الشحن قيد الإرسال.');
    const owner = this.owner;
    if (customerId() !== owner) throw new Error('تغيّر حساب المشترك. افتح نموذج شحن جديدًا.');
    this.busy = true;
    const fields = JSON.stringify([owner, draft.amount, draft.paymentMethod, draft.note?.trim() || '']);
    const proof = draft.paymentMethod === 'CASH' ? null : draft.proof ?? null;
    try {
      const previous = this.pending;
      let id = previous?.fields === fields && await sameFile(previous.proof, proof) ? previous.id : null;
      let key: string | null = null;
      try {
        key = owner && await checkpoint(fields, proof);
        const saved = key && sessionStorage.getItem(key);
        if (!id && saved && /^[0-9a-f]{32}$/.test(saved)) id = saved;
      } catch { /* Private browsing may block storage. */ }
      id ??= hex(crypto.getRandomValues(new Uint8Array(16)));
      this.pending = { fields, proof, id };
      if (key) {
        try { sessionStorage.setItem(key, id); } catch { /* Keep the in-memory key. */ }
      }

      if (customerId() !== owner) throw new Error('تغيّر حساب المشترك. راجع الطلب قبل الإرسال.');
      const reply = await post({ ...draft, proof, requestId: id });
      const row = reply?.transaction;
      if (reply?.success !== true || typeof row?.id !== 'string' || !row.id.trim() || row.amount !== draft.amount ||
          !['PENDING', 'SUCCESS', 'FAILED'].includes(row.status)) {
        throw new Error('تعذّر التحقق من نتيجة الشحن. أعد المحاولة بنفس البيانات.');
      }
      if (key) {
        try { if (sessionStorage.getItem(key) === id) sessionStorage.removeItem(key); } catch { /* Optional storage. */ }
      }
      // Leave this form locked until navigation, including delayed redirects.
      this.pending = undefined;
      return row.status;
    } catch (error) {
      this.busy = false;
      throw error;
    }
  }
}
