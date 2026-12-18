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

    const parsedAmount = Number(amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount < 10000) {
      return NextResponse.json({ error: 'الحد الأدنى لمبلغ الإيداع هو 10,000 ريال' }, { status: 400 });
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

    if (!receiptImage) {
      return NextResponse.json(
        { error: 'يرجى إرفاق صورة إشعار التحويل' },
        { status: 400 }
      );
    }

    const agent = await prisma.agent.findUnique({ where: { id: agentId } });
    if (!agent) {
      return NextResponse.json({ error: 'حساب الوكيل غير موجود' }, { status: 404 });
    }

    if (!agent.isActive) {
      return NextResponse.json({ error: 'حساب الوكيل غير نشط' }, { status: 403 });
    }

    const existingPending = await prisma.agentDeposit.findFirst({
      where: {
        agentId,
        paymentGateway: 'manual',
        status: 'PENDING',
      },
      orderBy: { createdAt: 'desc' },
    });

    if (existingPending) {
      return NextResponse.json(
        { error: 'لا يزال لديك طلب إيداع يدوي بانتظار موافقة الإدارة' },
        { status: 400 }
      );
    }

    const token = `MANREQ-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;

    const deposit = await prisma.agentDeposit.create({
      data: {
        id: crypto.randomUUID(),
        agentId,
        amount: parsedAmount,
        status: 'PENDING',
        paymentGateway: 'manual',
        paymentToken: token,
        targetBankName,
        targetBankAccountNumber: normalizePaymentReference(String(targetBankAccountNumber)),
        targetBankAccountName,
        senderAccountName,
        senderAccountNumber: senderAccountNumber ? normalizePaymentReference(String(senderAccountNumber)) : null,
        receiptImage,
        note: note || null,
      } as any,
    });

    await createAdminNotification({
      data: {
        id: Math.random().toString(36).substring(2, 15),
        type: 'agent_deposit_request',
        title: 'طلب إيداع رصيد وكيل',
        message: `طلب الوكيل ${agent.name} شحن رصيد يدوي بمبلغ ${parsedAmount.toLocaleString('en-US')} ريال يمني إلى ${targetBankName} (${normalizePaymentReference(String(targetBankAccountNumber))})`,
        link: '/admin/hotspot/agent/deposits',
        createdAt: nowWIB(),
      },
    });

    await createAgentNotificationAndPush(agentId, {
      type: 'deposit_request_submitted',
      title: 'تم إرسال طلب الإيداع',
      message: `تم إرسال طلب الإيداع اليدوي بمبلغ ${parsedAmount.toLocaleString('en-US')} ريال يمني وهو بانتظار موافقة الإدارة`,
    });

    return NextResponse.json({
      success: true,
      message: 'تم إرسال طلب الإيداع اليدوي بنجاح',
      deposit,
    });
  } catch (error) {
    console.error('Create manual agent deposit request error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
