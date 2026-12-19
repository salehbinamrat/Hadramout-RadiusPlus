import { NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { prisma } from '@/server/db/client';
import { workloadGuard } from '@/server/runtime/workload-guard';
import { expiredVoucherAction } from '@/server/services/voucher-deletion';

export async function POST(request: Request) {
  const auth = await requirePermission('vouchers.delete');
  if (!auth.authorized) return auth.response;
  const operatorScope = await resolveSessionOperatorScope(auth.session);
  if (operatorScope.isDenied) return NextResponse.json({ error: 'لا تملك صلاحية حذف الكروت.' }, { status: 403 });
  const requestBody = await request.json().catch(() => null);
  const lease = workloadGuard.acquire('voucher_bulk', operatorScope.userId);
  if (!lease.acquired) return NextResponse.json({ error: lease.messageAr }, {
    status: 429, headers: { 'Retry-After': String(lease.retryAfterSeconds ?? 5) },
  });
  try {
    const result = await expiredVoucherAction(prisma, operatorScope, requestBody);
    return NextResponse.json({ success: true, ...result }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const err = error as { code?: string; message?: string };
    if (err.code === 'VALIDATION') return NextResponse.json({ error: err.message }, { status: 400 });
    if (err.code === 'FORBIDDEN') return NextResponse.json({ error: err.message }, { status: 403 });
    if (err.code === 'CONFLICT' || err.code === 'P2034') {
      return NextResponse.json({ error: 'تغيّر النطاق أو تعذّر تأكيد الكروت. راجع القائمة ثم أعد المعاينة.' }, { status: 409 });
    }
    console.error('Expired voucher transaction failed', err.code);
    return NextResponse.json({ error: 'تعذّر إكمال حذف الكروت المنتهية. راجع القائمة قبل إعادة المحاولة.' }, { status: 500 });
  } finally {
    lease.release?.();
  }
}
