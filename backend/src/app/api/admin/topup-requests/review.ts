import { NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { decideTopup } from '@/server/finance/review-topup';
import { SettlementConflict } from '@/server/finance/settle-invoice';
import { pushToCustomer } from '@/server/services/notifications/event-notices.service';

export async function reviewer() {
  const auth = await requirePermission('invoices.approve');
  if (!auth.authorized) return { response: auth.response };
  const scope = await resolveSessionOperatorScope(auth.session);
  if (scope.isDenied || scope.userId !== auth.userId ||
      !['SUPER_ADMIN', 'FINANCE', 'CUSTOMER_SERVICE'].includes(scope.role)) {
    return { response: NextResponse.json({ error: 'غير مصرح.' }, { status: 403 }) };
  }
  return { scope };
}

export async function review(id: string, status: 'SUCCESS' | 'FAILED') {
  try {
    const auth = await reviewer();
    if (auth.response) return auth.response;
    const result = await prisma.$transaction(tx => decideTopup(tx, id, auth.scope, status),
      { isolationLevel: 'ReadCommitted', timeout: 15000 });
    const { amount, userId, user } = result;
    const message = user ? 'تمت الموافقة على طلب الشحن بنجاح' : 'تم رفض طلب الشحن';
    const formatted = amount.toLocaleString('en-US');
    await pushToCustomer(userId, message, user
      ? `تمت إضافة ${formatted} ر.ي إلى رصيدك. رصيدك الحالي ${user.newBalance.toLocaleString('en-US')} ر.ي.`
      : `تم رفض طلب الشحن بمبلغ ${formatted} ر.ي. يرجى التواصل مع الإدارة عند الحاجة.`);
    return NextResponse.json({ success: true, message, transaction: { id, amount, status }, user });
  } catch (error) {
    if (error instanceof SettlementConflict) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error('Top-up decision error:', error);
    return NextResponse.json({ error: 'تعذر تأكيد قرار الشحن. راجع حالة الطلب.' }, { status: 500 });
  }
}
