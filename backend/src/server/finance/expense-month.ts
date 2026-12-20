import { createHash } from 'node:crypto';
import { ADEN_OFFSET_MS, getAdenMonthKey } from './aden-period';

export const validMonth = /^[1-9]\d{3}-(0[1-9]|1[0-2])$/;

/** Inclusive boundaries at millisecond precision in the Aden calendar. */
export function monthRange(month: string) {
  const [year, number] = month.split('-').map(Number);
  return {
    from: new Date(Date.UTC(year, number - 1, 1) - ADEN_OFFSET_MS),
    to: new Date(Date.UTC(year, number, 1) - ADEN_OFFSET_MS - 1),
  };
}

export function previousMonth(month: string) {
  return getAdenMonthKey(new Date(monthRange(month).from.getTime() - 1));
}

export function expenseCopyDate(source: Date, target: ReturnType<typeof monthRange>) {
  const day = new Date(source.getTime() + ADEN_OFFSET_MS).getUTCDate();
  const lastDay = new Date(target.to.getTime() + ADEN_OFFSET_MS).getUTCDate();
  return new Date(target.from.getTime() + (Math.min(lastDay, day) - 1) * 86_400_000);
}

// The PK, unlike the visible ledger reference, is unique even under concurrent writes.
export function expenseCopyId(batchRef: string, sourceId: string) {
  return `${batchRef}-${createHash('sha256').update(sourceId).digest('hex')}`;
}

export function isExpenseCopyId(id: string) {
  return /^EXP-\d{4}-\d{2}-\d{4}-\d{2}-[a-f0-9]{64}$/.test(id);
}
