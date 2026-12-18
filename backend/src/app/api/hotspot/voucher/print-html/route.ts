import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { printVoucherHtml } from '@/server/services/voucher-print.service';
import { workloadGuard } from '@/server/runtime/workload-guard';

export async function POST(request: NextRequest) {
  const auth = await requirePermission('vouchers.view');
  if (!auth.authorized) return auth.response;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'طلب غير صالح' }, { status: 400 });

  const user = auth.session?.user as any;
  const scopeKey = String((body as any).routerId || user?.id || 'admin');
  const slot = workloadGuard.acquire('voucher_print', scopeKey);
  if (!slot.acquired) {
    return NextResponse.json(
      { error: slot.messageAr },
      { status: 429, headers: { 'Retry-After': String(slot.retryAfterSeconds ?? 3) } },
    );
  }

  const operatorScope = await resolveSessionOperatorScope(auth.session);
  if (operatorScope.isDenied) {
    slot.release?.();
    return NextResponse.json({ error: 'ليس لديك صلاحية طباعة الكروت' }, { status: 403 });
  }

  try {
    return await printVoucherHtml(body, undefined, operatorScope);
  } finally {
    slot.release?.();
  }
}
