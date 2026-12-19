import { randomBytes } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { yemenMobile } from '@/lib/yemen-phone';
import { verifyCollector } from '@/server/auth/collector-auth';
import { getCollectorScope, inScope } from '@/server/auth/collector-scope';
import { ReceiptConflict } from '@/server/finance/collector-receipt';
import { SettlementConflict } from '@/server/finance/settle-invoice';
import { lockCollectorBill } from '@/server/finance/collector-selection';
import { loadInvoiceReminderContext, renderInvoiceReminderMessage } from '@/server/services/notifications/whatsapp-templates.service';

/** Preview only. The collector reviews the selected bill and opens WhatsApp.
 * Paid receipts continue to use the separate send-invoice route. */
export async function POST(req: NextRequest) {
  const collector = await verifyCollector(req);
  if (!collector) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const input = await req.json().catch(() => null);
  if (!['reminder', 'payment-link'].includes(input?.action)) {
    return NextResponse.json({ error: 'حدّد نوع الرسالة.' }, { status: 400 });
  }
  const linkOnly = input.action === 'payment-link';
  try {
    const [scope, template] = await Promise.all([
      getCollectorScope(collector.id),
      linkOnly ? null : loadInvoiceReminderContext().catch(() => null),
    ]);
    const draft = await prisma.$transaction(async tx => {
      const { bill, user } = await lockCollectorBill(tx, input, u => inScope(scope, u));
      const phone = yemenMobile(user.phone);
      if (!phone) throw new ReceiptConflict('رقم واتساب المشترك غير صالح.');
      const company = await tx.company.findFirst({ select: { name: true, phone: true, baseUrl: true } });
      const base = company?.baseUrl?.trim().replace(/\/+$/, '') ?? '';
      const url = URL.canParse(base) ? new URL(base) : null;
      const configured = url && ['http:', 'https:'].includes(url.protocol)
        && !url.search && !url.hash && !url.username && !url.password
        && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
      if (linkOnly && !configured) throw new ReceiptConflict('يلزم ضبط عنوان بوابة الدفع في إعدادات المنشأة.');
      let token = bill.paymentToken;
      if (linkOnly && !token) {
        token = randomBytes(32).toString('hex');
        // Keep provider links intact. Our customer page resolves by paymentToken.
        await tx.invoice.update({ where: { id: bill.id }, data: { paymentToken: token } });
      }
      const paymentLink = configured && token ? `${base}/pay/${encodeURIComponent(token)}` : '';
      const due = bill.dueDate.toLocaleDateString('ar-u-nu-latn', { timeZone: 'Asia/Aden' });
      const summary = `فاتورة ${bill.invoiceNumber} · ${bill.amount.toLocaleString('en-US')} ر.ي · الاستحقاق ${due}`;
      let message = template && renderInvoiceReminderMessage(template, {
        customerName: user.name || user.username, customerId: user.customerId || undefined,
        customerUsername: user.username, profileName: user.profile?.name, area: user.area?.name,
        address: user.address || undefined, invoiceNumber: bill.invoiceNumber, amount: bill.amount,
        dueDate: bill.dueDate, paymentLink: paymentLink || '-', companyName: company?.name || '',
        companyPhone: company?.phone || '', isOverdue: bill.status === 'OVERDUE' || +bill.dueDate < Date.now(),
      });
      if (!message) message = linkOnly ? `${summary}\nرابط السداد\n${paymentLink}` :
        `السلام عليكم، نذكّركم بسداد ${summary}. إذا تم السداد بالفعل فتجاهلوا هذه الرسالة.`;
      else if (!message.includes(bill.invoiceNumber)) message = `${summary}\n${message}`;
      return { invoiceId: bill.id, invoiceNumber: bill.invoiceNumber, phone, message };
    });
    return NextResponse.json(draft, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    if (error instanceof ReceiptConflict || error instanceof SettlementConflict) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: 'تعذر إعداد الرسالة. حدّث الفاتورة وحاول مجددًا.' }, { status: 500 });
  }
}
