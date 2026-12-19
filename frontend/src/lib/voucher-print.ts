export interface PrintableVoucher {
  code: string;
  profileName: string;
  password?: string;
  sellingPrice?: number;
}

function esc(v: string): string {
  return v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Prints vouchers on a thermal roll (58mm or 80mm), one ticket per voucher.
 * Opens the browser print dialog; pick the thermal printer there.
 * Returns false when the browser blocked the print window.
 */
export function printVouchersThermal(
  vouchers: PrintableVoucher[],
  opts: { popup?: Window; title?: string; agentName?: string; width?: '58mm' | '80mm' } = {},
): boolean {
  if (vouchers.length === 0) return false;
  const width = opts.width ?? '58mm';
  const title = opts.title ?? 'كرت إنترنت';
  const win = opts.popup ?? window.open('', '_blank', 'width=420,height=640');
  if (!win || win.closed) return false;
  win.opener = null;

  const tickets = vouchers
    .map((v) => {
      const price = typeof v.sellingPrice === 'number' && v.sellingPrice > 0 ? `${v.sellingPrice.toLocaleString('en-US')} ر.ي` : '';
      return `<section class="ticket">
  <div class="title">${esc(title)}</div>
  ${opts.agentName ? `<div class="small">${esc(opts.agentName)}</div>` : ''}
  <div class="line"></div>
  <div class="label">رمز الكرت</div>
  <div class="code" dir="ltr">${esc(v.code)}</div>
  <div class="line"></div>
  <div class="row"><span>الباقة</span><b dir="auto">${esc(v.profileName)}</b></div>
  ${price ? `<div class="row"><span>السعر</span><b dir="ltr">${esc(price)}</b></div>` : ''}
  ${v.password && v.password !== v.code
    ? `<div class="small">كلمة المرور</div><div class="code" dir="ltr">${esc(v.password)}</div>`
    : `<div class="small foot">${v.password === '' ? 'أدخل الرمز وحده' : 'أدخل الرمز كاسم مستخدم وكلمة مرور'}</div>`}
</section>`;
    })
    .join('\n');

  win.document.write(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>
  @page { size: ${width} auto; margin: 0; }
  * { box-sizing: border-box; }
  body { margin: 0; width: ${width}; font-family: Tahoma, Arial, sans-serif; color: #000; }
  .ticket { padding: 3mm 3mm 5mm; page-break-after: always; break-after: page; text-align: center; }
  .ticket:last-child { page-break-after: auto; break-after: auto; }
  .title { font-weight: bold; font-size: 13px; }
  .small { font-size: 10px; }
  .label { font-size: 10px; margin-top: 2mm; }
  .code { font-family: 'Courier New', monospace; unicode-bidi: isolate; font-size: 20px; font-weight: bold; letter-spacing: 1px; word-break: break-all; margin: 1mm 0 2mm; }
  .line { border-top: 1px dashed #000; margin: 2mm 0; }
  .row { display: flex; justify-content: space-between; gap: 6px; font-size: 11px; text-align: start; }
  .foot { margin-top: 3mm; }
</style></head><body>${tickets}
<script>window.onload=function(){setTimeout(function(){window.print();},250);};<\/script>
</body></html>`);
  win.document.close();
  return true;
}
