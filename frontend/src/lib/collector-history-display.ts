// Display-only policies: retain the existing accounting and API meanings.
const months = ['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'];
export function formatCollectionMonth(value: string): string {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return '—';
  const [year, month] = value.split('-');
  return months[Number(month)-1]+' '+year;
}
export function collectionPaymentMethod(method?: string | null): {label:string;tone:'slate'|'blue'|'amber'} {
  // Legacy server groups missing method with cash. Do not reinterpret it.
  switch(method || 'cash') {
    case 'cash': return {label:'نقدًا',tone:'slate'};
    case 'transfer': case 'online': return {label:'تحويل',tone:'blue'};
    case 'discount': return {label:'خصم',tone:'amber'};
    default: return {label:'طريقة أخرى',tone:'slate'};
  }
}
export function proofStatusDisplay(status: string): {label:string;tone:'green'|'red'|'amber'|'slate'} {
  switch(status) {
    case 'approved': return {label:'مقبول',tone:'green'};
    case 'rejected': return {label:'مرفوض',tone:'red'};
    case 'pending': return {label:'قيد المراجعة',tone:'amber'};
    default: return {label:'غير معروف',tone:'slate'};
  }
}
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const amount=(v:unknown):boolean=>typeof v==='number'&&Number.isFinite(v);
const count=(v:unknown):boolean=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const nullableString=(v:unknown):boolean=>v===null||typeof v==='string';
const stringFields=(v:Record<string,unknown>,keys:string[]):boolean=>keys.every(k=>typeof v[k]==='string');
export function validCollectionHistory(v:unknown):boolean {
  if(!obj(v)||!count(v.total_count)||!amount(v.total_amount)||!Array.isArray(v.monthly)||!Array.isArray(v.recent))return false;
  return v.monthly.every(m=>obj(m)&&typeof m.month==='string'&&(m.month==='unknown'||/^\d{4}-(0[1-9]|1[0-2])$/.test(m.month))&&count(m.total_count)&&['total_amount','cash_amount','transfer_amount'].every(k=>amount(m[k])))&&
    v.recent.every(r=>obj(r)&&stringFields(r,['id','invoiceNumber','customerId','phone','profileName','areaName','address'])&&amount(r.amount)&&['paymentMethod','paidAt','customerName','customerUsername'].every(k=>nullableString(r[k])));
}
export function validCollectorProofs(v:unknown,filter:string):boolean {
  if(!['pending','approved','rejected'].includes(filter)||!Array.isArray(v))return false;
  return v.every(p=>obj(p)&&p.status===filter&&stringFields(p,['id','invoice_id','invoice_number','status','proof_image','submitted_at','fullname','username','phone','customerId','profileName','areaName','address'])&&amount(p.amount)&&amount(p.profilePrice)&&nullableString(p.reject_reason)&&nullableString(p.reviewed_at)&&typeof p.is_my_upload==='boolean');
}
