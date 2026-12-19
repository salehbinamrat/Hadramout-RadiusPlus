import { NextRequest, NextResponse } from 'next/server';
import { verifyCollector } from '@/server/auth/collector-auth';
import { getCollectorScope, inScope } from '@/server/auth/collector-scope';
import { parseCollection, ReceiptConflict } from '@/server/finance/collector-receipt';
import { SettlementConflict } from '@/server/finance/settle-invoice';
import { processCollectorReceipt } from '@/server/services/payment/collector-payment.service';

export async function POST(req: NextRequest) {
  const collector = await verifyCollector(req);
  if (!collector) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const request = parseCollection((await req.json().catch(() => null)) ?? {}, collector.id);
    const scope = await getCollectorScope(collector.id);
    const result = await processCollectorReceipt(request, user => inScope(scope, user));
    if (result.state === 'pending') {
      return NextResponse.json({
        success: true, invoiceId: request.invoiceId, status: 'pending', paid: false, proofStatus: 'pending', replay: result.replay,
        message: 'الإيصال قيد مراجعة الإدارة. تبقى الفاتورة مفتوحة حتى اعتماد الإيصال.',
      }, { status: 202 });
    }
    if (result.state !== 'settled') throw new ReceiptConflict('تعذر تأكيد السداد.');
    return NextResponse.json({
      success: true, invoiceId: request.invoiceId, status: 'paid', paid: true, kind: result.kind,
      message: result.kind === 'TOPUP' ? 'تم شحن الرصيد نقدًا دون تغيير الصلاحية.' : 'تم تسجيل السداد النقدي.',
    });
  } catch (error) {
    if (error instanceof ReceiptConflict || error instanceof SettlementConflict) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('[CollectorMarkPaid] Could not complete collection');
    return NextResponse.json({ error: 'تعذر تأكيد التحصيل. حدّث القائمة قبل إعادة المحاولة.' }, { status: 500 });
  }
}
