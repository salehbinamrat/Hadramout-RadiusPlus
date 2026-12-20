import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requirePermission } from '@/server/middleware/api-auth';
import { prisma } from '@/server/db/client';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { canAccessPppoeRecord } from '@/server/auth/tenant-scope';
import { settleInvoice, SettlementConflict } from '@/server/finance/settle-invoice';

// Existing clients post an empty body or {}. Once a client supplies a
// confirmation, it must identify the oldest open bill and the full debt.
const confirmation = z.object({
  expectedCount: z.number().int().min(1).max(2147483647),
  expectedAmount: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  expectedOldestId: z.string().trim().min(1).max(191),
}).strict();

async function readConfirmation(request: NextRequest) {
  const raw = await request.text();
  if (!raw.trim()) return null;
  const body: unknown = JSON.parse(raw);
  if (body && typeof body === 'object' && !Array.isArray(body) && !Object.keys(body).length) return null;
  return confirmation.parse(body);
}

/** The subscriber shortcut settles subscription bills only. A wallet or plan
 * change must be selected explicitly on the invoice screen. Never pay a subset. */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requirePermission('invoices.edit');
  if (!auth.authorized) return auth.response;
  const scope = await resolveSessionOperatorScope(auth.session);
  const { id } = await context.params;
  const customer = await prisma.pppoeUser.findUnique({
    where: { id }, select: { id: true, name: true, username: true, routerId: true, areaId: true },
  });
  if (!customer || customer.id !== id || scope.isDenied || !canAccessPppoeRecord(scope, customer)) {
    return NextResponse.json({ error: 'المشترك غير متاح.' }, { status: 403 });
  }
  let expected;
  try {
    expected = await readConfirmation(request);
  } catch {
    return NextResponse.json({ error: 'راجع بيانات تأكيد تسوية الفواتير.' }, { status: 400 });
  }
  try {
    const result = await prisma.$transaction(async tx => {
      const open = await tx.$queryRaw<Array<{ id: string; amount: number; invoiceType: string }>>`
        SELECT id, amount, invoiceType FROM invoices
        WHERE userId = ${id} AND status IN ('PENDING','OVERDUE') ORDER BY dueDate, createdAt, id FOR UPDATE`;
      if (!open.length) throw new SettlementConflict('لا توجد فواتير معلقة.', 404);
      const debt = open.reduce((sum, row) => sum + row.amount, 0);
      if (!Number.isSafeInteger(debt) || open.some(row => row.amount <= 0) ||
          (expected && (open.length !== expected.expectedCount || debt !== expected.expectedAmount ||
            open[0].id !== expected.expectedOldestId))) {
        throw new SettlementConflict('تغيّرت الفواتير أو المبلغ. حدّث بيانات المشترك ثم راجع المديونية.');
      }
      if (open.some(i => !['MONTHLY', 'RENEWAL', 'INSTALLATION'].includes(i.invoiceType))) {
        throw new SettlementConflict('توجد فاتورة شحن أو تغيير خدمة. اختر كل فاتورة على حدة من صفحة الفواتير.');
      }
      const paidAt = new Date();
      let totalAmount = 0;
      let pending = false;
      const numbers: string[] = [];
      for (const row of open) {
        const receipt = await settleInvoice(tx, {
          invoiceId: row.id, expectedUserId: id, expectedAmount: row.amount, paidAt,
          actorId: auth.userId, method: 'cash', paymentMethod: 'cash', notes: 'تسوية اشتراكات المشترك نقدًا',
          canAccess: u => canAccessPppoeRecord(scope, u),
        });
        if (receipt.state !== 'settled') throw new SettlementConflict('تغيّرت قائمة الفواتير.');
        totalAmount += receipt.invoice.amount;
        pending ||= receipt.wasDisabled;
        numbers.push(receipt.invoice.invoiceNumber);
      }
      return { markedCount: numbers.length, numbers, totalAmount, activationPending: pending };
    }, { timeout: 30000 });
    try {
      const { NotificationService } = await import('@/server/services/notifications/dispatcher.service');
      await NotificationService.notifyPaymentReceived({
        amount: result.totalAmount, customerName: customer.name, customerUsername: customer.username, gateway: 'manual',
      });
      const { notifyCollectorsCustomerPaid } = await import('@/server/services/collector-notification.service');
      await notifyCollectorsCustomerPaid({ userId: id, invoiceNumber: result.numbers.join(', '), amount: result.totalAmount });
    } catch { console.warn('[MarkPaid] تعذّر إرسال إشعار الإدارة بعد السداد'); }
    return NextResponse.json({ success: true, ...result, invoicesCount: result.markedCount,
      message: `سُدّدت ${result.markedCount} فاتورة بإجمالي ${result.totalAmount.toLocaleString('en-US')} ر.ي` });
  } catch (error) {
    if (error instanceof SettlementConflict) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: 'تعذّرت التسوية. راجع حالة الفواتير.' }, { status: 500 });
  }
}
