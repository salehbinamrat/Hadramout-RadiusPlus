import { describe, it, expect } from 'vitest';
import { claimInvoiceReminder, releaseInvoiceReminder, type ReminderStore } from '../src/lib/invoice-reminder-claim';

function fixture(raw: string | null = null, status = 'PENDING') {
  let history = raw;
  let state = status;
  const store: ReminderStore = {
    async read() { return { sentReminders: history, status: state }; },
    async compareAndSwap(_id, before, next, unpaid) {
      if (history !== before || (unpaid && !['PENDING','OVERDUE'].includes(state))) return false;
      history = next;
      return true;
    },
  };
  return { store, get history() { return history; }, setStatus(value: string) { state = value; } };
}
describe('invoice reminder CAS', () => {
  it('only one concurrent worker can claim the same channel', async () => {
    const f = fixture();
    const results = await Promise.all(Array.from({length: 12}, () => claimInvoiceReminder(f.store, 'i', 'w:3', 3)));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(JSON.parse(f.history!)).toEqual(['w:3']);
  });
  it('concurrent different channels preserve both claims', async () => {
    const f = fixture();
    expect(await Promise.all([claimInvoiceReminder(f.store,'i','w:3',3),claimInvoiceReminder(f.store,'i','e:3',3)])).toEqual([true,true]);
    expect(JSON.parse(f.history!).sort()).toEqual(['e:3','w:3']);
  });
  it('release preserves other channels even under a competing claim', async () => {
    const f = fixture('["w:3"]');
    await Promise.all([releaseInvoiceReminder(f.store,'i','w:3'),claimInvoiceReminder(f.store,'i','p:3',3)]);
    expect(JSON.parse(f.history!)).toEqual(['p:3']);
    expect(await claimInvoiceReminder(f.store,'i','w:3',3)).toBe(true);
  });
  it('honors legacy day markers and refuses malformed history', async () => {
    for (const raw of ['[3]', '{', '{}', '[null]']) {
      const f = fixture(raw);
      expect(await claimInvoiceReminder(f.store,'i','e:3',3)).toBe(false);
      expect(f.history).toBe(raw);
    }
  });
  it('does not claim paid invoices or a missing row', async () => {
    expect(await claimInvoiceReminder(fixture(null,'PAID').store,'i','w:3',3)).toBe(false);
    const f = fixture();
    const store = {...f.store, async read() { const row = await f.store.read('i'); f.setStatus('PAID'); return row; }};
    expect(await claimInvoiceReminder(store,'i','w:3',3)).toBe(false);
    expect(await claimInvoiceReminder({...f.store, read: async () => null},'i','w:3',3)).toBe(false);
  });
});
