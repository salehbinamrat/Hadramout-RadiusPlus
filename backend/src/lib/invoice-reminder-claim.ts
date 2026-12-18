/** Atomic compare-and-swap for invoice reminder claims. No network calls or DB side effects here. */
export interface ReminderStore {
  read(id: string): Promise<{ sentReminders: string | null; status: string } | null>;
  compareAndSwap(id: string, before: string | null, next: string, requireUnpaid: boolean): Promise<boolean>;
}
const MAX_RETRIES = 5;
function parseHistory(raw: string | null): Array<string | number> | null {
  try {
    const value: unknown = raw === null ? [] : JSON.parse(raw);
    if (!Array.isArray(value) || !value.every(x => typeof x === 'string' || typeof x === 'number')) return null;
    return value;
  } catch { return null; }
}
export async function claimInvoiceReminder(store: ReminderStore, id: string, key: string, day: number): Promise<boolean> {
  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    const current = await store.read(id);
    if (!current || !['PENDING', 'OVERDUE'].includes(current.status)) return false;
    const sent = parseHistory(current.sentReminders);
    // Corrupt history must not cause a duplicate send.
    if (!sent || sent.includes(key) || sent.includes(day)) return false;
    if (await store.compareAndSwap(id, current.sentReminders, JSON.stringify([...sent, key]), true)) return true;
  }
  return false;
}
export async function releaseInvoiceReminder(store: ReminderStore, id: string, key: string): Promise<void> {
  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    const current = await store.read(id);
    if (!current) return;
    const sent = parseHistory(current.sentReminders);
    if (!sent || !sent.includes(key)) return;
    if (await store.compareAndSwap(id, current.sentReminders, JSON.stringify(sent.filter(x => x !== key)), false)) return;
  }
}
