'use client';
export function InvoiceLoadFailure({onRetry}:{onRetry:()=>void}){
 return <section dir="rtl" role="alert" className="ao-card p-5 space-y-3"><h2 className="font-bold text-destructive">تعذر تحميل الفواتير</h2><p className="text-sm">لم يؤكد الخادم البيانات أو المبالغ. حاول مجددًا.</p><button type="button" className="rounded-lg border px-3 py-2 text-sm" onClick={onRetry}>إعادة المحاولة</button></section>;
}
