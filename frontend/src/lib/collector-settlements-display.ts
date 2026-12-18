// Read-only validation and presentation; never recalculate financial totals.
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const number=(v:unknown):boolean=>typeof v==='number'&&Number.isFinite(v);
const textOrNull=(v:unknown):boolean=>v===null||typeof v==='string';
export function validCalendarDay(v:unknown):v is string {
  if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;
  const date=new Date(v+'T00:00:00Z');
  return !Number.isNaN(date.getTime())&&date.toISOString().slice(0,10)===v;
}
function summary(v:unknown,discount:boolean):boolean {
  return record(v)&&typeof v.invoice_count==='number'&&Number.isSafeInteger(v.invoice_count)&&v.invoice_count>=0&&
    ['total_amount','cash_amount','transfer_amount',...(discount?['discount_amount']:[])].every(k=>number(v[k]));
}
function payment(v:unknown):boolean {
  return record(v)&&typeof v.id==='string'&&v.id.length>0&&typeof v.invoiceNumber==='string'&&number(v.amount)&&
    ['customerName','customerUsername','paymentMethod','paidAt'].every(k=>textOrNull(v[k]));
}
function validConfirmation(by:unknown,at:unknown):boolean {
  return typeof by==='string'&&by.trim().length>0&&typeof at==='string'&&Number.isFinite(Date.parse(at));
}
export function validSettlementDay(v:unknown,day:string):boolean {
  if(!validCalendarDay(day)||!record(v)||v.date!==day||!record(v.summary)||!summary(v.summary,true)||!Array.isArray(v.invoices)||v.summary.invoice_count!==v.invoices.length||!v.invoices.every(payment))return false;
  if(new Set(v.invoices.map(r=>r.id)).size!==v.invoices.length)return false;
  return v.confirmation===null||(record(v.confirmation)&&validConfirmation(v.confirmation.confirmed_by,v.confirmation.confirmed_at));
}
export function validSettlementRange(v:unknown,from:string,to:string):boolean {
  if(!validCalendarDay(from)||!validCalendarDay(to)||from>to||!record(v)||!Array.isArray(v.rows))return false;
  const seen=new Set<string>();
  return v.rows.every(r=>{
    if(!record(r)||!validCalendarDay(r.date)||r.date<from||r.date>to||seen.has(r.date)||!summary(r,false)||!((r.confirmed_by===null&&r.confirmed_at===null)||validConfirmation(r.confirmed_by,r.confirmed_at)))return false;
    seen.add(r.date);return true;
  });
}
const locale='ar-YE-u-nu-latn-ca-gregory';
export function formatSettlementDay(day:string):string {
  if(!validCalendarDay(day))return '—';
  // A server day key is a calendar label, not a UTC instant to shift.
  return new Intl.DateTimeFormat(locale,{timeZone:'UTC',weekday:'long',day:'numeric',month:'long',year:'numeric'}).format(new Date(day+'T00:00:00Z'));
}
export function formatSettlementInstant(value:string,timezone:string):string {
  try{
    const d=new Date(value);
    if(Number.isNaN(d.getTime()))return '—';
    return new Intl.DateTimeFormat(locale,{timeZone:timezone,day:'numeric',month:'long'}).format(d);
  }catch{return '—';}
}
