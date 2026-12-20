import { parsePaymentAmount } from '@/server/finance/payment-amount';
import { validUploadClaim } from '@/server/services/upload-claim';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/server/db/client';
import { nowWIB } from '@/lib/timezone';
import { requireAgentAuth } from '@/server/middleware/agent-auth';
import { createAgentNotificationAndPush } from '@/server/services/agent-notification.service';
import { createAdminNotification } from '@/server/services/notifications/admin-notification.service';
import { normalizePaymentReference } from '@/server/finance/yemen-payments';

/**
 * POST /api/agent/deposit/manual-request
 * Agent requests manual deposit top-up that must be approved by admin.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await requireAgentAuth(request);
    if (!auth.authorized) return auth.response;
    const agentId = auth.agentId;

    const body = await request.json();
    const {
      amount,
      note,
      targetBankName,
      targetBankAccountNumber,
      targetBankAccountName,
      senderAccountName,
      senderAccountNumber,
      receiptImage,
    } = body;

    if (!amount) {
      return NextResponse.json({ error: 'مبلغ الإيداع مطلوب' }, { status: 400 });
    }

    const parsedAmount = parsePaymentAmount(amount);
    if (!parsedAmount || parsedAmount < 10000) {
      return NextResponse.json({ error: 'أدخل مبلغا صحيحا بين 10,000 و2,147,483,647 ريال' }, { status: 400 });
    }

    if (!targetBankName || !targetBankAccountNumber || !targetBankAccountName) {
      return NextResponse.json(
        { error: 'يرجى اختيار الحساب البنكي أو المحفظة المستلمة' },
        { status: 400 }
      );
    }

    if (!senderAccountName) {
      return NextResponse.json(
        { error: 'اسم صاحب حساب المرسل مطلوب' },
        { status: 400 }
      );
    }

    if (!validUploadClaim(receiptImage, 'agent:' + agentId, 'payment-proofs')) {
      return NextResponse.json(
        { error: 'يرجى إرفاق صورة إشعار التحويل' },
        { status: 400 }
      );
    }

    // Serialize submissions per agent. A replay cannot attach one uploaded
    // receipt to a second deposit, including after the first was approved.
    const result = await prisma.$transaction(async tx => {
      const [agent] = await tx.$queryRaw<{ id: string; name: string; isActive: boolean }[]>
        `SELECT id, name, isActive FROM agents WHERE id = ${agentId} FOR UPDATE`;
      if (!agent || agent.id !== agentId || !agent.isActive) {
        return NextResponse.json({ error: 'حساب الوكيل غير نشط' }, { status: 403 });
      }
      const existing = await tx.agentDeposit.findFirst({
        where: { agentId, paymentGateway: 'manual', OR: [{ status: 'PENDING' }, { receiptImage }] },
        select: { id: true },
      });
      if (existing) {
        return NextResponse.json({ error: 'سبق إرسال الإثبات أو يوجد إيداع بانتظار الموافقة.' }, { status: 409 });
      }
      const deposit = await tx.agentDeposit.create({
        data: {
          id: crypto.randomUUID(), agentId, amount: parsedAmount, status: 'PENDING',
          paymentGateway: 'manual', paymentToken: 'MANREQ-' + crypto.randomUUID(),
          targetBankName, targetBankAccountNumber: normalizePaymentReference(String(targetBankAccountNumber)),
          targetBankAccountName, senderAccountName,
          senderAccountNumber: senderAccountNumber ? normalizePaymentReference(String(senderAccountNumber)) : null,
          receiptImage, note: note || null,
        },
      });
      return { agent, deposit };
    });
    if (result instanceof Response) return result;
    const { agent, deposit } = result;

    await createAdminNotification({
      data: {
        id: Math.random().toString(36).substring(2, 15),
        type: 'agent_deposit_request',
        title: 'طلب إيداع رصيد وكيل',
        message: `طلب الوكيل ${agent.name} شحن رصيد يدوي بمبلغ ${parsedAmount.toLocaleString('en-US')} ريال يمني إلى ${targetBankName} (${normalizePaymentReference(String(targetBankAccountNumber))})`,
        link: '/admin/hotspot/agent/deposits',
        createdAt: nowWIB(),
      },
    }).catch(() => console.error('Agent request admin notice unavailable'));

    await createAgentNotificationAndPush(agentId, {
      type: 'deposit_request_submitted',
      title: 'تم إرسال طلب الإيداع',
      message: `تم إرسال طلب الإيداع اليدوي بمبلغ ${parsedAmount.toLocaleString('en-US')} ريال يمني وهو بانتظار موافقة الإدارة`,
    }).catch(() => console.error('Agent request notification unavailable'));

    return NextResponse.json({
      success: true,
      message: 'تم إرسال طلب الإيداع اليدوي بنجاح',
      deposit,
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    console.error('Create manual agent deposit request failed');
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
