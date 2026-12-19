import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { removableOrderIds } from '@/server/services/evoucher-cleanup';
import { requirePermission } from '@/server/middleware/api-auth';

export async function POST(req: NextRequest) {
  try {
    const auth = await requirePermission('invoices.delete');
    if (!auth.authorized) return auth.response;

    // Orders without a voucher have no router from which to derive ownership.
    const scope = await resolveSessionOperatorScope(auth.session);
    if (!scope.isGlobal || scope.isDenied) {
      return NextResponse.json({ success: false, error: 'يلزم نطاق الإدارة العامة لتنظيف الطلبات.' }, { status: 403 });
    }
    const ids: unknown = (await req.json().catch(() => null))?.orderIds;
    if (!Array.isArray(ids) || !ids.length || ids.length > 500 ||
        ids.some(id => typeof id !== 'string' || !id.trim() || id !== id.trim() || id.length > 191) || new Set(ids).size !== ids.length) {
      return NextResponse.json({ success: false, error: 'حدد ما بين طلب واحد و500 طلب مختلف.' }, { status: 400 });
    }
    const orderIds = ids as string[];
    // Never use order cleanup to remove an issued voucher or a settled sale.
    // A missing or modified member rolls back the entire selection.
    const result = await prisma.$transaction(async tx => {
      const selected = await tx.voucherOrder.findMany({
        where: { id: { in: orderIds } },
        select: { id: true, orderNumber: true, status: true, paidAt: true, vouchers: { select: { id: true }, take: 1 } },
      });
      const eligible = await removableOrderIds(tx, selected);
      if (orderIds.some(id => !eligible.has(id))) throw new Error('ORDER_SET_CHANGED');
      const removed = await tx.voucherOrder.deleteMany({
        where: {
          id: { in: orderIds }, status: { in: ['EXPIRED', 'CANCELLED'] },
          paidAt: null, vouchers: { none: {} },
        },
      });
      if (removed.count !== orderIds.length) throw new Error('ORDER_SET_CHANGED');
      await tx.activityLog.create({ data: {
        userId: scope.userId, username: scope.username, userRole: scope.role,
        action: 'BULK_DELETE_ORDERS', description: `حذف ${removed.count} طلب كروت إلكترونيًا`, module: 'voucher',
        metadata: JSON.stringify({ orderIds, orderNumbers: selected.map(o => o.orderNumber), count: removed.count }),
      } });
      return removed;
    }, { isolationLevel: 'Serializable', timeout: 15000 });

    return NextResponse.json({
      success: true,
      deleted: result.count,
    });
  } catch (error: any) {
    if (error?.message === 'ORDER_SET_CHANGED' || error?.code === 'P2034') {
      return NextResponse.json({
        success: false, error: 'لم يُحذف أي طلب. حدّث القائمة واختر الطلبات الملغاة أو المنتهية دون محاولات دفع أو كروت.',
      }, { status: 409 });
    }
    console.error('Bulk delete orders error:', error?.code);
    return NextResponse.json(
      { success: false, error: 'Internal server error' },
      { status: 500 }
    );
  }
}
