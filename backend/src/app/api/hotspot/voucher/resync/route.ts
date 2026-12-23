import { NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { canAccessRouter } from '@/server/auth/tenant-scope';
import { prisma } from '@/server/db/client';
import { workloadGuard } from '@/server/runtime/workload-guard';
import { auditStock, StockConflict } from '@/server/services/radius/stock-audit';

const error = (message: string, status: number) => NextResponse.json({ error: message }, { status });

export async function POST(request: Request) {
  try {
    const auth = await requirePermission('hotspot.manage');
    if (!auth.authorized) return auth.response;
    const scope = await resolveSessionOperatorScope(auth.session);
    const body = await request.json().catch(() => null);
    const after = body?.after ?? '';
    if (
      !body ||
      !['preview', 'repair'].includes(body.action) ||
      (body.routerId !== null &&
        (typeof body.routerId !== 'string' || !body.routerId || body.routerId.length > 191)) ||
      typeof after !== 'string' ||
      after.length > 191 ||
      (body.action === 'repair' && typeof body.snapshot !== 'string')
    )
      return error('اختر الشبكة وابدأ بالمعاينة.', 400);
    if (!canAccessRouter(scope, body.routerId)) return error('الشبكة غير مصرح بها.', 403);
    const lease = workloadGuard.acquire('voucher_bulk', body.routerId || scope.userId);
    if (!lease.acquired) return error(lease.messageAr || 'أعد المحاولة بعد قليل.', 429);
    try {
      const report = await auditStock(prisma, scope, {
        routerId: body.routerId,
        after,
        action: body.action,
        snapshot: body.snapshot,
      });
      return NextResponse.json(report, { headers: { 'Cache-Control': 'private, no-store' } });
    } finally {
      lease.release?.();
    }
  } catch (e) {
    if (e instanceof StockConflict) return error(e.message, 409);
    return error('تعذرت مطابقة الكروت. أعد معاينة الصفحة.', 500);
  }
}
