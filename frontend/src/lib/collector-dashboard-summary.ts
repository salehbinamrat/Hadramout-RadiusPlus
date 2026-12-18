const COUNTS = ['invoice_count','today_count','isolir_count','bill_count','bill_paid_count','unpaid_count'] as const;
const AMOUNTS = ['total_amount','cash_amount','transfer_amount','discount_amount','today_amount','bill_amount','bill_paid_amount','unpaid_amount'] as const;
export type CollectorSummary = {period:string} & Record<typeof COUNTS[number] | typeof AMOUNTS[number],number>;
export function validCollectorSummary(value:unknown, period:string):value is CollectorSummary {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string,unknown>;
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(period) && v.period === period &&
    COUNTS.every(k => typeof v[k] === 'number' && Number.isSafeInteger(v[k]) && v[k] >= 0) &&
    AMOUNTS.every(k => typeof v[k] === 'number' && Number.isFinite(v[k]));
}
export function collectorSummaryKey(period:string,areaId:string,routerId:string):string {
  return JSON.stringify([period,areaId,routerId]);
}
export function collectorPaidPercent(paid:number,total:number):number {
  return total > 0 ? Math.max(0,Math.min(100,Math.round(paid/total*100))) : 0;
}
