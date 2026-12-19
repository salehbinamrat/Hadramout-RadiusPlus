import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { verifyCollector } from '@/server/auth/collector-auth';
import { getCollectorScope } from '@/server/auth/collector-scope';
import { submitCollection } from '@/server/finance/collector-settlement';
import { conflictMessage } from '@/server/finance/invoice-policy';
import { afterCollection } from '@/server/services/billing/collector-effects';

export async function POST(req: NextRequest) {
  const collector = await verifyCollector(req);
  if (!collector) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const { invoiceId, paymentMethod = 'cash', collectorProof } = await req.json();
    if (typeof invoiceId !== 'string' || !invoiceId || !['cash', 'transfer'].includes(paymentMethod)) {
      return NextResponse.json({ error: 'تحقق من الفاتورة وطريقة السداد.' }, { status: 400 });
    }
    if (paymentMethod === 'transfer' && (typeof collectorProof !== 'string' || !collectorProof.trim())) {
      return NextResponse.json({ error: 'يجب إرفاق إيصال التحويل.' }, { status: 400 });
    }
    const scope = await getCollectorScope(collector.id);
    const outcome = await prisma.$transaction(tx => submitCollection(tx, invoiceId, {
      collectorId: collector.id, scope, proofImage: paymentMethod === 'transfer' ? collectorProof : undefined,
    }), { isolationLevel: 'ReadCommitted' });
    if (outcome.kind === 'missing') return NextResponse.json({ error: 'الفاتورة غير موجودة.' }, { status: 404 });
    if (outcome.kind === 'forbidden') return NextResponse.json({ error: 'المشترك خارج نطاق المحصّل.' }, { status: 403 });
    if (outcome.kind === 'pending') {
      return NextResponse.json({ success: true, paid: false, proofStatus: 'pending', message: 'أُرسل إيصال التحويل للمراجعة. يُسجّل السداد بعد الاعتماد.' }, { status: 202 });
    }
    await afterCollection(outcome.settlement).catch(error => console.error('[Collection] Post-payment action failed', error));
    return NextResponse.json({ success: true, paid: true, message: 'تم تسجيل السداد النقدي.' });
  } catch (error) {
    const conflict = conflictMessage(error);
    if (conflict) return NextResponse.json({ error: conflict }, { status: 409 });
    console.error('Mark paid error:', error);
    return NextResponse.json({ error: 'تعذر تسجيل العملية. تحقق من حالة الفاتورة قبل المحاولة مجددًا.' }, { status: 500 });
  }
}
