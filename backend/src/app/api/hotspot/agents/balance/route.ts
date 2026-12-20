import { adjustAgent, adjustmentSchema, AdjustmentError } from '@/server/finance/agent-adjustment';
import { resolveSessionOperatorScope } from '@/server/auth/resolve-operator-scope';
import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/server/middleware/api-auth';
import { nowWIB } from '@/lib/timezone';
import { prisma } from '@/server/db/client';
import { createAgentNotificationAndPush } from '@/server/services/agent-notification.service';
import { createAdminNotification } from '@/server/services/notifications/admin-notification.service';

/**
 * POST /api/hotspot/agents/balance
 * Manual adjustment of agent balance by admin
 */
export async function POST(request: NextRequest) {
  try {
    const authCheck = await requirePermission('hotspot.manage');
    if (!authCheck.authorized) return authCheck.response;

    const scope = await resolveSessionOperatorScope(authCheck.session);
    if (scope.isDenied) return NextResponse.json({ error: 'غير مصرح' }, { status: 403 });
    const parsed = adjustmentSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'راجع المبلغ وحدّث التطبيق قبل تعديل الرصيد.' }, { status: 422 });
    const { agentId, amount, type, note } = parsed.data;
    const { receiptId, debt, name, previousBalance, newBalance, replayed } = await adjustAgent(prisma, scope, parsed.data);
    if (!replayed) {
      try {
        const notificationMessage = type === 'repay'
          ? `استلمت الإدارة ${amount} ر.ي. المتبقي من الدين ${debt} ر.ي. إيصال ${receiptId}`
          : type === 'add'
          ? `تمت إضافة ${amount.toLocaleString('en-US')} ر.ي إلى رصيدك من الإدارة. الرصيد الجديد: ${newBalance.toLocaleString('en-US')} ر.ي`
          : `تم خصم ${amount.toLocaleString('en-US')} ر.ي من رصيدك من الإدارة. الرصيد الجديد: ${newBalance.toLocaleString('en-US')} ر.ي`;

        const notificationTitle = type === 'repay' ? 'تحصيل مديونية' : type === 'add' ? 'تمت إضافة رصيد' : 'تم خصم رصيد';

        await createAgentNotificationAndPush(agentId, {
          type: type === 'repay' ? 'debt_payment' : type === 'add' ? 'balance_added' : 'balance_deducted',
          title: notificationTitle,
          message: note ? `${notificationMessage}\n\nملاحظة: ${note}` : notificationMessage,
        });

        await createAdminNotification({
          data: {
            id: Math.random().toString(36).substring(2, 15),
            type: 'agent_balance_adjustment',
            title: 'تعديل رصيد وكيل',
            message: type === 'repay' ? notificationMessage : `تم ${type === 'add' ? 'إضافة' : 'خصم'} ${amount.toLocaleString('en-US')} ر.ي لرصيد الوكيل ${name}. الرصيد الجديد: ${newBalance.toLocaleString('en-US')} ر.ي`,
            link: '/admin/hotspot/agent',
            createdAt: nowWIB(),
          },
        });

      } catch {
        console.warn('تعذر إرسال إشعار تعديل الرصيد');
      }
    }
    return NextResponse.json({
      success: true, replayed, receiptId, debt,
      agent: { id: agentId, name, balance: newBalance, adjustment: { type, amount, previousBalance, newBalance, note } },
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    if (error instanceof AdjustmentError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: 'تعذر تأكيد التعديل. أعد نفس الطلب.' }, { status: 500 });
  }
}
